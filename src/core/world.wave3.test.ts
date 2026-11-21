import { describe, expect, it } from 'vitest';
import { loadFixture } from '../app/fixtures';
import { PART_CATALOGUE } from '../data/parts';
import { STARTER_ROCKET } from '../data/starterRocket';
import { HALDEN_SYSTEM } from '../data/system';
import type { ControlInput, ManeuverNode, SimEvent, VesselState, World } from './types';
import { MAX_PHYSICS_WARP_INDEX, NEUTRAL_INPUT, PHYSICS_DT, WARP_RATES } from './types';
import { createWorld, NODE_BURN_REASON, NODE_WARP_REASON, WARP_REFUSED_PREFIX } from './world';
import { nodeAttitude } from './flight/control';
import {
  apoapsisRadius,
  NODE_MISSED_AFTER,
  NODE_WARP_LEAD,
  nodeBurnVector,
  nodeDeltaV,
  nodeTiming,
  orbitPeriod,
  periapsisRadius,
  predictWithNodes,
  stateToElements,
  vesselPropulsion,
} from './orbit';
import { saveFromJson, saveToJson, serialize } from './save';

/** The two world methods added before Wave 3. S7 owns this file from Wave 3. */

const padWorld = () => {
  const world = createWorld(HALDEN_SYSTEM, PART_CATALOGUE);
  world.spawnOnPad(STARTER_ROCKET);
  return world;
};

describe('setManeuverNodes', () => {
  it('stores copies of the nodes sorted by time, and ignores unknown vessels', () => {
    const world = padWorld();
    const nodes = [
      { id: 'b', ut: 200, prograde: 5, radial: 0 },
      { id: 'a', ut: 100, prograde: 50, radial: -3 },
    ];
    world.setManeuverNodes('v1', nodes);
    const stored = world.state.vessels[0].nodes!;
    expect(stored.map((n) => n.id)).toEqual(['a', 'b']);
    expect(stored[0]).not.toBe(nodes[1]);
    world.setManeuverNodes('nope', nodes);
    world.setManeuverNodes('v1', []);
    expect(world.state.vessels[0].nodes).toEqual([]);
  });

  it('survives stepping and a JSON round trip', () => {
    const world = padWorld();
    world.setManeuverNodes('v1', [{ id: 'a', ut: 1e6, prograde: 10, radial: 0 }]);
    for (let i = 0; i < 10; i++) world.step(PHYSICS_DT, NEUTRAL_INPUT);
    const copy = JSON.parse(JSON.stringify(world.state));
    expect(copy.vessels[0].nodes).toEqual([{ id: 'a', ut: 1e6, prograde: 10, radial: 0 }]);
  });
});

describe('switchVessel', () => {
  it('refuses unknown vessels and accepts the current one', () => {
    const world = padWorld();
    expect(world.switchVessel('nope')).toBe(false);
    expect(world.switchVessel('v1')).toBe(true);
  });

  it('switches freely when the active vessel is landed or on rails, resetting warp', () => {
    const world = createWorld(HALDEN_SYSTEM, PART_CATALOGUE, loadFixture('orbit', HALDEN_SYSTEM, PART_CATALOGUE));
    const first = world.state.activeVesselId!;
    const second = world.spawnOnPad(STARTER_ROCKET); // now active, landed
    world.state.warpIndex = 2;
    expect(world.switchVessel(first)).toBe(true);
    expect(world.state.activeVesselId).toBe(first);
    expect(world.state.warpIndex).toBe(0);
    expect(world.switchVessel(second)).toBe(true); // the orbiting one is on rails
  });

  it('mid-flight only reaches a nearby vessel, and cuts the throttle of the one left behind', () => {
    const world = padWorld();
    world.step(PHYSICS_DT, { ...NEUTRAL_INPUT, throttleSet: 1, stage: true });
    for (let i = 0; i < 60 * 20; i++) world.step(PHYSICS_DT, NEUTRAL_INPUT);
    world.step(PHYSICS_DT, { ...NEUTRAL_INPUT, stage: true }); // drop the first stage
    const active = world.state.vessels.find((v) => v.id === world.state.activeVesselId)!;
    expect(active.situation).toBe('flight');
    const dropped = world.state.vessels.find((v) => v.id !== active.id)!;

    // Something far away is out of reach.
    const far = { ...JSON.parse(JSON.stringify(dropped)), id: 'far' };
    far.pos = { x: dropped.pos.x + 50_000, y: dropped.pos.y };
    world.state.vessels.push(far);
    expect(world.switchVessel('far')).toBe(false);
    expect(world.state.activeVesselId).toBe(active.id);

    expect(active.throttle).toBeGreaterThan(0);
    expect(world.switchVessel(dropped.id)).toBe(true);
    expect(world.state.activeVesselId).toBe(dropped.id);
    expect(active.throttle).toBe(0);
  });
});

