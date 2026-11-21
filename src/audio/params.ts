import type { AudioSettings } from './settings';

/**
 * What the flight should sound like, as numbers. Pure: no WebAudio. `engine.ts` turns these into
 * node parameters; this file decides them and is unit-tested.
 */

/** Warp rates above this are silent (nothing should roar at 100x). */
export const MAX_AUDIBLE_WARP = 4;
/** Thrust (N) that counts as "one full-size engine" for loudness. */
export const REFERENCE_THRUST = 200_000;

export interface SoundInputs {
  /** The world is not stepping (Esc menu, debug pause). */
  paused: boolean;
  /** The page is hidden (background tab). Absent = visible. (Wave 4, S13) */
  hidden?: boolean;
  /** Current time-warp multiplier. */
  warpRate: number;
  /** There is an active vessel to listen to. */
  hasVessel: boolean;
  /** Thrust (N) of burning liquid engines and solid motors. */
  liquidThrust: number;
  solidThrust: number;
  /** Ambient pressure (atm), dynamic pressure (Pa), air-relative speed (m/s). */
  pressure: number;
  dynPressure: number;
  airSpeed: number;
  /** Re-entry plasma 0..1. */
  plasma: number;
  landed: boolean;
}

export interface Voice {
  gain: number;
  /** Filter cutoff (Hz). */
  cutoff: number;
}

export interface SoundTargets {
  /** Volume, 0 when muted. */
  master: number;
  /**
   * 1 when anything may sound, else 0 (paused, above 4x warp). Applied as a hard gate. Losing the
   * vessel does not close it, so the explosion that ended the flight is heard.
   */
  gate: number;
  /** Engine roar carried by the air: bright and loud in thick air, gone in vacuum. */
  engineAir: Voice;
  /** Engine felt through the hull: a low rumble that never goes away while burning. */
  engineHull: Voice;
  /** Solid-motor crackle. */
  booster: Voice;
  /** Wind and aerodynamic roar from dynamic pressure. */
  wind: Voice;
  /** Re-entry rush. */
  reentry: Voice;
  /** Quiet cabin hum, mostly in space. */
  hum: Voice;
}

export function emptyTargets(): SoundTargets {
  const v = (): Voice => ({ gain: 0, cutoff: 1000 });
  return { master: 0, gate: 0, engineAir: v(), engineHull: v(), booster: v(), wind: v(), reentry: v(), hum: v() };
}

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);

/** Loudness 0..~1.2 from thrust: rises with the cube root-ish so one small engine is still audible. */
export function thrustLoudness(thrust: number): number {
  if (!(thrust > 0)) return 0;
  return Math.min(1.25, Math.pow(thrust / REFERENCE_THRUST, 0.6));
}

/** How well the air carries sound (0 in vacuum, 1 at 1 atm). */
export function airCarry(pressureAtm: number): number {
  return Math.sqrt(clamp01(pressureAtm));
}

export function soundTargets(i: SoundInputs, s: AudioSettings, out: SoundTargets = emptyTargets()): SoundTargets {
  out.master = s.muted ? 0 : clamp01(s.volume);
  const open = !i.paused && !i.hidden && i.warpRate <= MAX_AUDIBLE_WARP;
  out.gate = open ? 1 : 0;
  if (!i.hasVessel) {
    for (const v of [out.engineAir, out.engineHull, out.booster, out.wind, out.reentry, out.hum]) v.gain = 0;
    return out;
  }

  const carry = airCarry(i.pressure);
  const liquid = thrustLoudness(i.liquidThrust);
  const solid = thrustLoudness(i.solidThrust);
  const total = thrustLoudness(i.liquidThrust + i.solidThrust);

  out.engineAir.gain = 0.5 * total * carry;
  out.engineAir.cutoff = 250 + 1600 * carry * Math.min(1, total);
  // In vacuum the hull path is all there is, so it is a little stronger there.
  out.engineHull.gain = total > 0 ? 0.22 * Math.min(1, total) * (1 + 0.6 * (1 - carry)) : 0;
  out.engineHull.cutoff = 70 + 60 * Math.min(1, liquid + solid);
  out.booster.gain = 0.35 * solid * (0.3 + 0.7 * carry);
  out.booster.cutoff = 1200 + 2400 * carry;

  const q = Math.max(0, i.dynPressure);
  const w = q / (q + 12_000);
  out.wind.gain = i.landed ? 0 : 0.45 * w;
  out.wind.cutoff = Math.min(4000, 250 + 1.6 * Math.max(0, i.airSpeed));

  const p = clamp01(i.plasma);
  out.reentry.gain = 0.55 * p;
  out.reentry.cutoff = 900 + 2600 * p;

  out.hum.gain = 0.03 + 0.04 * (1 - carry);
  out.hum.cutoff = 380;
  return out;
}

// --- One-shot sounds ---------------------------------------------------------------------------

export type OneShotKind = 'bang' | 'ignite' | 'flameout' | 'whump' | 'thud' | 'explosion' | 'tick' | 'warpTick';

export interface OneShot {
  kind: OneShotKind;
  /** 0..1 */
  gain: number;
  /** Kind-specific pitch factor (1 = normal). */
  pitch: number;
}

/** Event loudness falls off with distance (m) from the active vessel. */
export function distanceGain(distance: number): number {
  return 1 / (1 + Math.max(0, distance) / 250);
}

/** Touchdown thud loudness from impact speed (m/s). */
export function thudGain(speed: number): number {
  return Math.min(1, Math.max(0.15, speed / 8));
}

/** UI tick pitch for a warp index: higher warp, higher tick. */
export function warpTickPitch(warpIndex: number): number {
  return Math.pow(2, Math.max(0, warpIndex) / 6);
}

/** Minimum seconds between two one-shots of the same kind (several parts dying at once = one bang). */
export const ONE_SHOT_GAP = 0.06;

/** Ignitions are rarer: an autopilot pulsing the throttle should not sound like a machine gun. */
export const IGNITE_GAP = 1.2;

/** Should a one-shot of `kind` play now, given when that kind last played? */
export function oneShotAllowed(now: number, last: number | undefined, open: boolean, gap = ONE_SHOT_GAP): boolean {
  if (!open) return false;
  return last === undefined || now - last >= gap;
}
