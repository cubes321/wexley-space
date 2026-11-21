import { describe, expect, it } from 'vitest';
import { bodyStateAt } from '../../core/orbit';
import { HALDEN_SYSTEM } from '../../data/system';
import { viewRect } from './geometry';
import {
  bodyFitRadius,
  bodyOffset,
  fitPpm,
  fromScreen,
  MapCamera,
  systemExtent,
  toScreen,
  wheelZoom,
  zoomLimits,
} from './mapCamera';
import { bodyOrbitPolyline } from './trajectory';

const sys = HALDEN_SYSTEM;

describe('projection', () => {
  const view = { ppm: 0.01, width: 800, height: 600 };
  it('puts the camera centre mid-screen and flips y', () => {
    expect(toScreen(view, 0, 0)).toEqual({ x: 400, y: 300 });
    expect(toScreen(view, 1000, 2000)).toEqual({ x: 410, y: 280 });
  });
  it('round-trips', () => {
    const p = fromScreen(view, 123, 456);
    const s = toScreen(view, p.x, p.y);
    expect(s.x).toBeCloseTo(123, 9);
    expect(s.y).toBeCloseTo(456, 9);
  });
});

describe('zoom', () => {
  it('spans from a couple of kilometres to the whole system', () => {
    const extent = systemExtent(sys);
    // Hush's apoapsis: 95 Gm * 1.22.
    expect(extent).toBeGreaterThan(115.9e9);
    expect(extent).toBeLessThan(116e9);
    const lim = zoomLimits(800, 600, extent);
    // Furthest: Hush's apoapsis fits on screen.
    expect(115.9e9 * lim.min).toBeLessThan(300);
    // Closest: 2 km to the nearer edge.
    expect(lim.max).toBeCloseTo(300 / 2000);
  });
  it('wheel zooms in log space and clamps', () => {
    expect(wheelZoom(1, -100, 1e-9, 10)).toBeGreaterThan(1);
    expect(wheelZoom(1, 100, 1e-9, 10)).toBeLessThan(1);
    expect(wheelZoom(1, 100, 1e-9, 10) * wheelZoom(1, -100, 1e-9, 10)).toBeCloseTo(1, 12);
    expect(wheelZoom(5, -1e6, 1e-9, 10)).toBe(10);
    expect(wheelZoom(5, 1e6, 1e-9, 10)).toBe(1e-9);
  });
  it('fits a body with moons to its moons, and a moon to its SOI', () => {
    // Brindle's outer moon Morrow: apoapsis 42,000 km * 1.025.
    expect(bodyFitRadius(sys, 'brindle')).toBeCloseTo(42e6 * 1.025 * 1.15);
    expect(bodyFitRadius(sys, 'pip')).toBeCloseTo(sys.bodies.pip.soiRadius * 0.6);
    expect(fitPpm(800, 600, 1000)).toBe(0.3);
  });
});

describe('frames', () => {
  it('body offsets go through the common ancestor', () => {
    const ut = 1234;
    const pip = bodyStateAt(sys, 'pip', ut).pos;
    expect(bodyOffset(sys, 'pip', 'brindle', ut)).toEqual(pip);
    const back = bodyOffset(sys, 'brindle', 'pip', ut);
    expect(back.x).toBeCloseTo(-pip.x, 6);
    expect(back.y).toBeCloseTo(-pip.y, 6);
    expect(bodyOffset(sys, 'brindle', 'brindle', ut)).toEqual({ x: 0, y: 0 });
  });
});

describe('MapCamera', () => {
  it('glides from the old focus to the new one without a jump', () => {
    const cam = new MapCamera(systemExtent(sys));
    cam.resize(800, 600);
    cam.setZoom(1e-5);
    const ut = 500;
    cam.retarget(sys, 'brindle', { x: 0, y: 0 }, ut, true);
    cam.update({ x: 0, y: 0 }, 0, 1 / 60);
    // Switch to Pip: the centre, re-expressed in Pip's frame, is still on Brindle.
    cam.retarget(sys, 'pip', { x: 0, y: 0 }, ut, false);
    const brindleOnScreen = cam.project(sys, 'brindle', { x: 0, y: 0 }, ut);
    expect(brindleOnScreen.x).toBeCloseTo(400, 6);
    expect(brindleOnScreen.y).toBeCloseTo(300, 6);
    // Then it settles on Pip.
    for (let i = 0; i < 300; i++) cam.update({ x: 0, y: 0 }, 0, 1 / 60);
    const pipOnScreen = cam.project(sys, 'pip', { x: 0, y: 0 }, ut);
    expect(pipOnScreen.x).toBeCloseTo(400, 6);
    expect(pipOnScreen.y).toBeCloseTo(300, 6);
  });

  it("at the closest zoom on Brindle, Brindle's 14 Gm orbit line passes through its centre (no jitter)", () => {
    const cam = new MapCamera(systemExtent(sys));
    cam.resize(800, 600);
    cam.setZoom(cam.maxPpm);
    const rect = viewRect(800, 600, 100);
    for (const ut of [0, 12_345.678, 9.87e6]) {
      cam.retarget(sys, 'brindle', { x: 0, y: 0 }, ut, true);
      const runs = bodyOrbitPolyline(sys, 'brindle', 'brindle', ut, cam, cam.centre, rect);
      expect(runs.length).toBeGreaterThan(0);
      // Distance from the screen centre to the polyline.
      let best = Infinity;
      for (const run of runs) {
        for (let i = 0; i + 1 < run.length; i++) {
          const a = run[i];
          const b = run[i + 1];
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const t = Math.max(0, Math.min(1, ((400 - a.x) * dx + (300 - a.y) * dy) / (dx * dx + dy * dy || 1)));
          best = Math.min(best, Math.hypot(a.x + dx * t - 400, a.y + dy * t - 300));
        }
        for (const p of run) {
          expect(Math.abs(p.x)).toBeLessThan(1000);
          expect(Math.abs(p.y)).toBeLessThan(1000);
        }
      }
      expect(best).toBeLessThan(0.5);
    }
  });
});
