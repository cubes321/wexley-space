import { Container, Graphics, Text, TextStyle } from 'pixi.js';
import type { BodyDef, BodyId, StarSystem, Vec2 } from '../../core/types';
import { apoapsisRadius, isHyperbolic } from '../../core/orbit';
import { formatDistance } from '../../ui/hud/format';
import { formatDuration } from '../../ui/map/format';
import { circlePolygon, circleRuns, type Rect, viewRect } from './geometry';
import { type MapCamera, toScreen } from './mapCamera';
import {
  bodyOrbitPolyline,
  type MapMarker,
  type MarkerKind,
  type PatchLayout,
  patchPolyline,
  type TrajectoryLayout,
} from './trajectory';

/**
 * Draws the map with Pixi. It is handed screen-ready data each frame (a camera and a laid-out
 * trajectory) and never sees a raw world coordinate: every point goes through the camera's
 * floating origin in doubles, then through `geometry.ts` clipping, before it reaches Pixi.
 *
 * It returns the pick targets (bodies, vessels, markers) in screen pixels so the scene can do
 * hover and double-click without the renderer knowing about the DOM.
 */

export const PATCH_COLOURS = [0xf28c28, 0x5fd0e8, 0xd77ce8, 0xe8d26f] as const;
const INK = 0xe9e4d8;
const DIM = 0x9aa0aa;
const ORANGE = 0xf28c28;
const IMPACT = 0xe5533d;
const AIR = 0x6fb4e8;

/** Smallest on-screen radius of a body disc (px); the star gets a little more. */
const MIN_BODY_PX = 3.5;
const MIN_STAR_PX = 6;
/** A child body whose orbit is smaller than this on screen is folded into its parent. */
const COLLAPSE_PX = 14;
/** Discs bigger than this are drawn as clipped polygons rather than Pixi circles. */
const BIG_DISC_PX = 4000;
/** Markers of a patch this small on screen (px), and vessel labels this close to their body, are left out. */
const HUDDLE_PX = 12;
/** Lines are refined/clipped to the screen plus this margin. */
const MARGIN = 64;

export interface MapVesselIcon {
  id: string;
  name: string;
  bodyId: BodyId;
  /** Position in the body's frame (m). */
  pos: Vec2;
  /** Attitude (rad, VesselState.angle convention). */
  angle: number;
  active: boolean;
}

export interface PickTarget {
  kind: 'body' | 'vessel' | 'marker';
  id: string;
  x: number;
  y: number;
  /** Pick radius (px). */
  r: number;
  /** Index into the trajectory's markers when kind === 'marker'. */
  marker?: number;
}

export interface MapFrameInput {
  system: StarSystem;
  now: number;
  camera: MapCamera;
  trajectory: TrajectoryLayout | null;
  vessels: MapVesselIcon[];
  /** Body or vessel id in focus (gets a subtle ring). */
  focusId: string | null;
  /** Hovered marker index, drawn larger. */
  hoverMarker: number | null;
  /** Screen rectangles labels must stay out of (the HTML panels). */
  avoid?: { x0: number; y0: number; x1: number; y1: number }[];
}

const LABEL_STYLE = new TextStyle({
  fontFamily: "system-ui, 'Segoe UI', sans-serif",
  fontSize: 12,
  fill: 0xffffff,
  dropShadow: { color: 0x000000, alpha: 0.8, blur: 2, distance: 0 },
});
const SMALL_STYLE = new TextStyle({
  fontFamily: "ui-monospace, 'Cascadia Mono', Consolas, monospace",
  fontSize: 11,
  align: 'center',
  fill: 0xffffff,
  dropShadow: { color: 0x000000, alpha: 0.8, blur: 2, distance: 0 },
});

type Side = 'below' | 'above' | 'right' | 'left' | 'aboveRight' | 'belowRight' | 'aboveLeft' | 'belowLeft';

interface LabelRequest {
  key: string;
  text: string;
  /** The point the label belongs to (px). */
  x: number;
  y: number;
  /** Distance from the point to the label (px). */
  gap: number;
  prefer: MainSide;
  /** Higher is placed first and wins collisions. */
  priority: number;
  style: TextStyle;
  colour: number;
  alpha: number;
}

interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

const DIAGONALS: Side[] = ['aboveRight', 'belowRight', 'aboveLeft', 'belowLeft'];
type MainSide = 'below' | 'above' | 'right' | 'left';
const SIDE_ORDER: Record<MainSide, Side[]> = {
  below: ['below', 'right', 'above', 'left', ...DIAGONALS],
  above: ['above', 'right', 'below', 'left', ...DIAGONALS],
  right: ['right', 'below', 'above', 'left', ...DIAGONALS],
  left: ['left', 'below', 'above', 'right', ...DIAGONALS],
};

