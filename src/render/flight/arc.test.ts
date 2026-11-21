import { describe, expect, it } from 'vitest';
import { arcHalfAngle, bandHalfAngle, gridRange, lodLevel, lodStep, skyProjection, skyVisibility } from './arc';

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

describe('skyProjection', () => {
  it('draws a body at its true position and size while it is inside the sky circle', () => {
    const p = skyProjection(1e6, 2e5, 1e-4, 300);
    expect(p).toEqual({ distPx: 100, radiusPx: 20, trueScale: true });
  });
  it('pulls a far body in to the sky circle, keeping its angular size', () => {
    // Brindle seen from Pip's orbit: 640 km radius at about 10,800 km.
    const p = skyProjection(10.8e6, 640e3, 0.05, 300);
    expect(p.trueScale).toBe(false);
    expect(p.distPx).toBe(300);
    expect(p.radiusPx / p.distPx).toBeCloseTo(640e3 / 10.8e6, 12);
  });
  it('is continuous where the two meet', () => {
    const ppm = 1e-4;
    const at = 300 / ppm;
    const a = skyProjection(at * (1 - 1e-9), 5e5, ppm, 300);
    const b = skyProjection(at * (1 + 1e-9), 5e5, ppm, 300);
    expect(a.distPx).toBeCloseTo(b.distPx, 5);
    expect(a.radiusPx).toBeCloseTo(b.radiusPx, 5);
  });
});

describe('skyVisibility', () => {
  // Camera 100 km above a 640 km body, on its +y axis.
  const cam = { x: 0, y: R + 100_000 };
  it('hides a body straight through the occluder', () => {
    expect(skyVisibility(cam.x, cam.y, 0, -1, 1e9, 1e6, R)).toBe(0);
  });
  it('shows a body overhead or level with the camera', () => {
    expect(skyVisibility(cam.x, cam.y, 0, 1, 1e9, 1e6, R)).toBe(1);
    expect(skyVisibility(cam.x, cam.y, 1, 0, 1e9, 1e6, R)).toBe(1);
  });
  it('shows a body that is in front of the occluder', () => {
    // Looking down at something 50 km below the camera, above the ground.
    expect(skyVisibility(cam.x, cam.y, 0, -1, 50_000, 1_000, R)).toBe(1);
  });
  it('fades smoothly across the limb', () => {
    // The horizon direction from the camera: tangent to the sphere.
    const d = Math.hypot(cam.x, cam.y);
    const dip = Math.asin(R / d); // angle between straight down and the limb
    const at = (off: number) => {
      const a = -Math.PI / 2 + dip + off; // measured from straight down, towards +x
      return skyVisibility(cam.x, cam.y, Math.cos(a), Math.sin(a), 1e10, 1e8, R);
    };
    const alpha = 1e8 / 1e10;
    expect(at(-3 * alpha)).toBe(0);
    expect(at(3 * alpha)).toBe(1);
    const mid = at(0);
    expect(mid).toBeGreaterThan(0.2);
    expect(mid).toBeLessThan(0.8);
  });
});
