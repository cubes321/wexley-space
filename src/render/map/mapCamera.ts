import type { BodyDef, BodyId, StarSystem, Vec2 } from '../../core/types';
import { apoapsisRadius, bodyStateAt, convertFrame, isHyperbolic } from '../../core/orbit';
import { easeZoom, WHEEL_LOG_PER_UNIT } from '../camera';

/**
 * The map camera. Pure maths, no Pixi; everything is in JS doubles.
 *
 * Model
 * - The camera lives in the non-rotating frame of a **frame body** (`frameBodyId`). `centre` is a
 *   point in that frame (metres from the body's centre). A thing in some other body B's frame is
 *   brought into it with `bodyOffset` (via the nearest common ancestor, so moon/planet maths
 *   never touches star-scale numbers), and only then turned into pixels relative to the centre.
 *   Nothing is ever drawn from raw world coordinates.
 * - **Focus** is a body or a vessel. The frame body is the focused body itself, or the focused
 *   vessel's parent body. The centre follows the focus exactly, except for a short eased
 *   offset after the focus changes (so switching glides instead of jumping).
 * - **Zoom** is logarithmic: pixels per metre (`ppm`) eases towards a target that the wheel
 *   moves in log space. The range runs from a few kilometres across the screen out to the
 *   whole star system.
 * - Screen orientation is fixed: world +x right, world +y up (screen y is down).
 */

export type MapFocus = { kind: 'body'; id: BodyId } | { kind: 'vessel'; id: string };

export const sameFocus = (a: MapFocus | null, b: MapFocus | null): boolean =>
  !!a && !!b && a.kind === b.kind && a.id === b.id;

/** Closest zoom: this many metres from the screen centre to the nearer screen edge. */
export const MAP_CLOSEST_HALF_VIEW = 2_000;
/** Rate (1/s) at which the focus-change glide decays. */
export const FOCUS_GLIDE_RATE = 5;

/** Position of body `bodyId`'s centre in `frameBodyId`'s frame at `ut`. */
export function bodyOffset(system: StarSystem, bodyId: BodyId, frameBodyId: BodyId, ut: number): Vec2 {
  if (bodyId === frameBodyId) return { x: 0, y: 0 };
  return convertFrame(system, { pos: { x: 0, y: 0 }, vel: { x: 0, y: 0 } }, bodyId, frameBodyId, ut).pos;
}

/** Furthest any body strays from the root star: the largest apoapsis distance, summed up the tree. */
export function systemExtent(system: StarSystem): number {
  let extent = system.bodies[system.rootId]?.radius ?? 1;
  for (const body of Object.values(system.bodies)) {
    let reach = body.radius;
    let id: BodyId | null = body.id;
    while (id !== null) {
      const b: BodyDef | undefined = system.bodies[id];
      if (!b || !b.orbit) break;
      reach += isHyperbolic(b.orbit) ? Math.abs(b.orbit.a) : apoapsisRadius(b.orbit);
      id = b.parent;
    }
    extent = Math.max(extent, reach);
  }
  return extent;
}

/** ppm at which a circle of radius `radius` (m) around the centre just fits the screen. */
export function fitPpm(width: number, height: number, radius: number): number {
  return Math.min(width, height) / 2 / Math.max(radius, 1);
}

/** Zoom limits for this screen size: [furthest (whole system), closest]. */
export function zoomLimits(width: number, height: number, extent: number): { min: number; max: number } {
  return { min: fitPpm(width, height, extent * 1.15), max: fitPpm(width, height, MAP_CLOSEST_HALF_VIEW) };
}

/** Apply a wheel movement to a zoom target (positive deltaY = scroll down = zoom out). */
export function wheelZoom(target: number, deltaY: number, min: number, max: number): number {
  return clamp(target * Math.exp(-deltaY * WHEEL_LOG_PER_UNIT), min, max);
}

export function clamp(x: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, x));
}

/**
 * A comfortable radius (m) to frame when focusing a body: its moons' orbits if it has any,
 * otherwise a good part of its sphere of influence (or a few radii for the star's children).
 */
export function bodyFitRadius(system: StarSystem, bodyId: BodyId): number {
  const body = system.bodies[bodyId];
  if (!body) return 1e7;
  let r = body.radius * 3;
  for (const child of Object.values(system.bodies)) {
    if (child.parent !== bodyId || !child.orbit) continue;
    const reach = isHyperbolic(child.orbit) ? Math.abs(child.orbit.a) : apoapsisRadius(child.orbit);
    r = Math.max(r, reach * 1.15);
  }
  if (r === body.radius * 3 && Number.isFinite(body.soiRadius)) r = Math.max(r, body.soiRadius * 0.6);
  return r;
}

/** Map a point already relative to the camera centre (m) to screen pixels. */
export function toScreen(view: MapView, dx: number, dy: number): Vec2 {
  return { x: view.width / 2 + dx * view.ppm, y: view.height / 2 - dy * view.ppm };
}