// --- Manoeuvre nodes (S7) ------------------------------------------------------------------------

const input = (over: Partial<ControlInput> = {}): ControlInput => ({ ...NEUTRAL_INPUT, ...over });
const orbitWorld = (): World => createWorld(HALDEN_SYSTEM, PART_CATALOGUE, loadFixture('orbit', HALDEN_SYSTEM, PART_CATALOGUE));
const activeOf = (w: World): VesselState => w.state.vessels.find((v) => v.id === w.state.activeVesselId)!;
const brindle = HALDEN_SYSTEM.bodies.brindle;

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

const node = (ut: number, prograde: number, radial = 0, id = 'n1'): ManeuverNode => ({ id, ut, prograde, radial });
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** Where warp must stop for the vessel's first node. */
function stopUt(w: World): number {
  const v = activeOf(w);
  return nodeTiming(v.nodes![0], vesselPropulsion(v, PART_CATALOGUE)).burnStartUt - NODE_WARP_LEAD;
}

describe('SAS node mode', () => {
  it('T offers node only while the vessel has a node', () => {
    const w = orbitWorld();
    const cycle = () => {
      const seen: string[] = [];
      for (let i = 0; i < 6; i++) {
        w.step(PHYSICS_DT, input({ sasCycle: true }));
        seen.push(activeOf(w).sasMode);
      }
      return seen;
    };
    activeOf(w).sasMode = 'off';
    expect(cycle()).toEqual(['hold', 'prograde', 'retrograde', 'off', 'hold', 'prograde']);
    w.setManeuverNodes(activeOf(w).id, [node(w.state.ut + 1000, 50)]);
    activeOf(w).sasMode = 'off';
    expect(cycle()).toEqual(['hold', 'prograde', 'retrograde', 'node', 'off', 'hold']);
  });

  it('points along the node burn, and holds the current attitude with no node', () => {
    const w = orbitWorld();
    const v = activeOf(w);
    const period = orbitPeriod(v.orbit!, brindle.mu);
    // A quarter orbit on (counter-clockwise from the top) radial out is world -x.
    w.setManeuverNodes(v.id, [node(w.state.ut + period / 4, 0, 40)]);
    w.step(PHYSICS_DT, input({ sasMode: 'node' }));
    const want = nodeAttitude(activeOf(w), brindle, w.state.ut)!;
    // Nose along world -x is attitude +pi/2.
    expect(wrap(want - Math.PI / 2)).toBeCloseTo(0, 6);
    expect(activeOf(w).sasTarget).toBeCloseTo(want, 6);

    const w2 = orbitWorld();
    activeOf(w2).angle = 0.3;
    w2.step(PHYSICS_DT, input({ sasMode: 'node' }));
    expect(activeOf(w2).sasMode).toBe('node');
    expect(activeOf(w2).sasTarget).toBeCloseTo(0.3, 9);
  });
});