/**
 * Reuses Text objects between frames (text is re-rasterised only when it changes) and keeps
 * labels from overlapping: each frame's requests are placed in priority order, trying the
 * preferred side of their point first, then the others; a label that fits nowhere is hidden.
 */
class LabelPool {
  private texts = new Map<string, Text>();
  private requests: LabelRequest[] = [];
  private obstacles: Box[] = [];
  constructor(private readonly layer: Container) {}

  begin(): void {
    this.requests = [];
    this.obstacles = [];
  }

  /** Keep labels off an icon centred at (x, y), or off an explicit box. */
  obstacle(x: number, y: number, r: number, box?: Box): void {
    this.obstacles.push(box ?? { x0: x - r, y0: y - r, x1: x + r, y1: y + r });
  }

  put(
    key: string,
    text: string,
    x: number,
    y: number,
    opts: { style?: TextStyle; colour?: number; alpha?: number; prefer?: MainSide; gap?: number; priority?: number } = {},
  ): void {
    this.requests.push({
      key,
      text,
      x,
      y,
      gap: opts.gap ?? 6,
      prefer: opts.prefer ?? 'below',
      priority: opts.priority ?? 0,
      style: opts.style ?? LABEL_STYLE,
      colour: opts.colour ?? INK,
      alpha: opts.alpha ?? 1,
    });
  }

  end(): void {
    const used = new Set<string>();
    const placed: Box[] = [...this.obstacles];
    const sorted = [...this.requests].sort((a, b) => b.priority - a.priority);
    for (const r of sorted) {
      let t = this.texts.get(r.key);
      if (!t) {
        t = new Text({ text: r.text, style: r.style });
        t.anchor.set(0, 0);
        this.texts.set(r.key, t);
        this.layer.addChild(t);
      }
      if (t.text !== r.text) t.text = r.text;
      if (t.tint !== r.colour) t.tint = r.colour;
      const w = t.width;
      const h = t.height;
      let box: Box | null = null;
      for (const side of SIDE_ORDER[r.prefer]) {
        const b = sideBox(side, r.x, r.y, r.gap, w, h);
        if (!placed.some((p) => overlaps(p, b))) {
          box = b;
          break;
        }
      }
      if (!box) continue;
      placed.push(box);
      t.position.set(Math.round(box.x0), Math.round(box.y0));
      t.alpha = r.alpha;
      t.visible = true;
      used.add(r.key);
    }
    for (const [key, t] of this.texts) if (!used.has(key)) t.visible = false;
  }

  get count(): number {
    return this.texts.size;
  }
}

function sideBox(side: Side, x: number, y: number, gap: number, w: number, h: number): Box {
  switch (side) {
    case 'below':
      return { x0: x - w / 2, y0: y + gap, x1: x + w / 2, y1: y + gap + h };
    case 'above':
      return { x0: x - w / 2, y0: y - gap - h, x1: x + w / 2, y1: y - gap };
    case 'right':
      return { x0: x + gap, y0: y - h / 2, x1: x + gap + w, y1: y + h / 2 };
    case 'left':
      return { x0: x - gap - w, y0: y - h / 2, x1: x - gap, y1: y + h / 2 };
    case 'aboveRight':
      return { x0: x + gap * 0.7, y0: y - gap * 0.7 - h, x1: x + gap * 0.7 + w, y1: y - gap * 0.7 };
    case 'belowRight':
      return { x0: x + gap * 0.7, y0: y + gap * 0.7, x1: x + gap * 0.7 + w, y1: y + gap * 0.7 + h };
    case 'aboveLeft':
      return { x0: x - gap * 0.7 - w, y0: y - gap * 0.7 - h, x1: x - gap * 0.7, y1: y - gap * 0.7 };
    case 'belowLeft':
      return { x0: x - gap * 0.7 - w, y0: y + gap * 0.7, x1: x - gap * 0.7, y1: y + gap * 0.7 + h };
  }
}

const overlaps = (a: Box, b: Box): boolean => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

export class MapRenderer {
  readonly root = new Container();
  private readonly orbits = new Graphics();
  private readonly bodies = new Graphics();
  private readonly paths = new Graphics();
  private readonly marks = new Graphics();
  private readonly ships = new Graphics();
  private readonly labelLayer = new Container();
  private readonly labels = new LabelPool(this.labelLayer);
  /** Points handed to Pixi last frame (for the debug handle). */
  lastPointCount = 0;

  constructor() {
    this.root.addChild(this.orbits, this.bodies, this.paths, this.marks, this.ships, this.labelLayer);
  }

