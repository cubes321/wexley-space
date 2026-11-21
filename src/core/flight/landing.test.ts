import { describe, expect, it } from 'vitest';
import type { BodyDef, ControlInput, SimEvent, StarSystem, VesselState, World } from '../types';
import { NEUTRAL_INPUT, PHYSICS_DT } from '../types';
import { PART_CATALOGUE } from '../../data/parts';
import { STARTER_ROCKET } from '../../data/starterRocket';
import { HALDEN_SYSTEM } from '../../data/system';
import { heightAboveTerrain, surfaceAngleAt, surfaceVelocityAt } from '../bodies/surface';
import { clamp, normalize, wrapAngle } from '../math/vec2';
import { vesselFromBlueprint } from '../vessel/fromBlueprint';
import { contactMinY, partContactPoints } from '../vessel/legs';
import { worldOffset } from '../vessel/frame';
import { vesselMassProps } from '../vessel/massProps';
import { terrainSlope, tiltFromVertical } from './contact';
import { activeVessel, holdAbove, input, lander, worldWith } from './testHelpers';

/**
 * Landing (S9): slopes, tipping, legs, and a scripted powered landing on Pip.
 *
 * Real terrain is gentle (and S8 is retuning it), so the hillside tests use "Hilly", a copy of
 * Pip with its terrain heights scaled up until slopes of ~0.5 rad exist, and SCAN it for a site
 * with the slope they need instead of hard-coding one.
 */

const pip = HALDEN_SYSTEM.bodies.pip;

function hillySystem(): StarSystem {
  let max = 0;
  for (let i = 0; i < 20_000; i++) max = Math.max(max, terrainSlope(pip, (i / 20_000) * 2 * Math.PI));
  const k = 0.6 / max;
  const hilly: BodyDef = { ...pip, id: 'hilly', terrain: { ...pip.terrain!, maxHeight: pip.terrain!.maxHeight * k, flatSites: [] } };
  return { ...HALDEN_SYSTEM, bodies: { ...HALDEN_SYSTEM.bodies, hilly } };
}
const HILLY = hillySystem();

/** A surface angle whose slope is in [lo, hi] and stays within 0.03 rad of it for +-4 m. */
function findSite(body: BodyDef, lo: number, hi: number): number {
  const n = 200_000;
  const span = 4 / body.radius;
  for (let i = 0; i < n; i++) {
    const theta = (i / n) * 2 * Math.PI;
    const s = terrainSlope(body, theta);
    if (s < lo || s > hi) continue;
    if ([-span, -span / 2, span / 2, span].every((d) => Math.abs(terrainSlope(body, theta + d) - s) < 0.03)) return theta;
  }
  throw new Error(`No site with slope ${lo}..${hi} on ${body.id}`);
}

/** Step until the vessel is landed (or gone, or out of time). */
function runUntilLanded(world: World, seconds: number, events: SimEvent[], over: Partial<ControlInput> = {}): VesselState | undefined {
  for (let i = 0; i < seconds * 60; i++) {
    const v = activeVessel(world);
    if (!v || v.situation === 'landed') return v;
    events.push(...world.step(PHYSICS_DT, i === 0 ? input(over) : NEUTRAL_INPUT));
  }
  return activeVessel(world);
}

/** The angle between the vessel's nose and the local terrain normal there. */
function tiltFromSlope(v: VesselState, body: BodyDef, ut: number): number {
  return Math.abs(tiltFromVertical(v) - terrainSlope(body, surfaceAngleAt(body, v.pos, ut)));
}

/** Height (m) of the vessel's lowest contact point above the terrain beneath it. */
function lowestPointHeight(v: VesselState, body: BodyDef, ut: number): number {
  const { com } = vesselMassProps(v.parts, PART_CATALOGUE);
  let h = Infinity;
  for (const p of v.parts) {
    for (const q of partContactPoints(p, PART_CATALOGUE[p.defId])) {
      const r = worldOffset(v, com, q);
      h = Math.min(h, heightAboveTerrain(body, { x: v.pos.x + r.x, y: v.pos.y + r.y }, ut));
    }
  }
  return h;
}