describe('time warp and nodes', () => {
  it('eases down ahead of the burn start, stops exactly there at 1x, and never skips it', () => {
    const w = orbitWorld();
    const v = activeOf(w);
    const period = orbitPeriod(v.orbit!, brindle.mu);
    w.setManeuverNodes(v.id, [node(w.state.ut + 3 * period, 200)]);
    const stop = stopUt(w);
    const events: SimEvent[] = [];
    let maxIdx = 0;
    for (let i = 0; i < 200_000 && w.state.ut < stop; i++) {
      const prev = w.state.ut;
      events.push(...tick(w, input({ warpStep: i < 30 ? 1 : 0 })));
      maxIdx = Math.max(maxIdx, w.state.warpIndex);
      expect(w.state.ut).toBeLessThanOrEqual(stop + 1e-9);
      expect(w.state.ut).toBeGreaterThan(prev);
    }
    expect(maxIdx).toBeGreaterThan(MAX_PHYSICS_WARP_INDEX + 1);
    expect(w.state.ut).toBeCloseTo(stop, 6);
    expect(w.state.warpIndex).toBe(0);
    const warps = events.filter((e) => e.type === 'warpChanged');
    const last = warps[warps.length - 1];
    expect(last).toMatchObject({ type: 'warpChanged', warpIndex: 0, reason: NODE_WARP_REASON });
    expect(NODE_WARP_REASON.startsWith(WARP_REFUSED_PREFIX)).toBe(false);
    expect(warps.some((e) => e.type === 'warpChanged' && e.reason === 'manoeuvre node ahead')).toBe(true);
    // Warping again from there stops once more, exactly at the burn start.
    const burnStart = stop + NODE_WARP_LEAD;
    const again: SimEvent[] = [];
    for (let i = 0; i < 10_000 && w.state.ut < burnStart; i++) {
      again.push(...tick(w, input({ warpStep: i < 6 ? 1 : 0 })));
      if (w.state.warpIndex > 0) expect(w.state.ut).toBeLessThanOrEqual(burnStart + 1e-9);
    }
    const drop = again.filter((e) => e.type === 'warpChanged' && e.warpIndex === 0).pop()!;
    expect(drop).toMatchObject({ reason: NODE_BURN_REASON });
    expect(drop.ut).toBeCloseTo(burnStart, 6);
    // From the burn start on, warp is the player's choice.
    const ut = w.state.ut;
    tick(w, input({ warpStep: 1 }));
    expect(w.state.warpIndex).toBe(1);
    expect(w.state.ut).toBeGreaterThan(ut);
  });

  it('a node planned inside the lead window still stops warp at its burn start', () => {
    const w = orbitWorld();
    for (let i = 0; i < 6; i++) tick(w, input({ warpStep: 1 }));
    expect(w.state.warpIndex).toBeGreaterThan(MAX_PHYSICS_WARP_INDEX);
    w.setManeuverNodes(activeOf(w).id, [node(w.state.ut + 6, 50)]);
    const burnStart = stopUt(w) + NODE_WARP_LEAD;
    const events: SimEvent[] = [];
    for (let i = 0; i < 1000 && w.state.warpIndex > 0; i++) events.push(...tick(w));
    expect(w.state.ut).toBeCloseTo(burnStart, 6);
    expect(events.filter((e) => e.type === 'warpChanged').pop()).toMatchObject({ warpIndex: 0, reason: NODE_BURN_REASON });
  });

  it('stops for the node at physics warp too', () => {
    const w = orbitWorld();
    w.setManeuverNodes(activeOf(w).id, [node(w.state.ut + 40, 100)]);
    const stop = stopUt(w);
    for (let i = 0; i < 3; i++) tick(w, input({ warpStep: 1 }));
    expect(w.state.warpIndex).toBe(3);
    const events: SimEvent[] = [];
    for (let i = 0; i < 10_000 && w.state.warpIndex > 0; i++) events.push(...tick(w));
    // The drop happens exactly there (the rest of that tick then runs at 1x).
    const drop = events.find((e) => e.type === 'warpChanged')!;
    expect(drop).toMatchObject({ warpIndex: 0, reason: NODE_WARP_REASON });
    expect(drop.ut).toBeCloseTo(stop, 9);
  });
});

