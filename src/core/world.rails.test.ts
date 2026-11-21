import { describe, expect, it } from 'vitest';
import { loadFixture, type FixtureName } from '../app/fixtures';
import { PART_CATALOGUE } from '../data/parts';
import { STARTER_ROCKET } from '../data/starterRocket';
import { HALDEN_SYSTEM } from '../data/system';
import { altitudeAt } from './bodies/surface';
import { apoapsisRadius, bodyStateAt, orbitPeriod, periapsisRadius, stateToElements } from './orbit';
import type { ControlInput, SimEvent, VesselState, World } from './types';
import { MAX_PHYSICS_WARP_INDEX, NEUTRAL_INPUT, PHYSICS_DT, WARP_RATES } from './types';
import { canRecover, createWorld, maxWarpForAltitude, recoverVessel, WARP_REFUSED_PREFIX } from './world';
import { enterRails, leaveRails, propagateRails, railsFloorAltitude } from './flight/rails';
import { DEBRIS_RANGE } from './flight/constants';
import { deserialize, saveFromJson, saveToJson, serialize } from './save';

const brindle = HALDEN_SYSTEM.bodies.brindle;
const pip = HALDEN_SYSTEM.bodies.pip;
const MAX_WARP = WARP_RATES.length - 1;
const loadPipState = (ut: number) => bodyStateAt(HALDEN_SYSTEM, 'pip', ut).pos;

const input = (over: Partial<ControlInput> = {}): ControlInput => ({ ...NEUTRAL_INPUT, ...over });
const fixtureWorld = (name: FixtureName): World =>
  createWorld(HALDEN_SYSTEM, PART_CATALOGUE, loadFixture(name, HALDEN_SYSTEM, PART_CATALOGUE));
const active = (w: World): VesselState => w.state.vessels.find((v) => v.id === w.state.activeVesselId)!;

/** One wall-clock tick the way src/app/loop.ts does it. */
function tick(w: World, inp: ControlInput = NEUTRAL_INPUT): SimEvent[] {
  const idx = w.state.warpIndex;
  if (idx <= MAX_PHYSICS_WARP_INDEX) {
    const out: SimEvent[] = [];
    for (let i = 0; i < WARP_RATES[idx]; i++) out.push(...w.step(PHYSICS_DT, i === 0 ? inp : { ...inp, warpStep: 0 }));
    return out;
  }
  return w.step(PHYSICS_DT * WARP_RATES[idx], inp);
}

describe('rails', () => {
  it('flight -> rails -> flight at the same instant moves the vessel < 1 mm and < 1e-6 m/s', () => {
    for (const name of ['orbit', 'transfer'] as const) {
      const w = fixtureWorld(name);
      const v = active(w);
      leaveRails(v, w.state.ut, []);
      const pos = { ...v.pos };
      const vel = { ...v.vel };
      enterRails(v, brindle, w.state.ut, []);
      propagateRails(v, brindle, w.state.ut, 0);
      leaveRails(v, w.state.ut, []);
      expect(Math.hypot(v.pos.x - pos.x, v.pos.y - pos.y)).toBeLessThan(1e-3);
      expect(Math.hypot(v.vel.x - vel.x, v.vel.y - vel.y)).toBeLessThan(1e-6);
    }
  });

  it('a coasting vessel in flight goes on rails by itself, and thrust takes it off again', () => {
    const w = fixtureWorld('orbit');
    const v = active(w);
    leaveRails(v, w.state.ut, []);
    const events = w.step(PHYSICS_DT, NEUTRAL_INPUT);
    expect(events).toContainEqual(expect.objectContaining({ type: 'situationChanged', from: 'flight', to: 'rails' }));
    expect(active(w).situation).toBe('rails');

    const off = w.step(PHYSICS_DT, input({ throttleSet: 1 }));
    expect(off).toContainEqual(expect.objectContaining({ type: 'situationChanged', from: 'rails', to: 'flight' }));
    expect(active(w).situation).toBe('flight');
    w.step(PHYSICS_DT, input({ throttleSet: 0 }));
    expect(active(w).situation).toBe('rails');
    expect(active(w).orbit).not.toBeNull();

    w.step(PHYSICS_DT, input({ rotate: 1 }));
    expect(active(w).situation).toBe('flight');
  });

  it('rails propagation matches the analytic orbit and keeps the apsides through 10 orbits at warp', () => {
    const w = fixtureWorld('orbit');
    const el0 = { ...active(w).orbit! };
    const period = orbitPeriod(el0, brindle.mu);
    const t0 = w.state.ut;
    while (w.state.warpIndex < MAX_WARP) {
      const before = w.state.warpIndex;
      tick(w, input({ warpStep: 1 }));
      if (w.state.warpIndex === before) break;
    }
    expect(w.state.warpIndex).toBe(maxWarpForAltitude(brindle, 80_000));
    expect(w.state.warpIndex).toBeGreaterThan(MAX_PHYSICS_WARP_INDEX);
    let n = 0;
    while (w.state.ut < t0 + 10 * period) {
      tick(w);
      n++;
    }
    const v = active(w);
    expect(v.situation).toBe('rails');
    const el = stateToElements({ pos: v.pos, vel: v.vel }, brindle.mu, w.state.ut);
    expect(Math.abs(apoapsisRadius(el) - apoapsisRadius(el0))).toBeLessThan(1);
    expect(Math.abs(periapsisRadius(el) - periapsisRadius(el0))).toBeLessThan(1);
    expect(n).toBeLessThan(20_000);
  });

  it('with SAS prograde on rails the nose follows the orbital velocity', () => {
    const w = fixtureWorld('orbit');
    for (let i = 0; i < 100; i++) tick(w);
    const v = active(w);
    expect(Math.abs(Math.atan2(-v.vel.x, v.vel.y) - v.angle) % (2 * Math.PI)).toBeLessThan(1e-9);
  });
});

