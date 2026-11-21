import { describe, expect, it } from 'vitest';
import { plumeShape } from './plume';

describe('plumeShape', () => {
  it('has shock diamonds at sea level and none in thin air or vacuum', () => {
    expect(plumeShape(1, 1.5, 1, 1, false).diamonds).toBeGreaterThan(2);
    expect(plumeShape(1, 1.5, 1, 0.2, false).diamonds).toBe(0);
    expect(plumeShape(1, 1.5, 1, 0, false).diamonds).toBe(0);
  });

  it('widens, lengthens and fades in vacuum', () => {
    const sea = plumeShape(1, 1.5, 1, 1, false);
    const vac = plumeShape(1, 1.5, 1, 0, false);
    expect(vac.spread).toBeGreaterThan(sea.spread * 2);
    expect(vac.length).toBeGreaterThan(sea.length);
    expect(vac.outerAlpha).toBeLessThan(sea.outerAlpha);
    expect(vac.bloomAlpha).toBeGreaterThan(0);
    expect(sea.bloomAlpha).toBe(0);
  });

  it('grows with throttle', () => {
    expect(plumeShape(1, 1.5, 1, 1, false).length).toBeGreaterThan(plumeShape(1, 1.5, 0.3, 1, false).length);
  });
});