/** A tall, narrow stack with no legs: pod, two big tanks, engine. Tips past about 0.2 rad. */
function tallStack(): VesselState {
  const v = vesselFromBlueprint(STARTER_ROCKET, PART_CATALOGUE, 'v1');
  v.parts = v.parts.filter((p) => ['pod', 'tank-u', 'engine-u'].includes(p.id) || p.id === 'tank-l1');
  // Re-hang tank-1 under the upper tank, in place of the upper engine; the engine under it.
  const tankU = v.parts.find((p) => p.id === 'tank-u')!;
  const tank1 = v.parts.find((p) => p.id === 'tank-l1')!;
  const eng = v.parts.find((p) => p.id === 'engine-u')!;
  tank1.parentId = 'tank-u';
  tank1.pos = { x: 0, y: tankU.pos.y - 2 };
  eng.parentId = 'tank-l1';
  eng.pos = { x: 0, y: tank1.pos.y - 1.75 };
  return v;
}

describe('slopes and tipping', () => {
  const body = HILLY.bodies.hilly;
  const theta = findSite(body, 0.33, 0.42);

  it('a lander on deployed legs stands on a hillside at the slope angle', { timeout: 30_000 }, () => {
    const v = lander({ deployed: true });
    holdAbove(v, HILLY, 'hilly', theta, 0.3, 1);
    const world = worldWith(HILLY, v);
    const events: SimEvent[] = [];
    const landed = runUntilLanded(world, 30, events)!;
    const info = JSON.stringify({ slope: terrainSlope(body, theta), events: events.map((e) => e.type) });
    expect(landed.situation, info).toBe('landed');
    expect(events.some((e) => e.type === 'partDestroyed'), info).toBe(false);
    expect(tiltFromVertical(landed), info).toBeGreaterThan(0.25);
    expect(tiltFromSlope(landed, body, world.state.ut), info).toBeLessThan(0.08);
    // ...and stays there.
    for (let i = 0; i < 120; i++) world.step(PHYSICS_DT, NEUTRAL_INPUT);
    expect(activeVessel(world)!.situation).toBe('landed');
  });

  it('SAS hold left on does not keep a lander balancing on one foot', { timeout: 30_000 }, () => {
    const site = findSite(body, 0.12, 0.18);
    const v = lander({ deployed: true });
    holdAbove(v, HILLY, 'hilly', site, 0.3, 1.5);
    const world = worldWith(HILLY, v);
    const events: SimEvent[] = [];
    const landed = runUntilLanded(world, 20, events, { sasMode: 'hold' })!;
    expect(landed.situation).toBe('landed');
    expect(landed.sasMode).toBe('hold');
    expect(tiltFromSlope(landed, body, world.state.ut)).toBeLessThan(0.05);
  });

  it('a lander standing on the hillside lifts off once and climbs', { timeout: 30_000 }, () => {
    const v = lander({ deployed: true });
    holdAbove(v, HILLY, 'hilly', theta, 0.3, 1);
    const world = worldWith(HILLY, v);
    const events: SimEvent[] = [];
    runUntilLanded(world, 30, events);
    expect(activeVessel(world)!.situation).toBe('landed');
    const h0 = heightAboveTerrain(body, activeVessel(world)!.pos, world.state.ut);
    const after: SimEvent[] = [];
    activeVessel(world)!.parts.find((p) => p.id === 'engine')!.active = true; // (legs already staged)
    after.push(...world.step(PHYSICS_DT, input({ throttleSet: 1, sasMode: 'hold' })));
    for (let i = 0; i < 3 * 60; i++) after.push(...world.step(PHYSICS_DT, NEUTRAL_INPUT));
    const changes = after.filter((e) => e.type === 'situationChanged');
    expect(changes).toEqual([expect.objectContaining({ from: 'landed', to: 'flight' })]);
    expect(after.some((e) => e.type === 'landed' || e.type === 'partDestroyed')).toBe(false);
    expect(heightAboveTerrain(body, activeVessel(world)!.pos, world.state.ut)).toBeGreaterThan(h0 + 20);
  });

  it('a tall stack without legs set down on the same hillside topples onto its side', { timeout: 30_000 }, () => {
    const v = tallStack();
    holdAbove(v, HILLY, 'hilly', theta, 0.3, 1);
    const world = worldWith(HILLY, v);
    const events: SimEvent[] = [];
    let maxTilt = 0;
    let landedUpright = false;
    for (let i = 0; i < 60 * 60; i++) {
      const now = activeVessel(world);
      if (!now) break;
      if (now.situation === 'landed') {
        landedUpright ||= tiltFromVertical(now) < 0.6;
        break;
      }
      maxTilt = Math.max(maxTilt, tiltFromVertical(now));
      events.push(...world.step(PHYSICS_DT, NEUTRAL_INPUT));
    }
    const end = activeVessel(world);
    const info = JSON.stringify({ maxTilt, events: events.map((e) => e.type) });
    expect(landedUpright, info).toBe(false);
    expect(end, info).toBeDefined();
    expect(end!.situation, info).toBe('landed');
    expect(tiltFromVertical(end!), info).toBeGreaterThan(1.0);
  });

  it('a tilted touchdown on legs rocks back onto both feet and stands', () => {
    const flat = findSite(pip, 0, 0.02);
    const v = lander({ deployed: true });
    holdAbove(v, HALDEN_SYSTEM, 'pip', flat, 0.4, 2);
    v.angle += 0.25;
    const world = worldWith(HALDEN_SYSTEM, v);
    const events: SimEvent[] = [];
    const landed = runUntilLanded(world, 30, events)!;
    expect(landed.situation).toBe('landed');
    expect(tiltFromSlope(landed, pip, world.state.ut)).toBeLessThan(0.05);
    expect(events.some((e) => e.type === 'partDestroyed')).toBe(false);
  });
});