/** Screen pixels back to metres relative to the camera centre. */
export function fromScreen(view: MapView, sx: number, sy: number): Vec2 {
  return { x: (sx - view.width / 2) / view.ppm, y: -(sy - view.height / 2) / view.ppm };
}

/** What a projection needs. */
export interface MapView {
  ppm: number;
  width: number;
  height: number;
}

/** Mutable camera used by the map scene. A thin stateful shell around the functions above. */
export class MapCamera implements MapView {
  ppm = 1e-4;
  ppmTarget = 1e-4;
  width = 800;
  height = 600;
  minPpm = 1e-9;
  maxPpm = 1;
  frameBodyId: BodyId = '';
  /** Camera centre in the frame body's frame (m). */
  centre: Vec2 = { x: 0, y: 0 };
  /** Leftover offset from the previous focus, in the current frame (m); decays to zero. */
  glide: Vec2 = { x: 0, y: 0 };
  /** The player's own offset from the focus, from dragging the map (m). Kept until refocus. */
  pan: Vec2 = { x: 0, y: 0 };

  constructor(private readonly extent: number) {}

  resize(width: number, height: number): void {
    this.width = width;
    this.height = height;
    const lim = zoomLimits(width, height, this.extent);
    this.minPpm = lim.min;
    this.maxPpm = lim.max;
    this.ppm = clamp(this.ppm, lim.min, lim.max);
    this.ppmTarget = clamp(this.ppmTarget, lim.min, lim.max);
  }

  /** Set the zoom instantly (scene entry, debug). */
  setZoom(ppm: number): void {
    this.ppm = this.ppmTarget = clamp(ppm, this.minPpm, this.maxPpm);
  }

  /** Ease towards a new zoom. */
  zoomTo(ppm: number): void {
    this.ppmTarget = clamp(ppm, this.minPpm, this.maxPpm);
  }

  /**
   * Re-anchor on a new frame body / target without a visual jump: the old centre, re-expressed
   * in the new frame, becomes a glide offset that decays. `snap` drops the glide.
   */
  retarget(system: StarSystem, frameBodyId: BodyId, target: Vec2, ut: number, snap: boolean): void {
    if (!snap && this.frameBodyId && system.bodies[this.frameBodyId] && system.bodies[frameBodyId]) {
      const old =
        this.frameBodyId === frameBodyId
          ? this.centre
          : convertFrame(system, { pos: this.centre, vel: { x: 0, y: 0 } }, this.frameBodyId, frameBodyId, ut).pos;
      this.glide = { x: old.x - target.x, y: old.y - target.y };
    } else {
      this.glide = { x: 0, y: 0 };
    }
    // The old centre (pan included) is now the glide, so the view eases back onto the focus.
    this.pan = { x: 0, y: 0 };
    this.frameBodyId = frameBodyId;
    this.centre = { x: target.x + this.glide.x, y: target.y + this.glide.y };
  }

  /** Slide the view by a drag of (dx, dy) screen pixels: the map follows the pointer. */
  panBy(dxPixels: number, dyPixels: number): void {
    this.pan = { x: this.pan.x - dxPixels / this.ppm, y: this.pan.y + dyPixels / this.ppm };
    this.centre = { x: this.centre.x - dxPixels / this.ppm, y: this.centre.y + dyPixels / this.ppm };
  }

  /** Is the view dragged away from its focus? */
  get panned(): boolean {
    return this.pan.x !== 0 || this.pan.y !== 0;
  }

  /** Per-frame update: follow `target` (in the frame body's frame), apply the wheel, ease zoom. */
  update(target: Vec2, wheel: number, dt: number): void {
    const k = Math.exp(-FOCUS_GLIDE_RATE * Math.max(dt, 0));
    this.glide = { x: this.glide.x * k, y: this.glide.y * k };
    if (Math.hypot(this.glide.x, this.glide.y) * this.ppm < 0.05) this.glide = { x: 0, y: 0 };
    this.centre = { x: target.x + this.glide.x + this.pan.x, y: target.y + this.glide.y + this.pan.y };
    if (wheel !== 0) this.ppmTarget = wheelZoom(this.ppmTarget, wheel, this.minPpm, this.maxPpm);
    this.ppm = clamp(easeZoom(this.ppm, this.ppmTarget, dt), this.minPpm, this.maxPpm);
  }

  /** Screen position of a point given in `bodyId`'s frame at body time `ut`. */
  project(system: StarSystem, bodyId: BodyId, p: Vec2, ut: number): Vec2 {
    const o = bodyOffset(system, bodyId, this.frameBodyId, ut);
    return toScreen(this, o.x + p.x - this.centre.x, o.y + p.y - this.centre.y);
  }
}

/** A body's position relative to its parent at `ut` (re-exported for the layout code). */
export const bodyRelativeToParent = (system: StarSystem, bodyId: BodyId, ut: number): Vec2 =>
  bodyStateAt(system, bodyId, ut).pos;
