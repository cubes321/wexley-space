import { describe, expect, it } from 'vitest';
import { loadFixture } from '../app/fixtures';
import { PART_CATALOGUE } from '../data/parts';
import { STARTER_ROCKET } from '../data/starterRocket';
import { HALDEN_SYSTEM } from '../data/system';
import type { ControlInput, SimEvent, VesselState, WarpToKind, World } from './types';
import { MAX_PHYSICS_WARP_INDEX, NEUTRAL_INPUT, PHYSICS_DT, WARP_RATES } from './types';
import {
  createWorld,
  NODE_WARP_REASON,
  WARP_REFUSED_PREFIX,
  WARP_TO_ADJUST,
  WARP_TO_LEAD,
  WARP_TO_START_PREFIX,
  warpToArrivedReason,
} from './world';
import { NODE_WARP_LEAD, nodeTiming, orbitPeriod, stateToElements, timeToApoapsis, timeToPeriapsis, vesselPropulsion } from './orbit';
import { altitudeAt } from './bodies/surface';
import { saveFromJson, saveToJson, serialize } from './save';

const brindle = HALDEN_SYSTEM.bodies.brindle;
const input = (over: Partial<ControlInput> = {}): ControlInput => ({ ...NEUTRAL_INPUT, ...over });
const activeOf = (w: World): VesselState => w.state.vessels.find((v) => v.id === w.state.activeVesselId)!;

/** One wall-clock tick the way src/app/loop.ts does it (edges only on the first physics step). */
function tick(w: World, inp: ControlInput = NEUTRAL_INPUT): SimEvent[] {
  const idx = w.state.warpIndex;
  if (idx > MAX_PHYSICS_WARP_INDEX) return w.step(PHYSICS_DT * WARP_RATES[idx], inp);
  const out: SimEvent[] = [];
  for (let i = 0; i < WARP_RATES[idx]; i++) {
    out.push(...w.step(PHYSICS_DT, i === 0 ? inp : { ...inp, stage: false, throttleSet: null, sasCycle: false, sasMode: null, warpStep: 0, warpTo: undefined }));
  }
  return out;
}

/** The orbit fixture's stage, given `factor` times circular speed: it sits at periapsis of an ellipse. */
function ellipticWorld(factor = 1.08): World {
  const w = createWorld(HALDEN_SYSTEM, PART_CATALOGUE, loadFixture('orbit', HALDEN_SYSTEM, PART_CATALOGUE));
  const v = activeOf(w);
  v.vel = { x: v.vel.x * factor, y: v.vel.y * factor };
  v.orbit = stateToElements({ pos: v.pos, vel: v.vel }, brindle.mu, w.state.ut);
  return w;
}

const apoapsisUt = (w: World) => w.state.ut + timeToApoapsis(activeOf(w).orbit!, brindle.mu, w.state.ut);

/** Tick with no input until warp is back at 1x (or the limit); returns the events. */
function runUntilStopped(w: World, limit = 200_000): { events: SimEvent[]; maxIdx: number } {
  const events: SimEvent[] = [];
  let maxIdx = w.state.warpIndex;
  for (let i = 0; i < limit && w.state.warpIndex > 0; i++) {
    const prev = w.state.ut;
    const out = tick(w);
    // Never two rate changes in one tick: raising and limiting agree.
    expect(out.filter((e) => e.type === 'warpChanged').length).toBeLessThanOrEqual(1);
    events.push(...out);
    maxIdx = Math.max(maxIdx, w.state.warpIndex);
    expect(w.state.ut).toBeGreaterThan(prev);
  }
  return { events, maxIdx };
}

const warpEvents = (events: SimEvent[]) => events.filter((e): e is Extract<SimEvent, { type: 'warpChanged' }> => e.type === 'warpChanged');