  draw(input: MapFrameInput): PickTarget[] {
    const { system, now, camera, trajectory } = input;
    const rect = viewRect(camera.width, camera.height, MARGIN);
    const picks: PickTarget[] = [];
    let points = 0;
    for (const g of [this.orbits, this.bodies, this.paths, this.marks, this.ships]) g.clear();
    this.labels.begin();
    for (const a of input.avoid ?? []) this.labels.obstacle((a.x0 + a.x1) / 2, (a.y0 + a.y1) / 2, 0, a);

    const screenOf = (bodyId: BodyId, p: Vec2 = { x: 0, y: 0 }): Vec2 => camera.project(system, bodyId, p, now);
    const centre = camera.centre;

    // --- Bodies, their orbits and SOI circles ------------------------------------------------
    const order = bodyOrder(system);
    for (const body of order) {
      const c = screenOf(body.id);
      const collapsed = isCollapsed(system, body, camera.ppm) && input.focusId !== body.id;
      if (collapsed) continue;
      if (body.parent && body.orbit) {
        const runs = bodyOrbitPolyline(system, body.id, camera.frameBodyId, now, camera, centre, rect);
        points += strokeRuns(this.orbits, runs, { width: 1.25, color: body.colour, alpha: 0.5 });
      }
      if (Number.isFinite(body.soiRadius)) {
        const soiPx = body.soiRadius * camera.ppm;
        if (soiPx > 24) points += strokeRuns(this.orbits, circleRuns(c.x, c.y, soiPx, rect), { width: 1, color: body.colour, alpha: 0.16 });
      }
      points += this.drawDisc(body, c, camera.ppm, rect, 1);
      const rPx = Math.max(body.radius * camera.ppm, body.parent ? MIN_BODY_PX : MIN_STAR_PX);
      if (onScreen(c, rect)) {
        if (rPx < 80) this.labels.obstacle(c.x, c.y, rPx * 0.72); // the disc's inscribed square
        this.labels.put(`body:${body.id}`, body.name, c.x, c.y, {
          gap: Math.min(rPx, 4000) + 4,
          priority: input.focusId === body.id ? 3 : 2,
        });
        picks.push({ kind: 'body', id: body.id, x: c.x, y: c.y, r: Math.max(rPx, 10) });
      }
      if (input.focusId === body.id && rPx < 200) {
        this.bodies.circle(c.x, c.y, rPx + 5).stroke({ width: 1, color: INK, alpha: 0.5 });
      }
    }

    // --- Trajectory ---------------------------------------------------------------------------
    if (trajectory) {
      for (const p of trajectory.patches) {
        const colour = PATCH_COLOURS[p.index % PATCH_COLOURS.length];
        const prev = trajectory.patches.find((pp) => pp.index === p.index - 1);
        const ghostVisible =
          p.ghost && (!prev || Math.hypot(p.centre.x - prev.centre.x, p.centre.y - prev.centre.y) * camera.ppm >= COLLAPSE_PX);
        if (ghostVisible) {
          // Where the body will be at the encounter.
          const body = system.bodies[p.bodyId];
          const gc = toScreen(camera, p.centre.x - centre.x, p.centre.y - centre.y);
          points += this.drawDisc(body, gc, camera.ppm, rect, 0.35);
          if (Number.isFinite(body.soiRadius)) {
            points += strokeRuns(this.paths, circleRuns(gc.x, gc.y, body.soiRadius * camera.ppm, rect), {
              width: 1,
              color: colour,
              alpha: 0.35,
            });
          }
          if (onScreen(gc, rect)) {
            const rPx = Math.max(body.radius * camera.ppm, MIN_BODY_PX);
            this.labels.put(`ghost:${p.index}`, `${body.name} at encounter`, gc.x, gc.y, {
              gap: Math.min(rPx, 4000) + 4,
              colour,
              alpha: 0.85,
              priority: 1,
            });
          }
        }
        const runs = patchPolyline(p, camera, centre, rect);
        points += strokeRuns(this.paths, runs, { width: 2, color: colour, alpha: 0.95 });
      }
      trajectory.markers.forEach((m, i) => {
        const s = toScreen(camera, m.pos.x - centre.x, m.pos.y - centre.y);
        if (!onScreen(s, rect)) return;
        // Zoomed far out, a whole patch shrinks onto its body and its markers pile up there:
        // leave the body readable instead.
        const lay = trajectory.patches.find((pp) => pp.index === m.patchIndex);
        if (lay && patchExtent(system, lay) * camera.ppm < HUDDLE_PX) return;
        const colour = markerColour(m, trajectory);
        this.drawMarker(m.kind, s, colour, input.hoverMarker === i);
        const label = markerLabel(m, system, now);
        this.labels.obstacle(s.x, s.y - 3, 6);
        if (label) this.labels.put(`marker:${i}`, label, s.x, s.y - 3, { style: SMALL_STYLE, colour, prefer: 'above', gap: 10, priority: 5 });
        picks.push({ kind: 'marker', id: `${m.kind}:${m.patchIndex}`, x: s.x, y: s.y, r: 10, marker: i });
      });
    }

    // --- Vessels --------------------------------------------------------------------------------
    // Inactive first so the active one is on top.
    const sorted = [...input.vessels].sort((a, b) => Number(a.active) - Number(b.active));
    for (const v of sorted) {
      if (!system.bodies[v.bodyId]) continue;
      const s = screenOf(v.bodyId, v.pos);
      if (!onScreen(s, rect)) continue;
      this.drawVessel(s, v.angle, v.active);
      this.labels.obstacle(s.x, s.y, v.active ? 6 : 4.5);
      const huddled = system.bodies[v.bodyId] && Math.hypot(v.pos.x, v.pos.y) * camera.ppm < HUDDLE_PX;
      if ((v.active || input.focusId === v.id) && !huddled) {
        this.labels.put(`vessel:${v.id}`, v.name, s.x, s.y, { colour: v.active ? ORANGE : INK, prefer: 'right', gap: 10, priority: 4 });
      }
      picks.push({ kind: 'vessel', id: v.id, x: s.x, y: s.y, r: 10 });
    }

    this.labels.end();
    this.lastPointCount = points;
    return picks;
  }

