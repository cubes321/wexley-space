import { Application, Container } from 'pixi.js';
import type { Blueprint, SimEvent } from '../core/types';
import { NEUTRAL_INPUT } from '../core/types';
import { createWorld } from '../core/world';
import { PART_CATALOGUE } from '../data/parts';
import { HALDEN_SYSTEM } from '../data/system';
import { InputManager } from '../input';
import { FIXTURE_NAMES, loadFixture, type FixtureName } from './fixtures';
import { SimLoop } from './loop';
import type { GameContext, Scene, SceneMount, SceneName } from './scene';
import { SCENES } from './scenes';

/**
 * Entry point: creates the renderer, the world, the scene manager and the game loop.
 *
 * URL parameters (for development and for sessions checking their work):
 *   ?scene=builder|flight|map     which scene to open (default: builder)
 *   &fixture=pad|orbit|transfer   replace the world with a static snapshot first
 *   &paused=1                     start with the simulation paused
 * Debug handle: window.__wex (see installDebug below).
 */

async function boot(): Promise<void> {
  const stageEl = document.getElementById('stage')!;
  const uiEl = document.getElementById('ui')!;

  const app = new Application();
  await app.init({
    resizeTo: window,
    background: 0x05070d,
    antialias: true,
    autoDensity: true,
    resolution: Math.min(window.devicePixelRatio || 1, 2),
  });
  stageEl.appendChild(app.canvas);

  const world = createWorld(HALDEN_SYSTEM, PART_CATALOGUE);
  const input = new InputManager(window);
  const loop = new SimLoop();
  const eventListeners = new Set<(e: SimEvent) => void>();

  let currentName: SceneName | null = null;
  let currentScene: Scene | null = null;
  let currentMount: SceneMount | null = null;

  const goTo = (name: SceneName, params: Record<string, unknown> = {}): void => {
    const factory = SCENES[name];
    if (!factory) throw new Error(`Unknown scene "${name}"`);
    if (currentScene && currentMount) {
      currentScene.exit();
      currentMount.layer.destroy({ children: true });
      currentMount.ui.remove();
    }
    const layer = new Container();
    app.stage.addChild(layer);
    const ui = document.createElement('div');
    ui.dataset.scene = name;
    ui.style.cssText = 'position:absolute;inset:0;pointer-events:none;';
    uiEl.appendChild(ui);
    currentMount = { layer, ui };
    currentName = name;
    currentScene = factory();
    currentScene.enter(ctx, currentMount, params);
  };

  const ctx: GameContext = {
    app,
    world,
    system: HALDEN_SYSTEM,
    catalogue: PART_CATALOGUE,
    input,
    scenes: {
      get current() {
        return currentName;
      },
      goTo,
      launch(blueprint: Blueprint) {
        world.spawnOnPad(blueprint);
        goTo('flight');
      },
    },
    onSimEvent(cb) {
      eventListeners.add(cb);
      return () => eventListeners.delete(cb);
    },
    paused: false,
  };

  const dispatch = (events: SimEvent[]): void => {
    for (const e of events) for (const cb of eventListeners) cb(e);
  };

  // --- URL parameters ------------------------------------------------------------------------
  const query = new URLSearchParams(window.location.search);
  const sceneParam = (query.get('scene') ?? 'builder') as SceneName;
  const fixtureParam = query.get('fixture') as FixtureName | null;
  ctx.paused = query.get('paused') === '1';
  const applyFixture = (name: FixtureName): void => {
    world.state = loadFixture(name, HALDEN_SYSTEM, PART_CATALOGUE);
  };
  if (fixtureParam) applyFixture(fixtureParam);
  else if (sceneParam !== 'builder') applyFixture('pad');

  // --- Debug handle ----------------------------------------------------------------------------
  const debug = {
    ctx,
    get world() {
      return world;
    },
    get state() {
      return world.state;
    },
    get vessel() {
      return world.state.vessels.find((v) => v.id === world.state.activeVesselId) ?? null;
    },
    get scene() {
      return currentName;
    },
    fixtures: FIXTURE_NAMES,
    /** Run n ticks immediately with neutral input (works while paused). */
    step(n = 1) {
      for (let i = 0; i < n; i++) dispatch(loop.tick(world, NEUTRAL_INPUT));
      return world.state.ut;
    },
    loadFixture(name: FixtureName) {
      applyFixture(name);
      if (currentName) goTo(currentName);
    },
    goTo,
    pause(on = true) {
      ctx.paused = on;
    },
  };
  (window as unknown as { __wex: typeof debug }).__wex = debug;

  // --- Main loop ---------------------------------------------------------------------------------
  goTo(SCENES[sceneParam] ? sceneParam : 'builder');

  app.ticker.add((ticker) => {
    const realDt = ticker.deltaMS / 1000;
    if (currentScene?.simulates && !ctx.paused) {
      dispatch(loop.advance(world, realDt, () => input.sample()));
    } else {
      input.drain();
    }
    currentScene?.frame(realDt);
  });
}

boot().catch((err) => {
  console.error(err);
  const pre = document.createElement('pre');
  pre.style.cssText =
    'position:fixed;inset:0;margin:0;padding:24px;background:#300;color:#fff;white-space:pre-wrap';
  pre.textContent = String(err?.stack ?? err);
  document.body.appendChild(pre);
});
