import { describe, expect, it } from 'vitest';
import { apoapsisRadius, periapsisRadius, stateToElements } from '../core/orbit';
import type { WorldState } from '../core/types';
import { NEUTRAL_INPUT, PHYSICS_DT, WARP_RATES } from '../core/types';
import { createWorld } from '../core/world';
import { PART_CATALOGUE } from '../data/parts';
import { HALDEN_SYSTEM } from '../data/system';
import { STARTER_ROCKET } from '../data/starterRocket';
import { loadFixture } from './fixtures';
import { SimLoop } from './loop';
import { assessDeparture, cycleTarget, nearbyVessels, padOccupants } from './programmeOps';

const brindle = HALDEN_SYSTEM.bodies.brindle;

/** Two second stages in circular orbits (80 km and 200 km), the first one active. */
function twoOrbiters(): WorldState {
  const s = loadFixture('orbit', HALDEN_SYSTEM, PART_CATALOGUE);
  const a = s.vessels[0];
  const b = JSON.parse(JSON.stringify(a)) as typeof a;
  b.id = 'v2';
  b.name = 'Second';
  const r = brindle.radius + 200_000;
  const speed = Math.sqrt(brindle.mu / r);
  b.pos = { x: 0, y: -r };
  b.vel = { x: speed, y: 0 };
  b.orbit = { a: r, e: 0, argPe: 0, meanAnomalyAtEpoch: -Math.PI / 2, epoch: s.ut, dir: 1 };
  s.vessels.push(b);
  s.nextVesselSeq = 3;
  return s;
}

const apsides = (v: WorldState['vessels'][number], ut: number) => {
  const el = stateToElements({ pos: v.pos, vel: v.vel }, brindle.mu, ut);
  return { ap: apoapsisRadius(el), pe: periapsisRadius(el) };
};

describe('vessels left with no active vessel', () => {
  it('stay in their orbits through a day at full warp, and can be flown again', () => {
    const world = createWorld(HALDEN_SYSTEM, PART_CATALOGUE, twoOrbiters());
    const before = world.state.vessels.map((v) => apsides(v, world.state.ut));
    world.state.activeVesselId = null;
    const loop = new SimLoop();
    const t0 = world.state.ut;
    let maxWarp = 0;
    while (world.state.ut < t0 + 86_400) {
      loop.tick(world, { ...NEUTRAL_INPUT, warpStep: 1 });
      maxWarp = Math.max(maxWarp, world.state.warpIndex);
    }
    expect(WARP_RATES[maxWarp]).toBe(WARP_RATES[WARP_RATES.length - 1]);
    expect(world.state.vessels).toHaveLength(2);
    world.state.vessels.forEach((v, i) => {
      expect(v.situation).toBe('rails');
      const now = apsides(v, world.state.ut);
      expect(Math.abs(now.ap - before[i].ap)).toBeLessThan(1);
      expect(Math.abs(now.pe - before[i].pe)).toBeLessThan(1);
    });
    expect(world.switchVessel('v2')).toBe(true);
    expect(world.state.warpIndex).toBe(0);
    world.step(PHYSICS_DT, NEUTRAL_INPUT);
    expect(world.state.activeVesselId).toBe('v2');
  });
});

describe('switching to nearby vessels and leaving a flight', () => {
  /** The pad rocket fired its first stage and dropped it: two vessels a few metres apart in flight. */
  function staged() {
    const world = createWorld(HALDEN_SYSTEM, PART_CATALOGUE);
    world.spawnOnPad(STARTER_ROCKET);
    world.step(PHYSICS_DT, { ...NEUTRAL_INPUT, throttleSet: 1, stage: true });
    for (let i = 0; i < 300; i++) world.step(PHYSICS_DT, NEUTRAL_INPUT);
    world.step(PHYSICS_DT, { ...NEUTRAL_INPUT, stage: true });
    world.step(PHYSICS_DT, NEUTRAL_INPUT);
    return world;
  }

  it('[ and ] cycle through the vessels within 2 km, in launch order', () => {
    const world = staged();
    expect(world.state.vessels.map((v) => v.id)).toEqual(['v1', 'v2']);
    expect(nearbyVessels(world.state).map((v) => v.id)).toEqual(['v2']);
    expect(cycleTarget(world.state, 1)?.id).toBe('v2');
    expect(cycleTarget(world.state, -1)?.id).toBe('v2');
    expect(world.switchVessel('v2')).toBe(true);
    expect(cycleTarget(world.state, 1)?.id).toBe('v1');
    // Out of range: nothing to switch to.
    expect(cycleTarget(world.state, 1, 0.001)).toBeNull();
  });

  it('only a vessel in the air or on a decaying orbit is doomed when left', () => {
    const world = staged();
    expect(assessDeparture(world)).toMatchObject({ kind: 'doomed' });
    const orbit = createWorld(HALDEN_SYSTEM, PART_CATALOGUE, twoOrbiters());
    expect(assessDeparture(orbit)).toMatchObject({ kind: 'safe', how: 'orbit' });
    orbit.state.vessels[0].orbit = { ...orbit.state.vessels[0].orbit!, e: 0.1 }; // periapsis in the atmosphere
    expect(assessDeparture(orbit)).toMatchObject({ kind: 'doomed', reason: expect.stringMatching(/periapsis/) });
    orbit.state.activeVesselId = null;
    expect(assessDeparture(orbit)).toEqual({ kind: 'none' });
    expect(padOccupants(world.state, HALDEN_SYSTEM)).toEqual([]);
  });
});
