import { Container, Graphics } from 'pixi.js';
import { airPressure } from '../../core/bodies/atmosphere';
import { altitudeAt, surfaceVelocityAt } from '../../core/bodies/surface';
import type { BodyDef, PartCatalogue, PartState, VesselState } from '../../core/types';
import { fuelSourceIds, vesselBounds, vesselMassProps } from '../../core/vessel/massProps';
import { offsetToScreen, pixiRotationFor, type View, viewRadius } from '../camera';
import { buildVesselContainer } from '../parts';

/**
 * Vessels in the current sphere of influence: the active one and any debris in view.
 *
 * Each vessel gets an outer container placed at its on-screen centre of mass (scale = ppm,
 * rotation from its attitude) holding a body container in vessel-local metres. The parts
 * picture is built once per part list (buildVesselContainer with origin (0,0)) and the body
 * container's offset is set from the CURRENT centre of mass every frame, because the centre
 * of mass moves as propellant burns. Plumes (behind the parts) and parachute canopies (in front)
 * are redrawn every frame.
 *
 * When a vessel is only a few pixels tall it is also marked with a small diamond.
 */

interface Entry {
  key: string;
  outer: Container;
  body: Container;
  plumes: Graphics;
  parts: Container;
  chutes: Graphics;
  /** Radius (m) of a circle about the local origin that contains every part. */
  extent: number;
}

const FLAME_OUTER = 0xf28c28;
const FLAME_MID = 0xffc15a;
const FLAME_CORE = 0xfff4d6;
const FABRIC = 0xf2f0ea;
const ORANGE = 0xf28c28;
const LINE = 0x3a3f4b;

export class VesselRenderer {
  readonly container = new Container();
  private markers = new Graphics();
  private entries = new Map<string, Entry>();
  /** Parachute inflation (0..1) per `vesselId:partId`. */
  private chuteOpen = new Map<string, number>();
  private time = 0;

  constructor(private catalogue: PartCatalogue) {
    this.container.addChild(this.markers);
  }

  draw(view: View, vessels: readonly VesselState[], activeId: string | null, body: BodyDef, realDt: number): void {
    this.time += realDt;
    const viewR = viewRadius(view);
    const seen = new Set<string>();
    this.markers.clear();

    for (const v of vessels) {
      if (v.parentBodyId !== body.id) continue;
      seen.add(v.id);
      const entry = this.entryFor(v);
      const dx = v.pos.x - view.centre.x;
      const dy = v.pos.y - view.centre.y;
      if (Math.hypot(dx, dy) - entry.extent > viewR) {
        entry.outer.visible = false;
        continue;
      }
      entry.outer.visible = true;
      const s = offsetToScreen(view, dx, dy);
      const { com } = vesselMassProps(v.parts, this.catalogue);
      entry.outer.position.set(s.x, s.y);
      entry.outer.scale.set(view.ppm);
      entry.outer.rotation = pixiRotationFor(view, v.angle);
      entry.body.position.set(-com.x, com.y);

      const pressure = airPressure(body, altitudeAt(body, v.pos));
      this.drawPlumes(entry.plumes, v, pressure);
      this.drawChutes(entry.chutes, v, body, realDt);

      // Too small to see: add a marker in screen space.
      const sizePx = entry.extent * 2 * view.ppm;
      if (sizePx < 10) {
        const r = v.id === activeId ? 5 : 3.5;
        const colour = v.id === activeId ? ORANGE : 0xb8bfcc;
        this.markers
          .poly([s.x, s.y - r, s.x + r, s.y, s.x, s.y + r, s.x - r, s.y], true)
          .fill({ color: colour, alpha: 0.9 })
          .stroke({ width: 1, color: 0x15181f });
      }
    }

    for (const [id, entry] of this.entries) {
      if (!seen.has(id)) {
        entry.outer.destroy({ children: true });
        this.entries.delete(id);
      }
    }
    for (const key of this.chuteOpen.keys()) {
      if (!seen.has(key.slice(0, key.indexOf(':')))) this.chuteOpen.delete(key);
    }
    // Markers on top of everything.
    this.container.addChild(this.markers);
  }

  destroy(): void {
    for (const e of this.entries.values()) e.outer.destroy({ children: true });
    this.entries.clear();
  }

  private entryFor(v: VesselState): Entry {
    const key = v.parts.map((p) => p.id).join(',');
    const existing = this.entries.get(v.id);
    if (existing && existing.key === key) return existing;
    existing?.outer.destroy({ children: true });

    const outer = new Container();
    const body = new Container();
    const plumes = new Graphics();
    const parts = buildVesselContainer(v.parts, this.catalogue, { x: 0, y: 0 });
    const chutes = new Graphics();
    body.addChild(plumes, parts, chutes);
    outer.addChild(body);
    this.container.addChildAt(outer, 0);

    const b = vesselBounds(v.parts, this.catalogue);
    const { com } = vesselMassProps(v.parts, this.catalogue);
    // Generous: covers the parts about any centre of mass inside the box, plus plumes/canopies.
    const extent =
      Math.hypot(Math.max(b.maxX - com.x, com.x - b.minX), Math.max(b.maxY - com.y, com.y - b.minY)) + 25;
    const entry: Entry = { key, outer, body, plumes, parts, chutes, extent };
    this.entries.set(v.id, entry);
    return entry;
  }