describe('time warp', () => {
  it('is refused above 4x in the atmosphere', () => {
    const w = createWorld(HALDEN_SYSTEM, PART_CATALOGUE);
    w.spawnOnPad(STARTER_ROCKET);
    w.step(PHYSICS_DT, input({ stage: true, throttleSet: 1 }));
    for (let i = 0; i < 300; i++) w.step(PHYSICS_DT, NEUTRAL_INPUT);
    w.step(PHYSICS_DT, input({ throttleSet: 0 }));
    expect(active(w).situation).toBe('flight');
    let refused: SimEvent | undefined;
    for (let i = 0; i < 8; i++) {
      for (const e of tick(w, input({ warpStep: 1 }))) if (e.type === 'warpChanged' && e.reason.startsWith(WARP_REFUSED_PREFIX)) refused = e;
    }
    expect(w.state.warpIndex).toBe(MAX_PHYSICS_WARP_INDEX);
    expect(refused).toMatchObject({ reason: `${WARP_REFUSED_PREFIX}in the atmosphere` });
  });

  it('is refused above 4x under thrust, and drops when the vessel leaves rails', () => {
    const w = fixtureWorld('orbit');
    tick(w, input({ warpStep: 1 }));
    tick(w, input({ warpStep: 1 }));
    tick(w, input({ warpStep: 1 }));
    tick(w, input({ warpStep: 1 }));
    tick(w, input({ warpStep: 1 }));
    expect(w.state.warpIndex).toBeGreaterThan(MAX_PHYSICS_WARP_INDEX);
    const events = tick(w, input({ throttleSet: 1 }));
    expect(events).toContainEqual(expect.objectContaining({ type: 'warpChanged', warpIndex: 0 }));
    expect(active(w).situation).toBe('flight');
    for (let i = 0; i < 8; i++) tick(w, input({ warpStep: 1 }));
    expect(w.state.warpIndex).toBe(MAX_PHYSICS_WARP_INDEX);
    tick(w, input({ throttleSet: 0 }));
    tick(w, input({ warpStep: 1 }));
    expect(w.state.warpIndex).toBe(MAX_PHYSICS_WARP_INDEX + 1);
  });

  it('is allowed on the pad, and the pad vessel stays put', () => {
    const w = createWorld(HALDEN_SYSTEM, PART_CATALOGUE);
    w.spawnOnPad(STARTER_ROCKET);
    for (let i = 0; i < MAX_WARP; i++) tick(w, input({ warpStep: 1 }));
    expect(w.state.warpIndex).toBe(MAX_WARP);
    const ut0 = w.state.ut;
    for (let i = 0; i < 10; i++) tick(w);
    expect(w.state.ut - ut0).toBeCloseTo(10 * WARP_RATES[MAX_WARP] * PHYSICS_DT, 3);
    const v = active(w);
    expect(v.situation).toBe('landed');
    expect(v.launchUt).toBe(w.state.ut); // the mission clock has not started
  });

  it('stops exactly at atmosphere entry and drops to 1x', () => {
    const w = fixtureWorld('orbit');
    const v = active(w);
    // Slow the vessel so its periapsis is inside the atmosphere.
    leaveRails(v, w.state.ut, []);
    v.vel = { x: v.vel.x * 0.97, y: v.vel.y * 0.97 };
    v.sasMode = 'off';
    v.angVel = 0;
    w.step(PHYSICS_DT, NEUTRAL_INPUT);
    expect(active(w).situation).toBe('rails');
    const all: SimEvent[] = [];
    for (let i = 0; i < 20_000 && active(w).situation === 'rails'; i++) {
      all.push(...tick(w, input({ warpStep: w.state.warpIndex < MAX_WARP ? 1 : 0 })));
    }
    expect(active(w).situation).toBe('flight');
    expect(altitudeAt(brindle, active(w).pos)).toBeCloseTo(railsFloorAltitude(brindle), 2);
    expect(w.state.warpIndex).toBe(0);
    const reasons = all.filter((e) => e.type === 'warpChanged').map((e) => (e as { reason: string }).reason);
    expect(reasons).toContain('atmosphere entry');
  });
});

