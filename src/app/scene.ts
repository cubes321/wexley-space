import type { Application, Container } from 'pixi.js';
import type { Blueprint, PartCatalogue, SimEvent, StarSystem, World } from '../core/types';
import type { InputManager } from '../input';

/**
 * The scene contract. Owned by Session 0 (src/app is not edited during Wave 1).
 *
 * A scene is one screen of the game: the rocket builder, the flight view, the map. Each scene
 * folder exports `createScene(): Scene` from its index.ts.
 */

export type SceneName = 'builder' | 'flight' | 'map';

/** What a scene is given to draw into. Both are created on enter and destroyed on exit for you. */
export interface SceneMount {
  /** Pixi container for this scene. Add your display objects here. */
  layer: Container;
  /** DOM element for this scene's UI overlay (covers the screen; clicks pass through gaps). */
  ui: HTMLDivElement;
}

export interface SceneController {
  readonly current: SceneName | null;
  /** Switch scene. `params` is handed to the new scene's enter(). */
  goTo(name: SceneName, params?: Record<string, unknown>): void;
  /** Put a new rocket on the pad and switch to the flight scene. The builder's Launch button. */
  launch(blueprint: Blueprint): void;
}

export interface GameContext {
  readonly app: Application;
  readonly world: World;
  readonly system: StarSystem;
  readonly catalogue: PartCatalogue;
  readonly input: InputManager;
  readonly scenes: SceneController;
  /** Subscribe to simulation events as they happen. Returns an unsubscribe function. */
  onSimEvent(cb: (event: SimEvent) => void): () => void;
  /** Debug: when true the world is not stepped. */
  paused: boolean;
}

export interface Scene {
  /** Should the world be stepped while this scene is showing? (flight, map: yes; builder: no) */
  readonly simulates: boolean;
  enter(ctx: GameContext, mount: SceneMount, params: Record<string, unknown>): void;
  /**
   * Called once per animation frame, after any world steps. `realDt` is wall-clock seconds
   * since the last frame. Read ctx.world.state and update what is drawn.
   */
  frame(realDt: number): void;
  /** Unsubscribe listeners. The mount's layer and ui element are destroyed for you afterwards. */
  exit(): void;
}