describe('touchdown speed (Wave 4, S13 item 9)', () => {
  it('the landed event reports the first contact speed, not what is left after rocking', () => {
    const flat = findSite(pip, 0, 0.02);
    const v = lander({ deployed: true });
    holdAbove(v, HALDEN_SYSTEM, 'pip', flat, 0.05, 4);
    v.angle += 0.25; // one foot first: it rocks onto the other before settling
    const world = worldWith(HALDEN_SYSTEM, v);
    const events: SimEvent[] = [];
    let steps = 0;
    let settledAfter = 0;
    while (activeVessel(world)?.situation !== 'landed' && steps++ < 60 * 30) {
      events.push(...world.step(PHYSICS_DT, NEUTRAL_INPUT));
      if (activeVessel(world)?.touchdownSpeed !== undefined) settledAfter++;
    }
    const landed = events.find((e) => e.type === 'landed') as Extract<SimEvent, { type: 'landed' }>;
    expect(landed).toBeDefined();
    expect(settledAfter).toBeGreaterThan(10); // it did rock for a while
    // About 4 m/s down, plus the swing of the tilted foot: not the creep speed at the end.
    expect(landed.speed).toBeGreaterThan(3.5);
    expect(landed.speed).toBeLessThan(6);
    expect(activeVessel(world)!.touchdownSpeed).toBeUndefined();
  });

  it('is forgotten once the vessel is well clear of the ground again', () => {
    const flat = findSite(pip, 0, 0.02);
    const v = lander({ deployed: true });
    holdAbove(v, HALDEN_SYSTEM, 'pip', flat, 0.05, 3);
    const world = worldWith(HALDEN_SYSTEM, v);
    world.step(PHYSICS_DT, NEUTRAL_INPUT);
    world.step(PHYSICS_DT, NEUTRAL_INPUT);
    expect(activeVessel(world)!.touchdownSpeed).toBeGreaterThan(2.5);
    // Pick it up and carry it 10 m up: the next touchdown starts afresh.
    const a = activeVessel(world)!;
    const up = normalize(a.pos);
    a.pos = { x: a.pos.x + up.x * 10, y: a.pos.y + up.y * 10 };
    a.situation = 'flight';
    a.landedSurfaceAngle = null;
    world.step(PHYSICS_DT, NEUTRAL_INPUT);
    expect(activeVessel(world)!.touchdownSpeed).toBeUndefined();
  });
});