describe('warp to', () => {
  it('warps up to rails rates and stops at 1x exactly WARP_TO_LEAD before apoapsis', () => {
    const w = ellipticWorld();
    const target = apoapsisUt(w) - WARP_TO_LEAD;
    const first = tick(w, input({ warpTo: 'apoapsis' }));
    expect(warpEvents(first)[0]).toMatchObject({ reason: `${WARP_TO_START_PREFIX}apoapsis` });
    expect(w.state.warpTarget).toMatchObject({ kind: 'apoapsis', ut: target });
    const { events, maxIdx } = runUntilStopped(w);
    expect(maxIdx).toBeGreaterThan(MAX_PHYSICS_WARP_INDEX + 2);
    expect(w.state.ut).toBeCloseTo(target, 6);
    expect(w.state.warpIndex).toBe(0);
    expect(w.state.warpTarget).toBeUndefined();
    const warps = warpEvents(events);
    expect(warps.pop()).toMatchObject({ warpIndex: 0, reason: warpToArrivedReason('apoapsis') });
    // On the way only quiet adjustments (easing down for the stop).
    expect(warps.every((e) => e.reason === WARP_TO_ADJUST)).toBe(true);
    expect(warps.length).toBeLessThan(20);
  });

  it('goes to the next periapsis when the vessel is at one now', () => {
    const w = ellipticWorld();
    const el = activeOf(w).orbit!;
    expect(timeToPeriapsis(el, brindle.mu, w.state.ut) % orbitPeriod(el, brindle.mu)).toBeLessThan(1);
    const t0 = w.state.ut;
    tick(w, input({ warpTo: 'periapsis' }));
    runUntilStopped(w);
    expect(w.state.ut).toBeCloseTo(t0 + orbitPeriod(el, brindle.mu) - WARP_TO_LEAD, 4);
  });

  it('warps to WARP_TO_LEAD before a node burn start; warping on still meets the node stops', () => {
    const w = ellipticWorld();
    const v = activeOf(w);
    w.setManeuverNodes(v.id, [{ id: 'n1', ut: w.state.ut + 2000, prograde: 100, radial: 0 }]);
    const burnStart = nodeTiming(v.nodes![0], vesselPropulsion(v, PART_CATALOGUE)).burnStartUt;
    tick(w, input({ warpTo: 'node' }));
    const { events } = runUntilStopped(w);
    expect(w.state.ut).toBeCloseTo(burnStart - WARP_TO_LEAD, 6);
    expect(warpEvents(events).pop()).toMatchObject({ reason: warpToArrivedReason('node') });
    // The ordinary node stop still comes next.
    tick(w, input({ warpStep: 1 }));
    const again = runUntilStopped(w);
    // At physics warp the rest of the stopping tick runs at 1x, so check the drop's own time.
    const drop = warpEvents(again.events).pop()!;
    expect(drop).toMatchObject({ warpIndex: 0, reason: NODE_WARP_REASON });
    expect(drop.ut).toBeCloseTo(burnStart - NODE_WARP_LEAD, 6);
  });

  it('a node before the apsis stops it there and ends the warp to', () => {
    const w = ellipticWorld();
    const v = activeOf(w);
    w.setManeuverNodes(v.id, [{ id: 'n1', ut: w.state.ut + 600, prograde: 20, radial: 0 }]);
    const nodeStop = nodeTiming(v.nodes![0], vesselPropulsion(v, PART_CATALOGUE)).burnStartUt - NODE_WARP_LEAD;
    expect(nodeStop).toBeLessThan(apoapsisUt(w) - WARP_TO_LEAD);
    tick(w, input({ warpTo: 'apoapsis' }));
    runUntilStopped(w);
    expect(w.state.ut).toBeCloseTo(nodeStop, 6);
    expect(w.state.warpTarget).toBeUndefined();
    // Nothing raises warp again by itself.
    for (let i = 0; i < 10; i++) tick(w);
    expect(w.state.warpIndex).toBe(0);
  });

  it('uses physics warp inside the atmosphere, rails warp above it, and still stops exactly', () => {
    const w = ellipticWorld();
    const v = activeOf(w);
    // 60 km up (inside the 64 km atmosphere), going 1.15x circular speed horizontally.
    const r = brindle.radius + 60_000;
    v.pos = { x: 0, y: r };
    v.vel = { x: -1.15 * Math.sqrt(brindle.mu / r), y: 0 };
    v.situation = 'flight';
    v.throttle = 0;
    v.orbit = null;
    tick(w, input({ warpTo: 'apoapsis' }));
    const firstGuess = w.state.warpTarget!.ut;
    let sawPhysics = false;
    let sawRails = false;
    for (let i = 0; i < 200_000 && w.state.warpIndex > 0; i++) {
      const inAir = altitudeAt(brindle, activeOf(w).pos) < 64_000;
      if (inAir) expect(w.state.warpIndex).toBeLessThanOrEqual(MAX_PHYSICS_WARP_INDEX);
      if (inAir && w.state.warpIndex === MAX_PHYSICS_WARP_INDEX) sawPhysics = true;
      if (w.state.warpIndex > MAX_PHYSICS_WARP_INDEX) sawRails = true;
      tick(w);
    }
    expect(sawPhysics).toBe(true);
    expect(sawRails).toBe(true);
    // Drag moved the apoapsis on the way up through the air (the first guess was seconds off);
    // the target followed it, so the stop is WARP_TO_LEAD before the real one.
    expect(Math.abs(w.state.ut - firstGuess)).toBeGreaterThan(1);
    expect(timeToApoapsis(activeOf(w).orbit!, brindle.mu, w.state.ut)).toBeCloseTo(WARP_TO_LEAD, 1);
  });

  it('from deeper in the air (45 km) it still stops WARP_TO_LEAD before the real apoapsis', () => {
    const w = ellipticWorld();
    const v = activeOf(w);
    const r = brindle.radius + 45_000;
    v.pos = { x: 0, y: r };
    v.vel = { x: -1.2 * Math.sqrt(brindle.mu / r), y: 0 };
    v.situation = 'flight';
    v.orbit = null;
    tick(w, input({ warpTo: 'apoapsis' }));
    runUntilStopped(w);
    const el = stateToElements({ pos: activeOf(w).pos, vel: activeOf(w).vel }, brindle.mu, w.state.ut);
    expect(timeToApoapsis(el, brindle.mu, w.state.ut)).toBeCloseTo(WARP_TO_LEAD, 1);
  });

  it('refuses under thrust, and does not roll over to a lap the vessel cannot make', () => {
    const burning = ellipticWorld();
    tick(burning, input({ throttleSet: 1 }));
    const out = tick(burning, input({ warpTo: 'apoapsis' }));
    expect(warpEvents(out).pop()).toMatchObject({ reason: `${WARP_REFUSED_PREFIX}under thrust` });
    expect(burning.state.warpTarget).toBeUndefined();

    // Suborbital, just before the top of the arc: the apoapsis "after next" would be underground.
    const arc = ellipticWorld();
    const v = activeOf(arc);
    const r = brindle.radius + 70_000;
    v.pos = { x: 0, y: r };
    v.vel = { x: -600, y: 100 };
    v.situation = 'flight';
    v.orbit = null;
    const el = stateToElements({ pos: v.pos, vel: v.vel }, brindle.mu, arc.state.ut);
    expect(timeToApoapsis(el, brindle.mu, arc.state.ut)).toBeLessThan(WARP_TO_LEAD);
    const refused = arc.step(PHYSICS_DT, input({ warpTo: 'apoapsis' }));
    expect(warpEvents(refused).pop()).toMatchObject({ warpIndex: 0, reason: `${WARP_REFUSED_PREFIX}apoapsis in under ${WARP_TO_LEAD} s` });
    expect(arc.state.warpTarget).toBeUndefined();
  });

  it('the player takes over with a warp step, thrust or a turn; null stops at 1x', () => {
    const takeovers: Partial<ControlInput>[] = [{ warpStep: -1 }, { throttleSet: 1 }, { rotate: 1 }];
    for (const over of takeovers) {
      const w = ellipticWorld();
      tick(w, input({ warpTo: 'apoapsis' }));
      for (let i = 0; i < 5; i++) tick(w);
      expect(w.state.warpTarget).toBeDefined();
      tick(w, input(over));
      expect(w.state.warpTarget).toBeUndefined();
    }
    const w = ellipticWorld();
    tick(w, input({ warpTo: 'apoapsis' }));
    tick(w);
    expect(w.state.warpIndex).toBeGreaterThan(0);
    const out = tick(w, input({ warpTo: null }));
    expect(w.state.warpIndex).toBe(0);
    expect(w.state.warpTarget).toBeUndefined();
    expect(warpEvents(out)[0]).toMatchObject({ warpIndex: 0, reason: 'player' });
  });

  it('refuses what it cannot resolve, leaving warp alone', () => {
    const cases: [World, WarpToKind, string][] = [];
    const pad = createWorld(HALDEN_SYSTEM, PART_CATALOGUE);
    pad.spawnOnPad(STARTER_ROCKET);
    cases.push([pad, 'apoapsis', 'landed'], [ellipticWorld(), 'node', 'no manoeuvre node']);
    cases.push([ellipticWorld(1.5), 'apoapsis', 'no apoapsis on an escape trajectory']);
    for (const [w, kind, why] of cases) {
      const out = w.step(PHYSICS_DT, input({ warpTo: kind }));
      expect(warpEvents(out)).toEqual([{ type: 'warpChanged', ut: w.state.ut - PHYSICS_DT, warpIndex: 0, reason: WARP_REFUSED_PREFIX + why }]);
      expect(w.state.warpTarget).toBeUndefined();
      expect(w.state.warpIndex).toBe(0);
    }
  });

  it('lapses when another vessel becomes active, and survives a save and load', () => {
    const w = ellipticWorld();
    tick(w, input({ warpTo: 'apoapsis' }));
    const loaded = saveFromJson(saveToJson(serialize(w, 'mid warp')), { system: HALDEN_SYSTEM, catalogue: PART_CATALOGUE }).world;
    expect(loaded.warpTarget).toEqual(w.state.warpTarget);
    const copy = createWorld(HALDEN_SYSTEM, PART_CATALOGUE, loaded);
    runUntilStopped(w);
    runUntilStopped(copy);
    expect(copy.state.ut).toBe(w.state.ut);
    const w2 = ellipticWorld();
    tick(w2, input({ warpTo: 'apoapsis' }));
    w2.releaseActiveVessel();
    expect(w2.state.warpTarget).toBeUndefined();
  });

  it('a save with a malformed warp target loads without it', () => {
    const w = ellipticWorld();
    tick(w, input({ warpTo: 'apoapsis' }));
    const save = serialize(w, 'x');
    (save.world as unknown as { warpTarget: unknown }).warpTarget = { kind: 'moon', ut: 'soon' };
    expect(saveFromJson(saveToJson(save)).world.warpTarget).toBeUndefined();
  });
});