  /** A body disc (with its atmosphere as a soft ring), small or huge. Returns points used. */
  private drawDisc(body: BodyDef, c: Vec2, ppm: number, rect: Rect, alpha: number): number {
    const g = this.bodies;
    const minPx = body.parent ? MIN_BODY_PX : MIN_STAR_PX;
    const rPx = body.radius * ppm;
    let points = 0;
    if (body.atmosphere) {
      const aPx = (body.radius + body.atmosphere.height) * ppm;
      if (aPx - rPx > 1.5) points += fillDisc(g, c, aPx, rect, body.atmosphere.colour, 0.22 * alpha);
    }
    if (!body.parent && rPx < 60) {
      // A soft glow so the star reads at system scale.
      g.circle(c.x, c.y, Math.max(rPx, minPx) * 2.2).fill({ color: body.colour, alpha: 0.12 * alpha });
    }
    points += fillDisc(g, c, Math.max(rPx, minPx), rect, body.colour, alpha);
    return points;
  }

  private drawMarker(kind: MarkerKind, s: Vec2, colour: number, hover: boolean): void {
    const g = this.marks;
    const k = hover ? 1.5 : 1;
    switch (kind) {
      case 'ap':
      case 'pe': {
        // A small pin: a dot with a stem pointing at the orbit.
        g.moveTo(s.x, s.y).lineTo(s.x, s.y - 7 * k).stroke({ width: 1.5, color: colour });
        g.circle(s.x, s.y - 7 * k, 3.5 * k).fill({ color: colour }).stroke({ width: 1, color: 0x1d2028 });
        g.circle(s.x, s.y, 2.5).fill({ color: colour });
        break;
      }
      case 'soiEnter':
      case 'soiExit':
        g.circle(s.x, s.y, 5 * k).fill({ color: 0x1d2028, alpha: 0.8 }).stroke({ width: 2, color: colour });
        g.circle(s.x, s.y, 1.8 * k).fill({ color: colour });
        break;
      case 'impact': {
        const d = 5 * k;
        g.moveTo(s.x - d, s.y - d).lineTo(s.x + d, s.y + d).moveTo(s.x + d, s.y - d).lineTo(s.x - d, s.y + d);
        g.stroke({ width: 2.5, color: IMPACT });
        break;
      }
      case 'atmosphere': {
        const d = 5.5 * k;
        g.poly([s.x, s.y - d, s.x + d, s.y, s.x, s.y + d, s.x - d, s.y], true)
          .fill({ color: 0x1d2028, alpha: 0.8 })
          .stroke({ width: 2, color: AIR });
        break;
      }
    }
  }

