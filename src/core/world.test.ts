import { describe, expect, it } from 'vitest';
import { PART_CATALOGUE } from '../data/parts';
import { STARTER_ROCKET } from '../data/starterRocket';
import { HALDEN_SYSTEM } from '../data/system';
import { heightAboveTerrain } from './bodies/surface';
import { noseDir, normalize, rotate, sub } from './math/vec2';
import { NEUTRAL_INPUT, PHYSICS_DT } from './types';
import { vesselBounds, vesselMassProps } from './vessel/massProps';
import { createWorld } from './world';

describe('spawnOnPad', () => {
  it('stands the rocket upright on the pad, nose away from the planet, co-rotating', () => {
    const world = createWorld(HALDEN_SYSTEM, PART_CATALOGUE);
    const id = world.spawnOnPad(STARTER_ROCKET);
    const v = world.state.vessels[0];
    expect(v.id).toBe(id);
    expect(world.state.activeVesselId).toBe(id);
    expect(v.situation).toBe('landed');
    expect(v.parentBodyId).toBe('brindle');

    // Nose points radially outward.
    const up = normalize(v.pos);
    const nose = noseDir(v.angle);
    expect(nose.x).toBeCloseTo(up.x, 9);
    expect(nose.y).toBeCloseTo(up.y, 9);

    // The lowest point of the vessel is on the ground.
    const { com } = vesselMassProps(v.parts, PART_CATALOGUE);
    const { minY } = vesselBounds(v.parts, PART_CATALOGUE);
    const lowestLocal = sub({ x: com.x, y: minY }, com);
    const lowestWorld = {
      x: v.pos.x + rotate(lowestLocal, v.angle).x,
      y: v.pos.y + rotate(lowestLocal, v.angle).y,
    };
    expect(heightAboveTerrain(HALDEN_SYSTEM.bodies.brindle, lowestWorld, 0)).toBeCloseTo(0, 3);

    // Tanks are full.
    expect(v.parts.find((p) => p.id === 'tank-u')!.resources.liquid).toBe(2000);
  });

  it('keeps a landed vessel on the ground as the planet turns', () => {
    const world = createWorld(HALDEN_SYSTEM, PART_CATALOGUE);
    world.spawnOnPad(STARTER_ROCKET);
    const before = { ...world.state.vessels[0].pos };
    for (let i = 0; i < 600; i++) world.step(PHYSICS_DT, NEUTRAL_INPUT);
    const v = world.state.vessels[0];
    expect(world.state.ut).toBeCloseTo(10, 9);
    expect(Math.hypot(v.pos.x, v.pos.y)).toBeCloseTo(Math.hypot(before.x, before.y), 6);
    // Moved about 186 m/s * 10 s with the surface.
    expect(Math.hypot(v.pos.x - before.x, v.pos.y - before.y)).toBeGreaterThan(1500);
  });
});
