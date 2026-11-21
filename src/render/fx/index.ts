import { Container } from 'pixi.js';
import type { GameContext } from '../../app/scene';
import type { BodyDef, SimEvent, VesselState, WorldState } from '../../core/types';
import type { Camera } from '../camera';

/**
 * Flight visual effects: the plug-in seam between the flight scene and S10.
 *
 * WAVE 3: the flight scene (`src/scenes/flight`, owned by S11) already creates this, adds both
 * containers, forwards sim events, calls frame() every frame and applies `shake` to the whole
 * scene layer. S10 owns this folder and fills in the implementation. Keep `FlightFrame`,
 * `FlightFx` and `createFlightFx` as they are so the scene does not need to change.
 */

/** Everything an effect or sound needs to know about this frame. Read-only. */
export interface FlightFrame {
  camera: Camera;
  state: WorldState;
  /** The active vessel and its parent body, or null when there is none. */
  vessel: VesselState | null;
  body: BodyDef | null;
  /** Wall-clock seconds since the last frame. */
  realDt: number;
  /** The world is not stepping (Esc menu, debug pause). */
  paused: boolean;
  width: number;
  height: number;
}

export interface FlightFx {
  /** Drawn between the planet and the vessels (smoke, dust). */
  readonly behind: Container;
  /** Drawn over the vessels (glow, sparks, flashes). */
  readonly front: Container;
  /** Screen-space camera shake in pixels; the scene offsets its whole layer by this. */
  readonly shake: { x: number; y: number };
  onEvent(e: SimEvent): void;
  frame(f: FlightFrame): void;
  dispose(): void;
}

export function createFlightFx(_ctx: GameContext): FlightFx {
  const behind = new Container();
  const front = new Container();
  const shake = { x: 0, y: 0 };
  return {
    behind,
    front,
    shake,
    onEvent() {},
    frame() {},
    dispose() {
      behind.destroy({ children: true });
      front.destroy({ children: true });
    },
  };
}