  private drawPlumes(g: Graphics, v: VesselState, pressureAtm: number): void {
    g.clear();
    const byId = new Map(v.parts.map((p) => [p.id, p]));
    const vac = 1 - Math.min(Math.max(pressureAtm, 0), 1);
    for (const p of v.parts) {
      const def = this.catalogue[p.defId];
      const spec = def?.engine;
      if (!spec || !p.active) continue;
      const level = spec.throttleable ? v.throttle : 1;
      if (level <= 0.001) continue;
      if (!hasFuel(v.parts, byId, this.catalogue, p, spec.propellant)) continue;

      const exitY = p.pos.y - def.size.h / 2; // local, y up
      const nozzle = def.size.w * 0.8;
      const flicker = 1 + 0.06 * Math.sin(this.time * 47 + p.pos.y * 3) + 0.04 * Math.sin(this.time * 83);
      const length = def.size.h * (1.0 + 3.2 * level) * (1 + 1.4 * vac) * flicker;
      const spread = nozzle * (0.35 + 2.2 * vac) * (0.7 + 0.3 * level);
      // Pixi y = -local y. The plume runs down from the nozzle exit (towards local -y).
      const y0 = -exitY;
      const layer = (wScale: number, lScale: number, colour: number, alpha: number) => {
        const n = (nozzle * wScale) / 2;
        const e = (spread * wScale) / 2;
        const L = length * lScale;
        g.poly(
          [p.pos.x - n, y0, p.pos.x + n, y0, p.pos.x + e, y0 + L * 0.55, p.pos.x + e * 0.4, y0 + L * 0.85, p.pos.x, y0 + L, p.pos.x - e * 0.4, y0 + L * 0.85, p.pos.x - e, y0 + L * 0.55],
          true,
        ).fill({ color: colour, alpha });
      };
      layer(1.0, 1.0, FLAME_OUTER, 0.55 + 0.25 * (1 - vac));
      layer(0.72, 0.72, FLAME_MID, 0.85);
      layer(0.42, 0.45, FLAME_CORE, 0.95);
    }
  }

  private drawChutes(g: Graphics, v: VesselState, body: BodyDef, realDt: number): void {
    g.clear();
    for (const p of v.parts) {
      const def = this.catalogue[p.defId];
      if (!def?.parachute || !p.active) continue;
      const key = `${v.id}:${p.id}`;
      const open = Math.min(1, (this.chuteOpen.get(key) ?? 0) + realDt / 1.6);
      this.chuteOpen.set(key, open);

      // Canopy streams away from the air-relative velocity; with no airflow it sits on the nose.
      const surf = surfaceVelocityAt(body, v.pos);
      let wx = -(v.vel.x - surf.x);
      let wy = -(v.vel.y - surf.y);
      const speed = Math.hypot(wx, wy);
      if (speed < 2) {
        wx = -Math.sin(v.angle);
        wy = Math.cos(v.angle);
      } else {
        wx /= speed;
        wy /= speed;
      }
      // World direction to vessel-local (rotate by -angle).
      const c = Math.cos(-v.angle);
      const s = Math.sin(-v.angle);
      const ax = wx * c - wy * s;
      const ay = wx * s + wy * c;
      const nx = -ay;
      const ny = ax;

      const ease = open * open * (3 - 2 * open);
      const full = Math.sqrt(def.parachute.deployedCdA) * 0.9;
      const W = full * (0.15 + 0.85 * ease);
      const lines = full * 0.95 * (0.4 + 0.6 * ease);
      const H = W * 0.38;
      const ox = p.pos.x;
      const oy = p.pos.y + def.size.h / 2;
      const mx = ox + ax * lines;
      const my = oy + ay * lines;
      // Local (y up) to Pixi (y down).
      const P = (x: number, y: number): [number, number] => [x, -y];
      const base = (t: number): [number, number] => P(mx + nx * t * W * 0.5, my + ny * t * W * 0.5);
      const dome = (t: number): [number, number] => {
        const h = H * Math.sqrt(Math.max(0, 1 - t * t));
        return P(mx + nx * t * W * 0.5 + ax * h, my + ny * t * W * 0.5 + ay * h);
      };

      // Rigging lines.
      const [px, py] = P(ox, oy);
      for (const t of [-1, -0.5, 0, 0.5, 1]) {
        const [bx, by] = base(t);
        g.moveTo(px, py).lineTo(bx, by);
      }
      g.stroke({ width: Math.max(0.04, W * 0.006), color: LINE, alpha: 0.8 });

      // Gores, alternating colours.
      const gores = 8;
      for (let i = 0; i < gores; i++) {
        const t0 = -1 + (2 * i) / gores;
        const t1 = -1 + (2 * (i + 1)) / gores;
        const steps = 3;
        const pts: number[] = [];
        for (let k = 0; k <= steps; k++) pts.push(...dome(t0 + ((t1 - t0) * k) / steps));
        pts.push(...base(t1), ...base(t0));
        g.poly(pts, true).fill({ color: i % 2 === 0 ? ORANGE : FABRIC });
      }
      // Outline.
      const outline: number[] = [];
      for (let k = 0; k <= 24; k++) outline.push(...dome(-1 + (2 * k) / 24));
      g.poly(outline, false).stroke({ width: Math.max(0.05, W * 0.008), color: 0x15181f });
    }
  }
}

function hasFuel(
  parts: readonly PartState[],
  byId: Map<string, PartState>,
  catalogue: PartCatalogue,
  engine: PartState,
  propellant: 'liquid' | 'solid',
): boolean {
  for (const id of fuelSourceIds(parts, catalogue, engine.id)) {
    if ((byId.get(id)?.resources[propellant] ?? 0) > 0) return true;
  }
  return false;
}
