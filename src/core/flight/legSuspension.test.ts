import { describe, expect, it } from 'vitest';
import type { Attachment, Blueprint, BlueprintPart, ControlInput, SimEvent, VesselState, World } from '../types';
import { NEUTRAL_INPUT, PHYSICS_DT } from '../types';
import { PART_CATALOGUE } from '../../data/parts';
import { HALDEN_SYSTEM, LAUNCH_SITE_ANGLE } from '../../data/system';
import { heightAboveTerrain, surfaceVelocityAt } from '../bodies/surface';
import { clamp, normalize, wrapAngle } from '../math/vec2';
import { vesselFromBlueprint } from '../vessel/fromBlueprint';
import { attachedPosition } from '../vessel/layout';
import { isFootPoint, partContactPoints } from '../vessel/legs';
import { worldOffset } from '../vessel/frame';
import { vesselMassProps } from '../vessel/massProps';
import { terrainSlope, tiltFromVertical } from './contact';
import { activeVessel, holdAbove, input, lander, worldWith } from './testHelpers';

/**
 * Landing-leg suspension (contact.ts, LEG_* in constants.ts). With rigid feet, a lander that
 * touched one foot down first (a slope, a little tilt, a little drift) turned its fall into spin,
 * bounced off its other foot and toppled: "the legs take none of the impact".
 */

const pip = HALDEN_SYSTEM.bodies.pip;
const C = PART_CATALOGUE;

/** A surface angle on Pip whose slope is in [lo, hi] and stays within 0.03 rad of it for +-4 m. */
function findSite(lo: number, hi: number): number {
  const n = 200_000;
  const span = 4 / pip.radius;
  for (let i = 0; i < n; i++) {
    const theta = (i / n) * 2 * Math.PI;
    const s = terrainSlope(pip, theta);
    if (s < lo || s > hi) continue;
    if ([-span, -span / 2, span / 2, span].every((d) => Math.abs(terrainSlope(pip, theta + d) - s) < 0.03)) return theta;
  }
  throw new Error(`No site with slope ${lo}..${hi}`);
}
const FLAT = findSite(0, 0.02);

/** A level spot (slope under 0.03 rad for +-3 m) on any body. */
function flatSite(bodyId: string): number {
  const body = HALDEN_SYSTEM.bodies[bodyId];
  const d = 3 / body.radius;
  for (let i = 0; i < 200_000; i++) {
    const t = (i / 200_000) * 2 * Math.PI;
    if ([0, -d, d].every((o) => terrainSlope(body, t + o) < 0.03)) return t;
  }
  throw new Error(`No flat site on ${bodyId}`);
}
const SLOPE = findSite(0.08, 0.12);

/** Move a vessel's legs up or down so their feet are `clearance` m below its lowest other part. */
function legsBelowBell(v: VesselState, clearance: number): VesselState {
  let feet = Infinity;
  let rest = Infinity;
  for (const p of v.parts) {
    partContactPoints(p, C[p.defId]).forEach((q, i) => {
      if (isFootPoint(C[p.defId], i)) feet = Math.min(feet, q.y);
      else if (!C[p.defId].landingLeg) rest = Math.min(rest, q.y);
    });
  }
  for (const p of v.parts) if (C[p.defId].landingLeg) p.pos = { x: p.pos.x, y: p.pos.y + rest - feet - clearance };
  return v;
}

/** Lowest height (m) above the terrain of the vessel's feet, per leg part id. */
function feetHeights(v: VesselState, world: World): number[] {
  const { com } = vesselMassProps(v.parts, C);
  const out = new Map<string, number>();
  for (const p of v.parts) {
    partContactPoints(p, C[p.defId]).forEach((q, i) => {
      if (!isFootPoint(C[p.defId], i)) return;
      const r = worldOffset(v, com, q);
      const h = heightAboveTerrain(pip, { x: v.pos.x + r.x, y: v.pos.y + r.y }, world.state.ut);
      out.set(p.id, Math.min(out.get(p.id) ?? Infinity, h));
    });
  }
  return [...out.values()];
}

/**
 * A tall crewed lander: pod, 2000 tank, vacuum engine, Soft Landing legs on the tank fitted so
 * their feet are 0.35 m below the engine bell. Legs out, engine not yet lit, SAS on hold.
 */