describe('sphere-of-influence changes', () => {
  it('the transfer fixture at maximum warp enters Pip, with warp dropping first', () => {
    const w = fixtureWorld('transfer');
    const all: SimEvent[] = [];
    let ticks = 0;
    while (active(w).parentBodyId === 'brindle' && ticks++ < 100_000) {
      all.push(...tick(w, input({ warpStep: w.state.warpIndex < MAX_WARP ? 1 : 0 })));
    }
    const soi = all.findIndex((e) => e.type === 'soiChanged');
    expect(soi).toBeGreaterThanOrEqual(0);
    expect(all[soi]).toMatchObject({ type: 'soiChanged', from: 'brindle', to: 'pip' });
    // Warp reached a high rate on the way out, then dropped before the encounter.
    const warps = all.slice(0, soi).filter((e) => e.type === 'warpChanged') as Extract<SimEvent, { type: 'warpChanged' }>[];
    expect(Math.max(...warps.map((e) => e.warpIndex))).toBeGreaterThanOrEqual(8);
    expect(warps[warps.length - 1].warpIndex).toBe(MAX_PHYSICS_WARP_INDEX + 1);
    expect(warps[warps.length - 1].reason).toBe('approaching Pip');
    // Not skipped past: the vessel is on Pip's SOI boundary.
    const v = active(w);
    expect(v.situation).toBe('rails');
    expect(Math.hypot(v.pos.x, v.pos.y)).toBeLessThan(pip.soiRadius);
    expect(Math.hypot(v.pos.x, v.pos.y)).toBeGreaterThan(pip.soiRadius * 0.99);
    expect(v.orbit).not.toBeNull();
  });

  it('a step much longer than the time to the boundary stops at it', () => {
    const w = fixtureWorld('transfer');
    w.state.warpIndex = MAX_WARP;
    const events = w.step(1e6, NEUTRAL_INPUT);
    const soi = events.find((e) => e.type === 'soiChanged');
    expect(soi).toBeDefined();
    expect(w.state.ut).toBe(soi!.ut);
    expect(w.state.warpIndex).toBe(MAX_PHYSICS_WARP_INDEX + 1);
  });

  it('a vessel aimed at Pip comes off rails at its terrain-clearance altitude', () => {
    const w = fixtureWorld('transfer');
    let ticks = 0;
    while (ticks++ < 200_000 && active(w).situation === 'rails') {
      tick(w, input({ warpStep: w.state.warpIndex < MAX_WARP ? 1 : 0 }));
    }
    const v = active(w);
    expect(v.parentBodyId).toBe('pip');
    expect(v.situation).toBe('flight');
    expect(altitudeAt(pip, v.pos)).toBeCloseTo(railsFloorAltitude(pip), 2);
    expect(w.state.warpIndex).toBe(0);
  });

  it('a vessel leaving Pip on a hyperbola returns to Brindle', () => {
    const w = fixtureWorld('orbit');
    const v = active(w);
    // 300 km above Pip, moving at 1.5x escape speed.
    const r = pip.radius + 300_000;
    const speed = 1.5 * Math.sqrt((2 * pip.mu) / r);
    v.parentBodyId = 'pip';
    v.pos = { x: r, y: 0 };
    v.vel = { x: 0, y: speed };
    v.orbit = stateToElements({ pos: v.pos, vel: v.vel }, pip.mu, w.state.ut);
    const all: SimEvent[] = [];
    for (let i = 0; i < 100_000 && active(w).parentBodyId === 'pip'; i++) {
      all.push(...tick(w, input({ warpStep: w.state.warpIndex < MAX_WARP ? 1 : 0 })));
    }
    expect(all).toContainEqual(expect.objectContaining({ type: 'soiChanged', from: 'pip', to: 'brindle' }));
    expect(active(w).situation).toBe('rails');
    const pipNow = loadPipState(w.state.ut);
    const d = Math.hypot(active(w).pos.x - pipNow.x, active(w).pos.y - pipNow.y);
    expect(d).toBeGreaterThan(pip.soiRadius * 0.999);
    expect(d).toBeLessThan(pip.soiRadius * 1.01);
  });
});

