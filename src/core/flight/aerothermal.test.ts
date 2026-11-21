import { describe, expect, it } from 'vitest';
import { surfaceVelocityAt } from '../bodies/surface';
import { HALDEN_SYSTEM } from '../../data/system';
import { AMBIENT_SKIN_TEMP, aeroLoads } from './aerothermal';

const brindle = HALDEN_SYSTEM.bodies.brindle;
const at = (altitude: number) => ({ x: 0, y: brindle.radius + altitude });
/** A velocity that is `speed` relative to the co-rotating air, heading down. */
const falling = (altitude: number, speed: number) => {
  const air = surfaceVelocityAt(brindle, at(altitude));
  return { x: air.x, y: air.y - speed };
};

describe('aeroLoads', () => {
  it('is zero on the pad: the rocket moves with the air', () => {
    const pos = at(0);
    const l = aeroLoads(brindle, pos, surfaceVelocityAt(brindle, pos));
    expect(l.airSpeed).toBeCloseTo(0, 9);
    expect(l.dynamicPressure).toBeCloseTo(0, 9);
    expect(l.skinTemp).toBeCloseTo(AMBIENT_SKIN_TEMP, 6);
  });

  it('gives Q = half rho v squared', () => {
    const l = aeroLoads(brindle, at(0), falling(0, 100));
    expect(l.dynamicPressure).toBeCloseTo(0.5 * 1.225 * 100 * 100, 6);
  });

  it('is zero above the atmosphere however fast you go', () => {
    const l = aeroLoads(brindle, at(80_000), { x: -2362, y: 0 });
    expect(l.dynamicPressure).toBe(0);
    expect(l.heatFlux).toBe(0);
    expect(l.skinTemp).toBe(AMBIENT_SKIN_TEMP);
  });

  it('heats strongly on re-entry and more with speed', () => {
    const slow = aeroLoads(brindle, at(40_000), falling(40_000, 1000));
    const fast = aeroLoads(brindle, at(40_000), falling(40_000, 2300));
    expect(fast.skinTemp).toBeGreaterThan(slow.skinTemp);
    // Orbital-speed entry at 40 km: around 1100-1200 K with these constants.
    expect(fast.skinTemp).toBeGreaterThan(900);
    expect(fast.skinTemp).toBeLessThan(1500);
    // Heat flux scales with speed cubed.
    expect(fast.heatFlux / slow.heatFlux).toBeCloseTo(Math.pow(2.3, 3), 6);
  });
});
