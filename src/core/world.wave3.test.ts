import { describe, expect, it } from 'vitest';
import { loadFixture } from '../app/fixtures';
import { PART_CATALOGUE } from '../data/parts';
import { STARTER_ROCKET } from '../data/starterRocket';
import { HALDEN_SYSTEM } from '../data/system';
import { NEUTRAL_INPUT, PHYSICS_DT } from './types';
import { createWorld } from './world';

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