describe('debris', () => {
  function ascend(): World {
    const w = createWorld(HALDEN_SYSTEM, PART_CATALOGUE);
    w.spawnOnPad(STARTER_ROCKET);
    w.step(PHYSICS_DT, input({ stage: true, throttleSet: 1 }));
    for (let i = 0; i < 60 * 20; i++) w.step(PHYSICS_DT, NEUTRAL_INPUT);
    return w;
  }

  it('a dropped stage has its throttle cut and falls away in flight, then is removed out of range', () => {
    const w = ascend();
    const events = w.step(PHYSICS_DT, input({ stage: true }));
    const split = events.find((e) => e.type === 'vesselSplit') as Extract<SimEvent, { type: 'vesselSplit' }>;
    expect(split).toBeDefined();
    const debris = w.state.vessels.find((v) => v.id === split.newVesselId)!;
    expect(debris.throttle).toBe(0);
    expect(active(w).throttle).toBe(1);
    expect(debris.situation).toBe('flight');
    const all: SimEvent[] = [];
    for (let i = 0; i < 60 * 60 && w.state.vessels.length > 1; i++) all.push(...w.step(PHYSICS_DT, NEUTRAL_INPUT));
    const removed = all.find((e) => e.type === 'vesselRemoved' && e.vesselId === split.newVesselId);
    expect(removed).toMatchObject({ reason: 'debris out of range' });
    // Removed only once it was out of range.
    expect(w.state.vessels).toHaveLength(1);
  });

  it('a stage dropped in orbit goes on rails, and is removed when it reaches the atmosphere', () => {
    const w = fixtureWorld('orbit');
    // Give the orbit fixture a decoupler stage by flying the whole rocket in its place.
    const full = createWorld(HALDEN_SYSTEM, PART_CATALOGUE);
    full.spawnOnPad(STARTER_ROCKET);
    const rocket = active(full);
    const v = active(w);
    rocket.parentBodyId = 'brindle';
    rocket.situation = 'flight';
    rocket.landedSurfaceAngle = null;
    rocket.pos = v.pos;
    rocket.vel = { x: v.vel.x * 0.98, y: v.vel.y * 0.98 }; // periapsis inside the atmosphere
    rocket.angle = v.angle;
    rocket.nextStage = 1;
    w.state.vessels = [rocket];
    w.state.activeVesselId = rocket.id;
    w.state.nextVesselSeq = 2;
    const events = w.step(PHYSICS_DT, input({ stage: true }));
    const split = events.find((e) => e.type === 'vesselSplit') as Extract<SimEvent, { type: 'vesselSplit' }>;
    w.step(PHYSICS_DT, NEUTRAL_INPUT);
    const debris = w.state.vessels.find((x) => x.id === split.newVesselId)!;
    expect(debris.situation).toBe('rails');
    // Put the active vessel back on a safe circular orbit so only the debris comes down.
    const kept = active(w);
    leaveRails(kept, w.state.ut, []);
    const r = Math.hypot(kept.pos.x, kept.pos.y);
    const vc = Math.sqrt(brindle.mu / r);
    kept.vel = { x: (-kept.pos.y / r) * vc, y: (kept.pos.x / r) * vc };
    kept.sasMode = 'off';
    kept.angVel = 0;
    const all: SimEvent[] = [];
    for (let i = 0; i < 60 * 60 * 30 && w.state.vessels.some((x) => x.id === split.newVesselId); i++) {
      all.push(...w.step(PHYSICS_DT * 10, NEUTRAL_INPUT));
    }
    expect(all).toContainEqual(
      expect.objectContaining({ type: 'vesselRemoved', vesselId: split.newVesselId, reason: 'debris re-entered unattended' }),
    );
    expect(DEBRIS_RANGE).toBeGreaterThan(0);
  });
});

describe('mission clock', () => {
  it('starts at lift-off, not on the pad', () => {
    const w = createWorld(HALDEN_SYSTEM, PART_CATALOGUE);
    w.spawnOnPad(STARTER_ROCKET);
    for (let i = 0; i < 120; i++) w.step(PHYSICS_DT, NEUTRAL_INPUT);
    expect(active(w).launchUt).toBe(w.state.ut);
    let liftoff = NaN;
    for (let i = 0; i < 600 && Number.isNaN(liftoff); i++) {
      const inp = i === 0 ? input({ stage: true, throttleSet: 1 }) : NEUTRAL_INPUT;
      for (const e of w.step(PHYSICS_DT, inp)) if (e.type === 'situationChanged' && e.to === 'flight') liftoff = e.ut;
    }
    expect(active(w).launchUt).toBeCloseTo(liftoff, 9);
    for (let i = 0; i < 60; i++) w.step(PHYSICS_DT, NEUTRAL_INPUT);
    expect(w.state.ut - active(w).launchUt).toBeGreaterThan(0.9);
  });
});

