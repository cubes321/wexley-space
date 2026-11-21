import type { GameContext } from '../app/scene';
import type { SimEvent } from '../core/types';
import { WARP_RATES } from '../core/types';
import type { FlightFrame } from '../render/fx';
import { emptySample, sampleFlight } from '../render/fx/flightSample';
import { currentEngine, unlockAudio } from './engine';
import {
  distanceGain,
  emptyTargets,
  IGNITE_GAP,
  ONE_SHOT_GAP,
  type OneShot,
  type OneShotKind,
  oneShotAllowed,
  type SoundInputs,
  soundTargets,
  thudGain,
  warpTickPitch,
} from './params';
import { audioSettings } from './settings';
import { createFlightVoice } from './voice';

/**
 * Flight audio: the plug-in seam between the flight scene and S10.
 *
 * The flight scene (owned by S11) creates this, forwards sim events and calls frame() every frame.
 * Each frame the vessel is sampled (`sampleFlight`), turned into target levels by the pure
 * `soundTargets` (params.ts) and handed to the WebAudio graph (engine.ts). Events become one-shots.
 *
 * The AudioContext is created on the first user gesture after the flight scene opens (or straight
 * away if the page has already had one) and lives for the page. Everything is inert without
 * WebAudio.
 *
 * Debug (console): `__wexAudio.levels()` (current node values), `.targets()` (what the logic wants),
 * `.unlock()` (start the context; needs a real gesture in most browsers), `.play(kind)`, `.recent`.
 */
export interface FlightAudio {
  onEvent(e: SimEvent): void;
  frame(f: FlightFrame): void;
  dispose(): void;
}

interface DebugHandle {
  levels(): Record<string, number | string> | null;
  targets(): ReturnType<typeof soundTargets>;
  inputs(): SoundInputs;
  unlock(): string;
  play(kind: OneShotKind, gain?: number): void;
  recent: string[];
}

