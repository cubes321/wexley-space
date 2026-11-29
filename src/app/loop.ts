import type { ControlInput, SimEvent, World } from '../core/types';
import { MAX_PHYSICS_WARP_INDEX, PHYSICS_DT, WARP_RATES } from '../core/types';

/**
 * Turns wall-clock time into world steps.
 *
 * - Fixed timestep: the world only ever sees PHYSICS_DT (or a multiple of it under rails warp).
 * - Physics warp (1x-4x): run more PHYSICS_DT steps per tick.
 * - Rails warp (10x and up): one big step per tick. The world must only allow this when every
 *   vessel is landed or on rails.
 */

/** Drop edge-triggered fields so a held frame of input can be reused for extra steps. */
function withoutEdges(input: ControlInput): ControlInput {
  return { ...input, throttleSet: null, stage: false, sasCycle: false, sasMode: null, warpStep: 0, warpTo: undefined };
}

export class SimLoop {
  private accumulator = 0;

  /**
   * Advance the world by `realDt` wall-clock seconds. `sampleInput` is called once per tick.
   * Returns the events produced.
   */
  advance(world: World, realDt: number, sampleInput: () => ControlInput): SimEvent[] {
    const events: SimEvent[] = [];
    // Never try to catch up more than a quarter of a second (tab was hidden, debugger, etc.).
    this.accumulator += Math.min(realDt, 0.25);
    while (this.accumulator >= PHYSICS_DT) {
      this.accumulator -= PHYSICS_DT;
      this.tick(world, sampleInput(), events);
    }
    return events;
  }

  /** Run exactly one tick (one sixtieth of a wall-clock second at the current warp). */
  tick(world: World, input: ControlInput, events: SimEvent[] = []): SimEvent[] {
    const index = world.state.warpIndex;
    const rate = WARP_RATES[index];
    if (index <= MAX_PHYSICS_WARP_INDEX) {
      for (let i = 0; i < rate; i++) {
        events.push(...world.step(PHYSICS_DT, i === 0 ? input : withoutEdges(input)));
      }
    } else {
      events.push(...world.step(PHYSICS_DT * rate, input));
    }
    return events;
  }
}