describe('landing legs', () => {
  const flat = findSite(pip, 0, 0.02);
  const drop = (v: VesselState, speed: number) => {
    holdAbove(v, HALDEN_SYSTEM, 'pip', flat, 0.05, speed);
    const world = worldWith(HALDEN_SYSTEM, v);
    const events: SimEvent[] = [];
    runUntilLanded(world, 20, events);
    return { world, events };
  };

  it('absorb a touchdown that breaks the same vessel without them', () => {
    const withLegs = drop(lander({ deployed: true }), 10.5);
    expect(withLegs.events.filter((e) => e.type === 'partDestroyed')).toEqual([]);
    expect(activeVessel(withLegs.world)!.situation).toBe('landed');
    expect(activeVessel(withLegs.world)!.parts).toHaveLength(5);

    const without = drop(lander({ legs: false }), 10.5);
    expect(without.events).toContainEqual(expect.objectContaining({ type: 'partDestroyed', defId: 'engine-s-lander' }));
  });

  it('break above their maxTouchdownSpeed', () => {
    const { events } = drop(lander({ deployed: true }), PART_CATALOGUE['legs-s'].landingLeg!.maxTouchdownSpeed + 2);
    expect(events).toContainEqual(expect.objectContaining({ type: 'partDestroyed', defId: 'legs-s' }));
  });

  it('deploy over their deployTime when staged, and widen the footing', () => {
    const v = lander();
    v.nextStage = 1;
    holdAbove(v, HALDEN_SYSTEM, 'pip', flat, 50);
    const world = worldWith(HALDEN_SYSTEM, v);
    const minY0 = contactMinY(v.parts, PART_CATALOGUE);
    world.step(PHYSICS_DT, input({ stage: true }));
    const legs = () => activeVessel(world)!.parts.filter((p) => p.defId === 'legs-s');
    expect(legs().every((p) => p.active && p.deploy! > 0 && p.deploy! < 0.05)).toBe(true);
    const time = PART_CATALOGUE['legs-s'].landingLeg!.deployTime;
    for (let i = 0; i < (time / 2) * 60; i++) world.step(PHYSICS_DT, NEUTRAL_INPUT);
    expect(legs()[0].deploy).toBeGreaterThan(0.45);
    expect(legs()[0].deploy).toBeLessThan(0.55);
    for (let i = 0; i < time * 60; i++) world.step(PHYSICS_DT, NEUTRAL_INPUT);
    expect(legs().every((p) => p.deploy === 1)).toBe(true);
    expect(contactMinY(activeVessel(world)!.parts, PART_CATALOGUE)).toBeLessThan(minY0 - 1);
  });

  it('staged on the ground, lift the vessel and settle it again on its feet', () => {
    const v = lander();
    v.nextStage = 1;
    holdAbove(v, HALDEN_SYSTEM, 'pip', flat, 0.05, 0.5);
    const world = worldWith(HALDEN_SYSTEM, v);
    const events: SimEvent[] = [];
    runUntilLanded(world, 10, events);
    const before = heightAboveTerrain(pip, activeVessel(world)!.pos, world.state.ut);
    events.push(...world.step(PHYSICS_DT, input({ stage: true })));
    expect(activeVessel(world)!.situation).toBe('flight');
    runUntilLanded(world, 20, events);
    for (let i = 0; i < 60; i++) world.step(PHYSICS_DT, NEUTRAL_INPUT);
    const after = activeVessel(world)!;
    expect(after.situation).toBe('landed');
    expect(heightAboveTerrain(pip, after.pos, world.state.ut)).toBeGreaterThan(before + 0.5);
    expect(tiltFromVertical(after)).toBeLessThan(0.05);
    expect(events.some((e) => e.type === 'partDestroyed')).toBe(false);
  });
});

