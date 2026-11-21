import { describe, expect, it } from 'vitest';
import { arcHalfAngle, bandHalfAngle, gridRange, lodLevel, lodStep } from './arc';

const R = 640_000;

describe('arcHalfAngle', () => {
  it('is zero when the circle is out of view', () => {
    expect(arcHalfAngle(R + 80_000, 1_000, R)).toBe(0);
  });
  it('is PI when the whole circle is in view', () => {
    expect(arcHalfAngle(R + 80_000, 2 * R + 80_000, R)).toBe(Math.PI);
  });
  it('matches the small-angle estimate near the surface', () => {
    // Standing on the surface with a 500 m view: arc half-length is about 500 m.
    const a = arcHalfAngle(R + 1, 500, R);
    expect(a * R).toBeGreaterThan(495);
    expect(a * R).toBeLessThan(505);
  });
  it('points at the arc end are exactly viewR from the camera', () => {
    const d = R + 80_000;
    const v = 300_000;
    const a = arcHalfAngle(d, v, R);
    const px = R * Math.cos(a);
    const py = R * Math.sin(a);
    expect(Math.hypot(px - d, py)).toBeCloseTo(v, 3);
  });
});

describe('bandHalfAngle', () => {
  it('covers the widest radius in the band, including a tangent radius inside it', () => {
    const d = R + 100_000;
    const v = 500_000;
    const band = bandHalfAngle(d, v, 400_000, R);
    for (let r = 400_000; r <= R; r += 10_000) {
      expect(band).toBeGreaterThanOrEqual(arcHalfAngle(d, v, r) - 1e-12);
    }
  });
});

describe('level of detail', () => {
  it('uses coarse samples when zoomed out and caps the finest spacing', () => {
    expect(lodLevel(R, 1e-4)).toBe(0);
    const fine = lodLevel(R, 60);
    expect(lodStep(fine) * R).toBeGreaterThan(20);
    expect(lodStep(fine) * R).toBeLessThan(80);
  });
  it('keeps on-screen spacing near the target in between', () => {
    const ppm = 0.05;
    const spacingPx = lodStep(lodLevel(R, ppm)) * R * ppm;
    expect(spacingPx).toBeLessThanOrEqual(3);
    expect(spacingPx).toBeGreaterThan(1.4);
  });
});

describe('gridRange', () => {
  it('samples on a fixed grid, so moving the camera does not move samples', () => {
    const step = lodStep(3);
    const a = gridRange(1.0, 0.01, step);
    const b = gridRange(1.0 + step * 0.37, 0.01, step);
    // Same grid: indices are integers and the ranges overlap almost entirely.
    expect(Number.isInteger(a.k0) && Number.isInteger(b.k0)).toBe(true);
    expect(Math.abs(a.k0 - b.k0)).toBeLessThanOrEqual(1);
    expect(a.k0 * step).toBeLessThanOrEqual(1.0 - 0.01);
    expect(a.k1 * step).toBeGreaterThanOrEqual(1.0 + 0.01);
  });
  it('covers one full turn when everything is visible', () => {
    const step = lodStep(0);
    const r = gridRange(0.5, Math.PI, step);
    expect(r.full).toBe(true);
    expect(r.k1 - r.k0 + 1).toBe(1024);
  });
});