  /** A vessel icon: a diamond, plus a heading tick for the active one. */
  private drawVessel(s: Vec2, angle: number, active: boolean): void {
    const g = this.ships;
    const d = active ? 6 : 4.5;
    if (active) {
      // Nose direction: world (-sin a, cos a); screen y is down.
      const nx = -Math.sin(angle);
      const ny = -Math.cos(angle);
      g.moveTo(s.x + nx * d, s.y + ny * d).lineTo(s.x + nx * (d + 10), s.y + ny * (d + 10)).stroke({ width: 2, color: INK });
    }
    g.poly([s.x, s.y - d, s.x + d, s.y, s.x, s.y + d, s.x - d, s.y], true)
      .fill({ color: active ? ORANGE : DIM })
      .stroke({ width: 1.25, color: 0x1d2028 });
  }

  get labelCount(): number {
    return this.labels.count;
  }

  destroy(): void {
    this.root.destroy({ children: true });
  }
}

// --- Helpers -------------------------------------------------------------------------------------

function onScreen(p: Vec2, r: Rect): boolean {
  return p.x >= r.minX && p.x <= r.maxX && p.y >= r.minY && p.y <= r.maxY;
}

/** Bodies parent-first, so moons are drawn over their planets. */
function bodyOrder(system: StarSystem): BodyDef[] {
  const depth = (b: BodyDef): number => {
    let d = 0;
    let p = b.parent;
    while (p) {
      d++;
      p = system.bodies[p]?.parent ?? null;
    }
    return d;
  };
  return Object.values(system.bodies).sort((a, b) => depth(a) - depth(b) || (a.id < b.id ? -1 : 1));
}

/** Is this body (or any ancestor) too close to its parent on screen to draw separately? */
function isCollapsed(system: StarSystem, body: BodyDef, ppm: number): boolean {
  let b: BodyDef | undefined = body;
  while (b && b.parent && b.orbit) {
    if (b.orbit.a * (1 - Math.min(b.orbit.e, 0.99)) * ppm < COLLAPSE_PX) return true;
    b = system.bodies[b.parent];
  }
  return false;
}

function strokeRuns(g: Graphics, runs: Vec2[][], style: { width: number; color: number; alpha: number }): number {
  let n = 0;
  for (const run of runs) {
    g.moveTo(run[0].x, run[0].y);
    for (let i = 1; i < run.length; i++) g.lineTo(run[i].x, run[i].y);
    n += run.length;
  }
  if (n > 0) g.stroke(style);
  return n;
}

function fillDisc(g: Graphics, c: Vec2, rPx: number, rect: Rect, color: number, alpha: number): number {
  if (rPx < BIG_DISC_PX) {
    if (c.x + rPx < rect.minX || c.x - rPx > rect.maxX || c.y + rPx < rect.minY || c.y - rPx > rect.maxY) return 0;
    g.circle(c.x, c.y, rPx).fill({ color, alpha });
    return 1;
  }
  const poly = circlePolygon(c.x, c.y, rPx, rect);
  if (poly.length < 3) return 0;
  g.poly(poly.flatMap((p) => [p.x, p.y]), true).fill({ color, alpha });
  return poly.length;
}

function markerColour(m: MapMarker, t: TrajectoryLayout): number {
  if (m.kind === 'impact') return IMPACT;
  if (m.kind === 'atmosphere') return AIR;
  if (m.kind === 'soiEnter' || m.kind === 'soiExit') {
    return PATCH_COLOURS[(m.patchIndex + 1) % PATCH_COLOURS.length];
  }
  const p = t.patches.find((pp) => pp.index === m.patchIndex);
  return PATCH_COLOURS[(p?.index ?? 0) % PATCH_COLOURS.length];
}

/** How far a patch reaches from its body's centre (m): apoapsis, or the SOI when open. */
function patchExtent(system: StarSystem, p: PatchLayout): number {
  const body = system.bodies[p.bodyId];
  const el = p.patch.elements;
  const soi = body && Number.isFinite(body.soiRadius) ? body.soiRadius : Infinity;
  if (!isHyperbolic(el)) return Math.min(apoapsisRadius(el), soi);
  return Number.isFinite(soi) ? soi : 4 * Math.abs(el.a);
}

/** Short on-map label; the tooltip has the rest. */
export function markerLabel(m: MapMarker, system: StarSystem, now: number): string {
  switch (m.kind) {
    case 'ap':
      return `Ap ${formatDistance(m.altitude)}
in ${formatDuration(m.ut - now)}`;
    case 'pe':
      return `Pe ${formatDistance(m.altitude)}
in ${formatDuration(m.ut - now)}`;
    case 'soiEnter':
      return `${system.bodies[m.nextBodyId ?? '']?.name ?? '?'} encounter`;
    case 'soiExit':
      return `${system.bodies[m.bodyId]?.name ?? '?'} escape`;
    case 'impact':
      return 'Impact';
    case 'atmosphere':
      return 'Atmosphere';
  }
}
