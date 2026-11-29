import { Application, Container } from 'pixi.js';
import { render, h } from 'preact';
import { signal } from '@preact/signals';
import type { Blueprint, ControlInput, SimEvent } from '../core/types';
import { NEUTRAL_INPUT } from '../core/types';
import { createWorld } from '../core/world';
import { seatsNeeded } from '../career';
import { PART_CATALOGUE } from '../data/parts';
import { HALDEN_SYSTEM } from '../data/system';
import { InputManager } from '../input';
import { FIXTURE_NAMES, loadFixture, type FixtureName } from './fixtures';
import { SimLoop } from './loop';
import { Autopilot } from './autopilot';
import { GameSession } from './session';
import { AppOverlay } from './overlay';
import type { PadPromptState } from './ui';
import type { GameContext, Scene, SceneMount, SceneName } from './scene';
import { SCENES } from './scenes';
import { createGuideVoice } from '../audio/guide';
import { TRAINING_VOICE_KEYS, trainingControls } from './training/steps';
import { controlFacts } from './training/facts';
import { trainingVoiceOn } from './training/TrainingCard';

/**
 * Entry point: creates the renderer, the world, the scene manager and the game loop.
 *
 * URL parameters (for development and for sessions checking their work):
 *   ?scene=start|hub|builder|flight|map|tracking|missions|research|staff   which scene to open (default: start)
 *   &fixture=pad|orbit|transfer   replace the world with a static snapshot first (a test
 *                                 world: never saved)
 *   &paused=1                     start with the simulation paused
 *   ?scene=training               start Flight Training (the guided first flight; a test world)
 *   ?scene=training&lesson=2      ...its second lesson, coming home from orbit
 * Without a fixture, hub / tracking / builder resume the programme on file (or start one);
 * flight / map load the pad fixture.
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
  const session = new GameSession(world);
  const input = new InputManager(window);
  const loop = new SimLoop();
  const eventListeners = new Set<(e: SimEvent) => void>();

  let currentName: SceneName | null = null;
  const sceneSignal = signal<SceneName | null>(null);
  const padPrompt = signal<PadPromptState | null>(null);
  /** Career mode: the crewed rocket waiting for the crew picker. */
  const crewPrompt = signal<Blueprint | null>(null);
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
    sceneSignal.value = name;
    currentScene = factory();
    currentScene.enter(ctx, currentMount, params);
    if (currentScene.timeWarp === false) session.resetWarp();
    session.setScene(name);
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
        // Something still on the pad: ask whether to recover or scrap it first.
        const occupants = session.padOccupants();
        if (occupants.length > 0) {
          padPrompt.value = { blueprint, occupants };
          return;
        }
        chooseCrew(blueprint);
      },
    },
    session,
    get career() {
      return session.careerPort;
    },
    onSimEvent(cb) {
      eventListeners.add(cb);
      return () => eventListeners.delete(cb);
    },
    paused: false,
  };

  /** Career mode, a crewed rocket the programme may launch: ask who flies first (S15). */
  const chooseCrew = (blueprint: Blueprint): void => {
    if (session.career && seatsNeeded(blueprint.parts, PART_CATALOGUE) > 0 && session.checkLaunch(blueprint).ok) crewPrompt.value = blueprint;
    else launchNow(blueprint);
  };

  const launchNow = (blueprint: Blueprint): void => {
    padPrompt.value = null;
    crewPrompt.value = null;
    const r = session.launchRocket(blueprint);
    if (r.ok) goTo('flight');
    else session.notify(r.message);
  };

  const dispatch = (events: SimEvent[]): void => {
    if (events.length > 0) session.onEvents(events);
    for (const e of events) for (const cb of eventListeners) cb(e);
  };

  // --- URL parameters ------------------------------------------------------------------------
  const query = new URLSearchParams(window.location.search);
  const sceneParam = (query.get('scene') ?? 'start') as SceneName | 'training';
  const fixtureParam = query.get('fixture') as FixtureName | null;
  ctx.paused = query.get('paused') === '1';
  const applyFixture = (name: FixtureName): void => {
    world.state = loadFixture(name, HALDEN_SYSTEM, PART_CATALOGUE);
    session.adoptCurrentState();
  };
  if (fixtureParam) applyFixture(fixtureParam);
  else if (sceneParam === 'flight' || sceneParam === 'map') applyFixture('pad');
  let startScene: SceneName = sceneParam !== 'training' && SCENES[sceneParam] ? sceneParam : 'start';
  if (sceneParam === 'training') {
    session.startTraining(Number(query.get('lesson') ?? 1) || 1);
    startScene = 'flight';
  }
  const PROGRAMME_SCENES: SceneName[] = ['hub', 'tracking', 'builder', 'missions', 'research', 'staff'];
  if (!fixtureParam && sceneParam !== 'training' && PROGRAMME_SCENES.includes(sceneParam)) {
    // Resume the programme on file; start one only if there is none. An unreadable save is
    // never overwritten: the start screen reports it instead.
    if (session.continueInfo() === null) session.newProgramme('');
    else if (!session.continueProgramme().ok) startScene = 'start';
  }

  // Autosave when the page is hidden or closed (never for a test world: the session skips those).
  const saveOnHide = () => {
    if (document.visibilityState === 'hidden') session.autosave('Page hidden');
  };
  document.addEventListener('visibilitychange', saveOnHide);
  window.addEventListener('pagehide', () => session.autosave('Page closed'));

  // --- App-level overlay (memo, pad prompt, career toasts), above every scene's UI ---------------
  const overlay = document.createElement('div');
  overlay.style.cssText = 'position:absolute;inset:0;pointer-events:none;z-index:10;';
  uiEl.appendChild(overlay);
  render(
    h(AppOverlay, {
      session,
      scene: sceneSignal,
      padPrompt,
      onPadChoice: (choice: 'recover' | 'scrap' | 'cancel') => {
        const prompt = padPrompt.value;
        padPrompt.value = null;
        if (!prompt || choice === 'cancel') return;
        session.clearPad(choice);
        chooseCrew(prompt.blueprint);
      },
      crewPrompt,
      onCrewChoice: (launch: boolean) => {
        const bp = crewPrompt.value;
        crewPrompt.value = null;
        if (bp && launch) launchNow(bp);
      },
      onTrainingRestart: () => {
        session.restartTraining();
        goTo('flight', { message: session.trainingRestartMessage });
      },
      onTrainingNext: (lesson: number) => {
        session.startTraining(lesson);
        goTo('flight', { message: `Flight Training, lesson ${lesson}: ${session.trainingLesson?.title ?? ''}.` });
      },
      onTrainingLeave: () => {
        session.endTraining();
        goTo('start');
      },
    }),
    overlay,
  );

  // --- Autopilot (debug: fly the active rocket with the scripted-flight autopilot) ------------
  let autopilot: { pilot: Autopilot; mode: 'ascend' | 'descend' } | null = null;
  const sampleInput = (): ControlInput => {
    // Hub and tracking station: only time warp reaches the world.
    if (currentScene?.flightInput === false) return currentScene.timeWarp === false ? NEUTRAL_INPUT : input.sampleWarpOnly();
    const kb = input.sample();
    // Flight Training's hand on the controls: warp down for the burn, the lean limiter, the parachute lock.
    const tv = session.trainingView.value;
    const facts = tv && controlFacts(world.state, HALDEN_SYSTEM, PART_CATALOGUE);
    if (tv && facts) return trainingControls(tv.step, facts, kb);
    if (!autopilot) return kb;
    const ap = autopilot.mode === 'ascend' ? autopilot.pilot.ascend(world) : autopilot.pilot.descend(world);
    if (autopilot.pilot.phase === 'orbit' && autopilot.mode === 'ascend') autopilot = null;
    else if (autopilot.pilot.phase === 'landed' || autopilot.pilot.phase === 'lost') autopilot = null;
    // Warp and SAS keys stay with the player.
    return { ...ap, warpStep: kb.warpStep, warpTo: kb.warpTo };
  };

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
    session,
    /** The running programme's name and statistics (null for a test world). */
    get programme() {
      return session.programme;
    },
    /** The career state (null in sandbox). Debug only: edit it and the next frame shows it. */
    get career() {
      return session.career;
    },
    /**
     * Let the scripted-flight autopilot fly the active vessel: 'ascend' (pad to orbit) or
     * 'descend' (from orbit: deorbit, re-enter, parachute). null hands control back.
     */
    autopilot(mode: 'ascend' | 'descend' | null = 'ascend') {
      if (mode === null) autopilot = null;
      else {
        const pilot = autopilot?.pilot ?? new Autopilot(HALDEN_SYSTEM, PART_CATALOGUE);
        if (mode === 'descend' && pilot.phase !== 'orbit') pilot.phase = 'orbit';
        autopilot = { pilot, mode };
      }
      return autopilot?.pilot.phase ?? null;
    },
    /** The autopilot's phase while it is flying, else null (it lets go at 'orbit' / 'landed'). */
    get autopilotPhase() {
      return autopilot?.pilot.phase ?? null;
    },
    /** Run n ticks immediately with neutral input (works while paused). */
    step(n = 1) {
      const neutral = currentScene?.flightInput === false;
      for (let i = 0; i < n; i++) dispatch(loop.tick(world, neutral ? input.sampleWarpOnly() : NEUTRAL_INPUT));
      session.observe();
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

  // --- Flight Training's instructor (voice lines; the card is in the overlay) -------------------
  const guide = createGuideVoice(TRAINING_VOICE_KEYS);

  // --- Main loop ---------------------------------------------------------------------------------
  goTo(startScene);

  app.ticker.add((ticker) => {
    const realDt = ticker.deltaMS / 1000;
    if (currentScene?.simulates && !ctx.paused) {
      dispatch(loop.advance(world, realDt, sampleInput));
      session.observe();
    } else {
      input.drain();
    }
    currentScene?.frame(realDt);
    guide.frame(trainingVoiceOn.value ? (session.trainingView.value?.cue ?? null) : null, ctx.paused);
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
