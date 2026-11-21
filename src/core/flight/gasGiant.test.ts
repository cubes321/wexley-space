import { describe, expect, it } from 'vitest';
import { PART_CATALOGUE } from '../../data/parts';
import { STARTER_ROCKET } from '../../data/starterRocket';
import { HALDEN_SYSTEM } from '../../data/system';
import { NEUTRAL_INPUT, PHYSICS_DT, type SimEvent } from '../types';
import { vesselFromBlueprint } from '../vessel/fromBlueprint';
import { createWorld, emptyWorldState } from '../world';

/** Added at the Wave 3 merge: bodies with no solid surface must still end a flight. */
describe('falling into a body with no surface', () => {
  it('destroys a vessel that sinks to the cloud tops of the gas giant', () => {
    const bombast = HALDEN_SYSTEM.bodies.bombast;
    expect(bombast.terrain).toBeNull();
    const v = vesselFromBlueprint(STARTER_ROCKET, PART_CATALOGUE, 'v1');
    v.parentBodyId = 'bombast';
    v.situation = 'flight';
    v.pos = { x: 0, y: bombast.radius + 400 };
    v.vel = { x: 0, y: -200 };
    const world = createWorld(HALDEN_SYSTEM, PART_CATALOGUE, {
      ...emptyWorldState(),
      vessels: [v],
      activeVesselId: 'v1',
      nextVesselSeq: 2,
    });
    const events: SimEvent[] = [];
    for (let i = 0; i < 60 * 30 && world.state.vessels.length > 0; i++) {
      events.push(...world.step(PHYSICS_DT, NEUTRAL_INPUT));
    }
    expect(world.state.vessels).toHaveLength(0);
    expect(events.some((e) => e.type === 'crashed' && e.bodyId === 'bombast')).toBe(true);
    expect(world.state.activeVesselId).toBeNull();
  });
});
