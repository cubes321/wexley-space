import { describe, expect, it } from 'vitest';
import {
  airCarry,
  distanceGain,
  MAX_AUDIBLE_WARP,
  oneShotAllowed,
  ONE_SHOT_GAP,
  type SoundInputs,
  soundTargets,
  thrustLoudness,
  thudGain,
  warpTickPitch,
} from './params';
import { DEFAULT_AUDIO_SETTINGS } from './settings';

const base = (over: Partial<SoundInputs> = {}): SoundInputs => ({
  paused: false,
  warpRate: 1,
  hasVessel: true,
  liquidThrust: 0,
  solidThrust: 0,
  pressure: 1,
  dynPressure: 0,
  airSpeed: 0,
  plasma: 0,
  landed: false,
  ...over,
});
const S = DEFAULT_AUDIO_SETTINGS;

describe('soundTargets', () => {
  it('engine gain rises with throttle (thrust)', () => {
    const levels = [0, 0.25, 0.5, 1].map((t) => soundTargets(base({ liquidThrust: 200_000 * t }), S).engineAir.gain);
    expect(levels[0]).toBe(0);
    for (let k = 1; k < levels.length; k++) expect(levels[k]).toBeGreaterThan(levels[k - 1]);
  });

  it('in vacuum the air path is silent but the hull rumble remains', () => {
    const sea = soundTargets(base({ liquidThrust: 200_000, pressure: 1 }), S);
    const vac = soundTargets(base({ liquidThrust: 200_000, pressure: 0 }), S);
    expect(vac.engineAir.gain).toBe(0);
    expect(vac.engineHull.gain).toBeGreaterThan(0);
    expect(vac.engineHull.gain).toBeGreaterThanOrEqual(sea.engineHull.gain);
    expect(vac.engineAir.cutoff).toBeLessThan(sea.engineAir.cutoff);
  });

  it('no thrust, no engine', () => {
    const t = soundTargets(base(), S);
    expect(t.engineAir.gain).toBe(0);
    expect(t.engineHull.gain).toBe(0);
    expect(t.booster.gain).toBe(0);
  });

  it('solid motors crackle; liquid engines do not', () => {
    expect(soundTargets(base({ solidThrust: 240_000 }), S).booster.gain).toBeGreaterThan(0);
    expect(soundTargets(base({ liquidThrust: 240_000 }), S).booster.gain).toBe(0);
  });

  it('wind grows with dynamic pressure and is silent when landed', () => {
    const a = soundTargets(base({ dynPressure: 2_000, airSpeed: 100 }), S).wind.gain;
    const b = soundTargets(base({ dynPressure: 20_000, airSpeed: 300 }), S).wind.gain;
    expect(b).toBeGreaterThan(a);
    expect(a).toBeGreaterThan(0);
    expect(soundTargets(base({ dynPressure: 20_000, landed: true }), S).wind.gain).toBe(0);
  });

  it('re-entry follows plasma', () => {
    expect(soundTargets(base({ plasma: 0 }), S).reentry.gain).toBe(0);
    expect(soundTargets(base({ plasma: 1 }), S).reentry.gain).toBeGreaterThan(0.3);
  });

  it('hum is louder in space than in the air', () => {
    expect(soundTargets(base({ pressure: 0 }), S).hum.gain).toBeGreaterThan(soundTargets(base({ pressure: 1 }), S).hum.gain);
  });

  it('gate closes when paused or above 4x warp', () => {
    expect(soundTargets(base(), S).gate).toBe(1);
    expect(soundTargets(base({ warpRate: MAX_AUDIBLE_WARP }), S).gate).toBe(1);
    expect(soundTargets(base({ paused: true }), S).gate).toBe(0);
    expect(soundTargets(base({ warpRate: 10 }), S).gate).toBe(0);
  });

  it('gate stays closed while the page is hidden, even if frames still come (Wave 4, S13)', () => {
    expect(soundTargets(base({ hidden: true }), S).gate).toBe(0);
    expect(soundTargets(base({ hidden: false }), S).gate).toBe(1);
  });

  it('with no vessel every voice is silent but the gate stays open (the final explosion is heard)', () => {
    const t = soundTargets(base({ hasVessel: false, liquidThrust: 200_000, dynPressure: 9_000, plasma: 1 }), S);
    expect(t.gate).toBe(1);
    for (const v of [t.engineAir, t.engineHull, t.booster, t.wind, t.reentry, t.hum]) expect(v.gain).toBe(0);
  });

  it('master is the volume, zero when muted', () => {
    expect(soundTargets(base(), { ...S, volume: 0.4 }).master).toBeCloseTo(0.4);
    expect(soundTargets(base(), { ...S, volume: 0.4, muted: true }).master).toBe(0);
    expect(soundTargets(base(), { ...S, volume: 7 }).master).toBe(1);
  });

  it('all gains are finite and non-negative for odd inputs', () => {
    const t = soundTargets(base({ liquidThrust: NaN, pressure: -3, dynPressure: -5, airSpeed: -1, plasma: 4 }), S);
    for (const v of [t.engineAir, t.engineHull, t.booster, t.wind, t.reentry, t.hum]) {
      expect(Number.isFinite(v.gain)).toBe(true);
      expect(v.gain).toBeGreaterThanOrEqual(0);
      expect(Number.isFinite(v.cutoff)).toBe(true);
    }
  });
});

describe('helpers', () => {
  it('thrustLoudness is monotonic and capped', () => {
    expect(thrustLoudness(0)).toBe(0);
    expect(thrustLoudness(100_000)).toBeLessThan(thrustLoudness(200_000));
    expect(thrustLoudness(1e9)).toBeLessThanOrEqual(1.25);
  });
  it('airCarry is 0 in vacuum, 1 at sea level', () => {
    expect(airCarry(0)).toBe(0);
    expect(airCarry(1)).toBe(1);
    expect(airCarry(0.25)).toBeCloseTo(0.5);
  });
  it('distanceGain falls with distance', () => {
    expect(distanceGain(0)).toBe(1);
    expect(distanceGain(1000)).toBeLessThan(distanceGain(100));
  });
  it('thudGain is bounded', () => {
    expect(thudGain(0)).toBeCloseTo(0.15);
    expect(thudGain(100)).toBe(1);
  });
  it('warp ticks rise in pitch', () => {
    expect(warpTickPitch(6)).toBeCloseTo(2);
    expect(warpTickPitch(1)).toBeGreaterThan(warpTickPitch(0));
  });
  it('one-shots are rate-limited and gated', () => {
    expect(oneShotAllowed(1, undefined, true)).toBe(true);
    expect(oneShotAllowed(1, undefined, false)).toBe(false);
    expect(oneShotAllowed(1, 1 - ONE_SHOT_GAP / 2, true)).toBe(false);
    expect(oneShotAllowed(1, 1 - ONE_SHOT_GAP * 2, true)).toBe(true);
    expect(oneShotAllowed(1, 0.5, true, 1.2)).toBe(false);
  });
});
