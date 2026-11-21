import { describe, expect, it } from 'vitest';
import { loadFixture } from '../../app/fixtures';
import { PART_CATALOGUE } from '../../data/parts';
import { HALDEN_SYSTEM } from '../../data/system';
import { NEUTRAL_INPUT, PHYSICS_DT, type SimEvent } from '../types';
import { createWorld } from '../world';

/** Player report: "the engine still fires after reaching zero fuel". */
describe('an engine that runs dry', () => {
  it('stops showing as burning at flameout, and stays off once the vessel coasts on rails', () => {
    const world = createWorld(HALDEN_SYSTEM, PART_CATALOGUE, loadFixture('orbit', HALDEN_SYSTEM, PART_CATALOGUE));
    const vessel = () => world.state.vessels.find((v) => v.id === world.state.activeVesselId)!;
    const engine = () => vessel().parts.find((p) => p.id === 'engine-u')!;
    const events: SimEvent[] = [];
    events.push(...world.step(PHYSICS_DT, { ...NEUTRAL_INPUT, throttleSet: 1, sasMode: 'prograde' }));
    let sawBurning = false;
    for (let i = 0; i < 60 * 60 && !events.some((e) => e.type === 'engineFlameout'); i++) {
      events.push(...world.step(PHYSICS_DT, NEUTRAL_INPUT));
      if (!events.some((e) => e.type === 'engineFlameout')) sawBurning = sawBurning || engine().burning === true;
    }
    expect(sawBurning).toBe(true);
    expect(events.some((e) => e.type === 'engineFlameout')).toBe(true);
    expect(vessel().parts.find((p) => p.id === 'tank-u')!.resources.liquid).toBe(0);
    // Throttle is still wide open, but there is nothing to burn.
    expect(vessel().throttle).toBe(1);
    expect(engine().burning).toBe(false);
    for (let i = 0; i < 600; i++) {
      world.step(PHYSICS_DT, NEUTRAL_INPUT);
      expect(engine().burning).toBe(false);
    }
  });
});
