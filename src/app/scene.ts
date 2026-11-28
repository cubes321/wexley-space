import type { Application, Container } from 'pixi.js';
import type { Blueprint, PartCatalogue, SimEvent, StarSystem, World } from '../core/types';
import type { InputManager } from '../input';
import type { CareerPort } from '../career/port';
import type { GameSession } from './session';

/**
 * The scene contract. Owned by Session 0 (src/app is not edited during Wave 1).
 *
 * A scene is one screen of the game: the rocket builder, the flight view, the map. Each scene
 * folder exports `createScene(): Scene` from its index.ts.
 */

/**
 * 'start' is the title screen (S5); 'hub' the programme hub and 'tracking' the tracking station
 * (S11). Career mode (S12): 'missions' (Mission Control, contracts), 'research' and 'staff'
 * (placeholders for Wave 4b), each in its own folder under `src/career/scenes/`.
 */
export type SceneName = 'start' | 'hub' | 'builder' | 'flight' | 'map' | 'tracking' | 'missions' | 'research' | 'staff';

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
  /**
   * Launch snapshots, quicksave / quickload, revert, recovery and the post-flight memo (S5).
   * Scenes use it for the Esc menu; it replaces `world.state` wholesale when loading.
   */
  readonly session: GameSession;
  /**
   * Career mode's read-only answers for scenes (prices, funds, locked parts, launch checks,
   * recovery estimates); null in sandbox. Re-read it each time: it follows the running
   * programme. (S12)
   */
  readonly career: CareerPort | null;
  /** When true the world is not stepped (debug, or a menu is open). */
  paused: boolean;
}

export interface Scene {
  /** Should the world be stepped while this scene is showing? (flight, map: yes; builder: no) */
  readonly simulates: boolean;
  /**
   * Does the player's flight input (throttle, rotate, staging, SAS) reach the world while this
   * scene is showing? Default true. Scenes that simulate without showing a vessel (the hub, the
   * tracking station) set it false: the world then gets neutral input apart from time warp, so
   * W or Space cannot throttle or stage the last active vessel unseen.
   */
  readonly flightInput?: boolean;
  /**
   * May the player change time warp here? Default true. Scenes with no warp readout (the career
   * offices) set it false: the world runs at 1x there (it is reset on entering) and the warp keys
   * are held back, so deadlines do not race by unseen.
   */
  readonly timeWarp?: boolean;
  enter(ctx: GameContext, mount: SceneMount, params: Record<string, unknown>): void;
  /**
   * Called once per animation frame, after any world steps. `realDt` is wall-clock seconds
   * since the last frame. Read ctx.world.state and update what is drawn.
   */
  frame(realDt: number): void;
  /** Unsubscribe listeners. The mount's layer and ui element are destroyed for you afterwards. */
  exit(): void;
}