describe('node execution', () => {
  it('a scripted burn (SAS node, throttle until done) ends within 1% of the planned apoapsis and removes the node', () => {
    const w = orbitWorld();
    const v = activeOf(w);
    const ut0 = w.state.ut;
    const period = orbitPeriod(v.orbit!, brindle.mu);
    const planned = node(ut0 + period / 3, 300, 20);
    w.setManeuverNodes(v.id, [planned]);
    const plan = predictWithNodes(HALDEN_SYSTEM, 'brindle', { pos: v.pos, vel: v.vel }, ut0, [planned], 4);
    const plannedAp = apoapsisRadius(plan.after[0].patches[0].elements) - brindle.radius;
    const plannedPe = periapsisRadius(plan.after[0].patches[0].elements) - brindle.radius;

    // Point at the node and warp up to it.
    tick(w, input({ sasMode: 'node' }));
    for (let i = 0; i < 100_000 && w.state.ut < stopUt(w) - 1e-6; i++) tick(w, input({ warpStep: i % 5 === 0 ? 1 : 0 }));
    expect(w.state.warpIndex).toBe(0);

    // Wait for the burn start, then burn, easing off as the node runs out.
    const start = nodeTiming(activeOf(w).nodes![0], vesselPropulsion(activeOf(w), PART_CATALOGUE)).burnStartUt;
    for (let i = 0; i < 60 * 60 && w.state.ut < start; i++) tick(w);
    const dir0 = Math.atan2(plan.after[0].burn.y, plan.after[0].burn.x);
    let directionDrift = 0;
    let ticks = 0;
    while ((activeOf(w).nodes?.length ?? 0) > 0 && ticks++ < 60 * 120) {
      const cur = activeOf(w);
      const n = cur.nodes![0];
      const b = nodeBurnVector({ pos: cur.pos, vel: cur.vel }, brindle.mu, w.state.ut, n);
      directionDrift = Math.max(directionDrift, Math.abs(wrap(Math.atan2(b.y, b.x) - dir0)));
      tick(w, input({ throttleSet: Math.min(1, nodeDeltaV(n) / 40) }));
    }
    tick(w, input({ throttleSet: 0 }));
    const after = activeOf(w);
    expect(after.nodes).toEqual([]);
    expect(after.sasMode).toBe('hold');
    // The burn kept pointing the planned way.
    expect(directionDrift).toBeLessThan(0.02);
    const el = stateToElements({ pos: after.pos, vel: after.vel }, brindle.mu, w.state.ut);
    const ap = apoapsisRadius(el) - brindle.radius;
    const pe = periapsisRadius(el) - brindle.radius;
    expect(Math.abs(ap - plannedAp) / plannedAp).toBeLessThan(0.01);
    expect(Math.abs(pe - plannedPe) / plannedPe).toBeLessThan(0.02);
  });

  it('thrust long before the burn does not count, and a missed node is dropped', () => {
    const w = orbitWorld();
    const ut0 = w.state.ut;
    w.setManeuverNodes(activeOf(w).id, [node(ut0 + 1500, 100)]);
    w.step(PHYSICS_DT, input({ throttleSet: 1 }));
    for (let i = 0; i < 30; i++) w.step(PHYSICS_DT, NEUTRAL_INPUT);
    w.step(PHYSICS_DT, input({ throttleSet: 0 }));
    expect(activeOf(w).nodes![0].prograde).toBe(100);
    // Coast past it: kept for NODE_MISSED_AFTER after the burn would have ended, then dropped.
    const t = nodeTiming(activeOf(w).nodes![0], vesselPropulsion(activeOf(w), PART_CATALOGUE));
    const end = ut0 + 1500 + t.burnTime! / 2;
    while (w.state.ut < end + NODE_MISSED_AFTER - 5) w.step(Math.min(5, end + NODE_MISSED_AFTER - 5 - w.state.ut), NEUTRAL_INPUT);
    expect(activeOf(w).nodes).toHaveLength(1);
    w.step(10, NEUTRAL_INPUT);
    expect(activeOf(w).nodes).toEqual([]);
  });

  it('save -> load mid-burn gives the same result as carrying on', () => {
    const w = orbitWorld();
    w.setManeuverNodes(activeOf(w).id, [node(w.state.ut + 15, 150, -10), node(w.state.ut + 4000, 30, 0, 'n2')]);
    w.step(PHYSICS_DT, input({ sasMode: 'node' }));
    for (let i = 0; i < 60 * 12; i++) w.step(PHYSICS_DT, NEUTRAL_INPUT);
    w.step(PHYSICS_DT, input({ throttleSet: 1 }));
    for (let i = 0; i < 60; i++) w.step(PHYSICS_DT, NEUTRAL_INPUT);
    expect(nodeDeltaV(activeOf(w).nodes![0])).toBeLessThan(140);
    const b = createWorld(HALDEN_SYSTEM, PART_CATALOGUE, saveFromJson(saveToJson(serialize(w, 'mid-burn'))).world);
    expect(b.state).toEqual(w.state);
    expect(activeOf(b).nodes).toHaveLength(2);
    const ea: SimEvent[] = [];
    const eb: SimEvent[] = [];
    for (let i = 0; i < 60 * 4; i++) {
      ea.push(...w.step(PHYSICS_DT, NEUTRAL_INPUT));
      eb.push(...b.step(PHYSICS_DT, NEUTRAL_INPUT));
    }
    expect(eb).toEqual(ea);
    expect(b.state).toEqual(w.state);
  });
});