export function createFlightAudio(ctx: GameContext): FlightAudio {
  const sample = emptySample();
  const targets = emptyTargets();
  const inputs: SoundInputs = {
    paused: false,
    warpRate: 1,
    hasVessel: false,
    liquidThrust: 0,
    solidThrust: 0,
    pressure: 0,
    dynPressure: 0,
    airSpeed: 0,
    plasma: 0,
    landed: false,
  };
  const lastPlayed = new Map<OneShotKind, number>();
  const recent: string[] = [];
  /** Last known position of each vessel in the current SOI (for distance attenuation of events). */
  const lastPos = new Map<string, { x: number; y: number }>();
  let activeId: string | null = null;
  let activePos = { x: 0, y: 0 };
  /** Burning-engine count and opened chutes of the active vessel, to hear ignitions and deploys. */
  let lastBurning = -1;
  const chutesOpen = new Set<string>();
  let chutesFor = '';
  let disposed = false;
  /** The announcer (pre-rendered voice lines); see voice.ts. */
  const voice = createFlightVoice(ctx.catalogue);

  const hasActivation = (): boolean =>
    !!(navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation?.hasBeenActive;

  const onGesture = () => {
    unlockAudio();
  };
  // A background tab stops calling frame(), which would leave the last roar playing: close the
  // gate when the page is hidden. Frames that still come while hidden (throttled embeddings) keep
  // it closed (`inputs.hidden`); the first frame after the page is shown again opens it.
  const onVisibility = () => {
    if (!document.hidden) return;
    targets.gate = 0;
    currentEngine()?.apply(targets);
  };
  const hasWindow = typeof window !== 'undefined';
  if (hasWindow) {
    window.addEventListener('pointerdown', onGesture, true);
    window.addEventListener('keydown', onGesture, true);
    document.addEventListener('visibilitychange', onVisibility);
    if (hasActivation()) unlockAudio();
  }

  const now = (): number => currentEngine()?.ctx.currentTime ?? performance.now() / 1000;

  /** Gain of the last one-shot of each kind: a louder one may interrupt the rate limit. */
  const lastGain = new Map<OneShotKind, number>();
  const play = (kind: OneShotKind, gain: number, pitch = 1) => {
    const engine = currentEngine();
    const t = now();
    const louder = gain > (lastGain.get(kind) ?? 0) * 1.25;
    const gap = kind === 'ignite' ? IGNITE_GAP : ONE_SHOT_GAP;
    if (!oneShotAllowed(t, louder ? undefined : lastPlayed.get(kind), targets.gate > 0, gap)) return;
    lastGain.set(kind, gain);
    lastPlayed.set(kind, t);
    recent.push(`${t.toFixed(2)} ${kind} ${gain.toFixed(2)}`);
    if (recent.length > 20) recent.shift();
    const shot: OneShot = { kind, gain, pitch };
    engine?.play(shot);
  };

  const gainFor = (vesselId: string): number => {
    if (vesselId === activeId) return 1;
    const p = lastPos.get(vesselId);
    if (!p) return 0.5;
    return distanceGain(Math.hypot(p.x - activePos.x, p.y - activePos.y));
  };

  const handle: DebugHandle = {
    levels: () => currentEngine()?.levels() ?? null,
    targets: () => JSON.parse(JSON.stringify(targets)),
    inputs: () => ({ ...inputs }),
    unlock: () => {
      const e = unlockAudio();
      return e ? e.ctx.state : 'unavailable';
    },
    play: (kind, gain = 1) => play(kind, gain),
    recent,
  };
  if (hasWindow) (window as unknown as { __wexAudio?: DebugHandle }).__wexAudio = handle;

  return {
    onEvent(e: SimEvent) {
      if (disposed) return;
      voice.onEvent(e);
      switch (e.type) {
        case 'staged':
          if (e.vesselId === activeId) play('tick', 1);
          break;
        case 'vesselSplit':
          play('bang', gainFor(e.vesselId));
          break;
        case 'engineFlameout':
          play('flameout', gainFor(e.vesselId));
          break;
        case 'landed':
          play('thud', thudGain(e.speed) * gainFor(e.vesselId), 0.9 + Math.min(0.3, e.speed / 30));
          break;
        case 'crashed':
          play('explosion', gainFor(e.vesselId));
          break;
        case 'partDestroyed':
          play('explosion', 0.6 * gainFor(e.vesselId));
          break;
        case 'warpChanged':
          // Refused requests keep the index: still tick, so the key press is acknowledged.
          play('warpTick', 1, warpTickPitch(e.warpIndex));
          break;
        default:
          break;
      }
    },

    frame(f: FlightFrame) {
      if (disposed) return;
      const v = f.vessel;
      const body = f.body;
      inputs.paused = f.paused;
      inputs.hidden = hasWindow && document.hidden;
      inputs.warpRate = WARP_RATES[f.state.warpIndex] ?? 1;
      inputs.hasVessel = !!(v && body);
      if (v && body) {
        sampleFlight(v, body, f.state.ut, ctx.catalogue, sample);
        inputs.liquidThrust = sample.liquidThrust;
        inputs.solidThrust = sample.solidThrust;
        inputs.pressure = sample.pressure;
        inputs.dynPressure = sample.dynPressure;
        inputs.airSpeed = sample.airSpeed;
        inputs.plasma = sample.plasma;
        inputs.landed = sample.landed;

        if (v.id !== activeId) {
          activeId = v.id;
          lastBurning = -1;
        }
        activePos = v.pos;
        for (const o of f.state.vessels) {
          if (o.parentBodyId !== body.id) continue;
          const p = lastPos.get(o.id);
          if (p) {
            p.x = o.pos.x;
            p.y = o.pos.y;
          } else lastPos.set(o.id, { x: o.pos.x, y: o.pos.y });
        }

        // Ignition: more engines burning than last frame (staging or throttling up from zero).
        if (lastBurning >= 0 && sample.burning > lastBurning && !f.paused) play('ignite', 1);
        lastBurning = sample.burning;

        // Parachute deploys on the active vessel.
        const prime = chutesFor !== v.id;
        if (prime) {
          chutesFor = v.id;
          chutesOpen.clear();
        }
        for (const p of v.parts) {
          if (!p.active || !ctx.catalogue[p.defId]?.parachute) continue;
          if ((p.deploy ?? 1) < 0.3 || chutesOpen.has(p.id)) continue;
          chutesOpen.add(p.id);
          if (!prime) play('whump', 1);
        }
      }
      soundTargets(inputs, audioSettings.value, targets);
      currentEngine()?.apply(targets);
      voice.frame(f);
    },

    dispose() {
      disposed = true;
      voice.dispose();
      if (hasWindow) {
        window.removeEventListener('pointerdown', onGesture, true);
        window.removeEventListener('keydown', onGesture, true);
        document.removeEventListener('visibilitychange', onVisibility);
        const w = window as unknown as { __wexAudio?: DebugHandle };
        if (w.__wexAudio === handle) delete w.__wexAudio;
      }
      currentEngine()?.silence();
    },
  };
}