describe('a scripted powered landing on Pip', () => {
  it('ends landed upright with every part', { timeout: 60_000 }, () => {
    const site = findSite(pip, 0, 0.05);
    const v = lander();
    holdAbove(v, HALDEN_SYSTEM, 'pip', site, 1500, 25);
    // Drifting across the ground at 40 m/s as well.
    const up0 = normalize(v.pos);
    v.vel = { x: v.vel.x - up0.y * 40, y: v.vel.y + up0.x * 40 };
    const world = worldWith(HALDEN_SYSTEM, v);
    const events: SimEvent[] = [];
    events.push(...world.step(PHYSICS_DT, input({ stage: true, throttleSet: 0 }))); // light the engine
    const maxThrust = PART_CATALOGUE['engine-s-lander'].engine!.thrustVac;
    let legsOut = false;
    let touchdownSpeed = -1;
    let contact = false;
    let contactSpeed = -1;
    for (let i = 0; i < 10 * 60 * 60; i++) {
      const s = activeVessel(world);
      if (!s || s.situation === 'landed') break;
      const mp = vesselMassProps(s.parts, PART_CATALOGUE);
      const up = normalize(s.pos);
      const r = Math.hypot(s.pos.x, s.pos.y);
      const g = pip.mu / (r * r);
      const ground = surfaceVelocityAt(pip, s.pos);
      const rel = { x: s.vel.x - ground.x, y: s.vel.y - ground.y };
      const vUp = rel.x * up.x + rel.y * up.y;
      const h = lowestPointHeight(s, pip, world.state.ut);
      // Contact light: engine off, hands off.
      if (h < 0.3 && !contact) {
        contact = true;
        contactSpeed = -vUp;
      }

      const over: Partial<ControlInput> = {};
      if (!legsOut && h < 400) {
        over.stage = true;
        legsOut = true;
      }
      // Wanted velocity: no drift, coming down at 2 m/s plus 15% of the height (max 40 m/s).
      const want = -Math.min(2 + 0.15 * Math.max(h, 0), 40);
      const drift = { x: rel.x - vUp * up.x, y: rel.y - vUp * up.y };
      const k = 0.6;
      const a = {
        x: -drift.x * k + ((want - vUp) * k + g) * up.x,
        y: -drift.y * k + ((want - vUp) * k + g) * up.y,
      };
      const dir = normalize(a);
      const target = Math.atan2(-dir.x, dir.y);
      const err = wrapAngle(target - s.angle);
      over.rotate = contact ? 0 : clamp(3 * err - 1.5 * s.angVel, -1, 1);
      const throttle = contact ? 0 : clamp((Math.hypot(a.x, a.y) * mp.mass) / maxThrust, 0, 1) * Math.max(Math.cos(err), 0);
      over.throttleSet = throttle;
      const before = events.length;
      events.push(...world.step(PHYSICS_DT, input(over)));
      const touched = events.slice(before).find((e) => e.type === 'landed');
      if (touched && touched.type === 'landed') touchdownSpeed = touched.speed;
    }
    const end = activeVessel(world)!;
    const info = JSON.stringify({ touchdownSpeed, contactSpeed, events: events.filter((e) => e.type !== 'engineFlameout') });
    expect(end.situation, info).toBe('landed');
    expect(end.parentBodyId).toBe('pip');
    expect(end.parts, info).toHaveLength(5);
    expect(events.some((e) => e.type === 'partDestroyed'), info).toBe(false);
    // Standing on its feet: tilted only as much as the ground under it.
    expect(tiltFromSlope(end, pip, world.state.ut), info).toBeLessThan(0.1);
    expect(tiltFromVertical(end), info).toBeLessThan(terrainSlope(pip, surfaceAngleAt(pip, end.pos, world.state.ut)) + 0.1);
    // A controlled touchdown: coming down at a few m/s when the contact light came on.
    expect(contactSpeed, info).toBeGreaterThan(0);
    expect(contactSpeed, info).toBeLessThan(6);
    expect(touchdownSpeed, info).toBeGreaterThanOrEqual(0);
    // Throttle cut on the ground: it stays put.
    for (let i = 0; i < 120; i++) world.step(PHYSICS_DT, input({ throttleSet: 0 }));
    expect(activeVessel(world)!.situation).toBe('landed');
  });
});
