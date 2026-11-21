import type { GameContext } from '../app/scene';
import type { SimEvent } from '../core/types';
import type { FlightFrame } from '../render/fx';

/**
 * Flight audio: the plug-in seam between the flight scene and S10.
 *
 * WAVE 3: the flight scene (owned by S11) already creates this, forwards sim events and calls
 * frame() every frame. S10 owns this folder and fills in the implementation (synthesised
 * WebAudio; no audio files). Keep `FlightAudio` and `createFlightAudio` as they are.
 */
export interface FlightAudio {
  onEvent(e: SimEvent): void;
  frame(f: FlightFrame): void;
  dispose(): void;
}

export function createFlightAudio(_ctx: GameContext): FlightAudio {
  return { onEvent() {}, frame() {}, dispose() {} };
}