function tallLander(): VesselState {
  const build = (legOffset: number) => {
    const parts: BlueprintPart[] = [];
    const add = (id: string, defId: string, parentId: string | null, attach: Attachment | null, stage: number) => {
      const parent = parts.find((p) => p.id === parentId);
      const pos = parent && attach ? attachedPosition(C[parent.defId], parent.pos, C[defId], attach) : { x: 0, y: 0 };
      parts.push({ id, defId, parentId, attach, pos, flip: attach?.kind === 'radial' && attach.side === 'right', stage });
    };
    const stack: Attachment = { kind: 'stack', parentNode: 'bottom', childNode: 'top' };
    add('pod', 'pod-s', null, null, -1);
    add('tank', 'tank-s-2000', 'pod', stack, -1);
    add('engine', 'engine-s-vac', 'tank', stack, 0);
    add('leg-l', 'legs-s', 'tank', { kind: 'radial', side: 'left', offsetY: legOffset }, 1);
    add('leg-r', 'legs-s', 'tank', { kind: 'radial', side: 'right', offsetY: legOffset }, 1);
    const bp: Blueprint = { version: 1, name: 'Tall Lander', rootId: 'pod', parts };
    const v = vesselFromBlueprint(bp, C, 'v1');
    for (const p of v.parts) {
      if (C[p.defId].landingLeg) {
        p.active = true;
        p.deploy = 1;
      }
    }
    v.nextStage = 0;
    v.sasMode = 'hold';
    return v;
  };
  const v0 = build(0);
  let feet = Infinity;
  let rest = Infinity;
  for (const p of v0.parts) {
    partContactPoints(p, C[p.defId]).forEach((q, i) => {
      if (isFootPoint(C[p.defId], i)) feet = Math.min(feet, q.y);
      else rest = Math.min(rest, q.y);
    });
  }
  return build(rest - feet - 0.35);
}

/**
 * Fly the tall lander down from 300 m under power: no drift but `drift` m/s across the ground,
 * coming down at `final` m/s (plus 15% of the height). At the contact light the engine is cut
 * and the stick let go. Returns the vessel at the end and what happened.
 */
function poweredLanding(site: number, final: number, drift: number) {
  const v = tallLander();
  holdAbove(v, HALDEN_SYSTEM, 'pip', site, 300, 10);
  const world = worldWith(HALDEN_SYSTEM, v);
  const events: SimEvent[] = [...world.step(PHYSICS_DT, input({ stage: true, throttleSet: 0 }))];
  const maxThrust = C['engine-s-vac'].engine!.thrustVac;
  let contact = false;
  let maxTilt = 0;
  for (let i = 0; i < 60 * 300; i++) {
    const s = activeVessel(world);
    if (!s || s.situation === 'landed') break;
    const up = normalize(s.pos);
    const east = { x: -up.y, y: up.x };
    const r = Math.hypot(s.pos.x, s.pos.y);
    const g = pip.mu / (r * r);
    const ground = surfaceVelocityAt(pip, s.pos);
    const rel = { x: s.vel.x - ground.x, y: s.vel.y - ground.y };
    const vUp = rel.x * up.x + rel.y * up.y;
    const vEast = rel.x * east.x + rel.y * east.y;
    const h = Math.min(...feetHeights(s, world));
    if (h < 0.01) contact = true;
    if (contact) maxTilt = Math.max(maxTilt, tiltFromVertical(s));
    const over: Partial<ControlInput> = { rotate: 0, throttleSet: 0 };
    if (!contact) {
      const want = -Math.min(final + 0.15 * Math.max(h, 0), 40);
      const a = {
        x: (drift - vEast) * 0.6 * east.x + ((want - vUp) * 0.6 + g) * up.x,
        y: (drift - vEast) * 0.6 * east.y + ((want - vUp) * 0.6 + g) * up.y,
      };
      const dir = normalize(a);
      const err = wrapAngle(Math.atan2(-dir.x, dir.y) - s.angle);
      over.rotate = clamp(3 * err - 1.5 * s.angVel, -1, 1);
      const mass = vesselMassProps(s.parts, C).mass;
      over.throttleSet = clamp((Math.hypot(a.x, a.y) * mass) / maxThrust, 0, 1) * Math.max(Math.cos(err), 0);
    }
    events.push(...world.step(PHYSICS_DT, input(over)));
  }
  return { end: activeVessel(world), events, maxTilt };
}

