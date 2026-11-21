import { describe, expect, it } from 'vitest';
import { HALDEN_SYSTEM } from '../../data/system';
import { hazeFor, pressureGlow, skyBrightness } from './sky';

const { brindle, veil, ochre, pip, bombast } = HALDEN_SYSTEM.bodies;

describe('sky per world', () => {
  it('leaves Brindle exactly as it was', () => {
    expect(pressureGlow(1)).toBe(1);
    expect(hazeFor(brindle.atmosphere)).toEqual({ colour: 0xffffff, strength: 1, dust: 0 });
    // The Milestone 1 curve: pow(density ratio, 0.35) with a soft fade near the top.
    expect(skyBrightness(brindle, 0)).toBe(1);
    expect(skyBrightness(brindle, 10_000)).toBeCloseTo(Math.pow(Math.exp(-10_000 / 5_600), 0.35), 12);
  });
  it('gives thin air a dimmer sky and thick air a heavy haze', () => {
    expect(skyBrightness(ochre, 0)).toBeLessThan(0.7);
    expect(skyBrightness(ochre, 0)).toBeGreaterThan(0.4);
    expect(hazeFor(ochre.atmosphere).dust).toBeGreaterThan(0.5);
    expect(skyBrightness(veil, 0)).toBe(1);
    expect(hazeFor(veil.atmosphere).strength).toBeGreaterThan(2);
    expect(hazeFor(bombast.atmosphere).strength).toBeGreaterThan(2);
  });
  it('keeps airless skies black', () => {
    expect(skyBrightness(pip, 0)).toBe(0);
    expect(hazeFor(pip.atmosphere).strength).toBe(0);
  });
});