describe('recovery', () => {
  it('removes a vessel landed on Brindle and refuses one in flight', () => {
    const w = createWorld(HALDEN_SYSTEM, PART_CATALOGUE);
    const id = w.spawnOnPad(STARTER_ROCKET);
    expect(canRecover(HALDEN_SYSTEM, active(w))).toBe(true);
    expect(recoverVessel(w, id)).toBe(true);
    expect(w.state.vessels).toHaveLength(0);
    expect(w.state.activeVesselId).toBeNull();
    const o = fixtureWorld('orbit');
    expect(recoverVessel(o, 'v1')).toBe(false);
    expect(o.state.vessels).toHaveLength(1);
  });
});

describe('saves', () => {
  /** A scripted mixture of everything: lift-off, staging, debris, coasting on rails, warp. */
  function script(i: number): ControlInput {
    if (i === 0) return input({ stage: true, throttleSet: 1 });
    if (i === 30) return input({ sasMode: 'prograde' });
    if (i === 60 * 25) return input({ stage: true });
    if (i === 60 * 27) return input({ throttleSet: 0 });
    if (i > 60 * 28 && i % 50 === 0) return input({ warpStep: 1 });
    if (i % 97 === 0) return input({ rotate: 0.5 });
    return NEUTRAL_INPUT;
  }

  it('save -> load -> step N equals step N without saving', () => {
    const a = createWorld(HALDEN_SYSTEM, PART_CATALOGUE);
    a.spawnOnPad(STARTER_ROCKET);
    for (let i = 0; i < 60 * 10; i++) tick(a, script(i));
    const text = saveToJson(serialize(a, 'test'));
    const b = createWorld(HALDEN_SYSTEM, PART_CATALOGUE, saveFromJson(text).world);
    expect(b.state).toEqual(a.state);
    const ea: SimEvent[] = [];
    const eb: SimEvent[] = [];
    for (let i = 60 * 10; i < 60 * 40; i++) {
      ea.push(...tick(a, script(i)));
      eb.push(...tick(b, script(i)));
    }
    expect(ea.length).toBeGreaterThan(0);
    expect(eb).toEqual(ea);
    expect(b.state).toEqual(a.state);
  });

  it('save -> load -> step N matches across rails warp and the Pip SOI entry', () => {
    const a = fixtureWorld('transfer');
    const warpUp = (i: number) => input({ warpStep: i % 3 === 0 ? 1 : 0 });
    for (let i = 0; i < 40; i++) tick(a, warpUp(i));
    expect(a.state.warpIndex).toBeGreaterThan(MAX_PHYSICS_WARP_INDEX);
    const b = createWorld(HALDEN_SYSTEM, PART_CATALOGUE, saveFromJson(saveToJson(serialize(a, 'mid-warp'))).world);
    expect(b.state).toEqual(a.state);
    const ea: SimEvent[] = [];
    const eb: SimEvent[] = [];
    for (let i = 40; i < 100_000 && active(a).situation === 'rails'; i++) {
      ea.push(...tick(a, warpUp(i)));
      eb.push(...tick(b, warpUp(i)));
    }
    expect(ea.some((e) => e.type === 'soiChanged')).toBe(true);
    expect(eb).toEqual(ea);
    expect(b.state).toEqual(a.state);
  });

  it('a snapshot shares nothing with the live world', () => {
    const w = fixtureWorld('orbit');
    const save = serialize(w, 'snap');
    w.step(10, NEUTRAL_INPUT);
    expect(save.world.ut).toBe(600);
    expect(save.world.vessels[0].pos).not.toEqual(w.state.vessels[0].pos);
  });

  it('rejects other versions and malformed saves', () => {
    const w = fixtureWorld('orbit');
    const save = serialize(w, 'x');
    expect(() => deserialize({ ...save, version: 2 })).toThrow(/version/);
    expect(() => deserialize({ version: 1, label: '', world: { ut: 'soon' } })).toThrow(/malformed/);
    expect(() => saveFromJson('{oops')).toThrow(/JSON/);
    expect(deserialize(JSON.parse(saveToJson(save)))).toEqual(w.state);
  });
});