describe('landing-leg suspension', () => {
  it('a lander dropped flat-footed onto a slope at 6 m/s lands on its feet, without a hop', () => {
    // The report: one foot touches first, the craft bounces up, turns over and lands on its side.
    for (const legDef of ['legs-s', 'legs-m']) {
      const v = lander({ deployed: true, legDef });
      holdAbove(v, HALDEN_SYSTEM, 'pip', SLOPE, 0.5, 6);
      const world = worldWith(HALDEN_SYSTEM, v);
      const events: SimEvent[] = [];
      let touched = false;
      let hop = 0;
      for (let i = 0; i < 60 * 30; i++) {
        const s = activeVessel(world);
        if (!s || s.situation === 'landed') break;
        events.push(...world.step(PHYSICS_DT, NEUTRAL_INPUT));
        const a = activeVessel(world);
        if (!a) break;
        const feet = feetHeights(a, world);
        if (Math.min(...feet) <= 0) touched = true;
        // Once down, no foot leaves the ground by more than a few centimetres of rocking.
        if (touched) hop = Math.max(hop, Math.min(...feet));
      }
      const end = activeVessel(world)!;
      const info = `${legDef}: hop ${hop}, tilt ${tiltFromVertical(end)}`;
      expect(end.situation, info).toBe('landed');
      expect(events.some((e) => e.type === 'partDestroyed'), info).toBe(false);
      expect(tiltFromVertical(end), info).toBeLessThan(terrainSlope(pip, SLOPE) + 0.1);
      expect(hop, info).toBeLessThan(0.1);
    }
  });

  it('a tall crewed lander stays upright across a powered-touchdown envelope', { timeout: 60_000 }, () => {
    // Up to ~5 m/s at contact, with or without 1.5 m/s of sideways drift, flat ground or a 0.1 rad slope.
    for (const [name, site] of [['flat', FLAT], ['slope', SLOPE]] as const) {
      for (const final of [1, 3]) {
        for (const drift of [0, 1.5]) {
          const { end, events, maxTilt } = poweredLanding(site, final, drift);
          const info = `${name} final ${final} drift ${drift}: max tilt ${maxTilt}`;
          expect(end, info).toBeDefined();
          expect(end!.situation, info).toBe('landed');
          expect(events.some((e) => e.type === 'partDestroyed'), info).toBe(false);
          expect(tiltFromVertical(end!), info).toBeLessThan(terrainSlope(pip, site) + 0.1);
          expect(maxTilt, info).toBeLessThan(0.5);
        }
      }
    }
  });

  it('standing, the feet are on the ground (settling lifts the vessel out of the springs)', () => {
    const v = lander({ deployed: true });
    holdAbove(v, HALDEN_SYSTEM, 'pip', FLAT, 0.3, 3);
    const world = worldWith(HALDEN_SYSTEM, v);
    for (let i = 0; i < 60 * 30 && activeVessel(world)!.situation !== 'landed'; i++) world.step(PHYSICS_DT, NEUTRAL_INPUT);
    const end = activeVessel(world)!;
    expect(end.situation).toBe('landed');
    const feet = feetHeights(end, world);
    expect(Math.min(...feet)).toBeGreaterThan(-0.005);
    expect(Math.min(...feet)).toBeLessThan(0.05);
  });

  it('settles once its legs are at rest, not at the bottom of their stroke, on light and heavy worlds', () => {
    // Pip (1.5 m/s^2), the home world (9.81) and Veil (14): the leg springs sag very differently.
    const sites: [string, number][] = [['pip', FLAT], ['brindle', LAUNCH_SITE_ANGLE], ['veil', flatSite('veil')]];
    for (const [bodyId, site] of sites) {
      const body = HALDEN_SYSTEM.bodies[bodyId];
      // Feet 0.3 m below the bell: a 5 m/s touchdown squashes the struts until the bell nearly
      // touches, and for a moment the vessel is still there.
      const v = legsBelowBell(lander({ deployed: true }), 0.3);
      holdAbove(v, HALDEN_SYSTEM, bodyId, site, 0.3, 5);
      const world = worldWith(HALDEN_SYSTEM, v);
      let before = 0;
      let steps = 0;
      while (activeVessel(world)!.situation === 'flight' && steps++ < 60 * 10) {
        before = Math.hypot(activeVessel(world)!.pos.x, activeVessel(world)!.pos.y);
        world.step(PHYSICS_DT, NEUTRAL_INPUT);
      }
      const end = activeVessel(world)!;
      const info = `${bodyId}: ${steps} steps`;
      expect(end.situation, info).toBe('landed');
      expect(steps, info).toBeLessThan(60 * 6);
      // Settling lifts it out of its springs' resting sag only: centimetres, not a squashed stroke.
      const lift = Math.hypot(end.pos.x, end.pos.y) - before;
      expect(Math.abs(lift), info).toBeLessThan(0.05 + body.mu / body.radius ** 2 / 60);
      expect(tiltFromVertical(end), info).toBeLessThan(0.05);
    }
  });

  it('legs fitted just below an engine bell still save it from a hard touchdown', () => {
    // Raise the legs until their feet are only 8 cm below the bell: the bell is the struts' end
    // stop. 11 m/s is just inside the Soft Landing leg's rating.
    for (const site of [FLAT, SLOPE]) {
      const v = legsBelowBell(lander({ deployed: true }), 0.08);
      holdAbove(v, HALDEN_SYSTEM, 'pip', site, 0.05, 11);
      const world = worldWith(HALDEN_SYSTEM, v);
      const events: SimEvent[] = [];
      for (let i = 0; i < 60 * 30 && activeVessel(world)?.situation === 'flight'; i++) {
        events.push(...world.step(PHYSICS_DT, NEUTRAL_INPUT));
      }
      const end = activeVessel(world);
      expect(events.filter((e) => e.type === 'partDestroyed')).toEqual([]);
      expect(end?.situation).toBe('landed');
      expect(tiltFromVertical(end!)).toBeLessThan(terrainSlope(pip, site) + 0.1);
    }
  });
});
