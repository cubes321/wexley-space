import { describe, expect, it } from 'vitest';
import {
  circlePolygon,
  circleRuns,
  clipPolygon,
  clipPolyline,
  clipSegment,
  type Rect,
  sampleCurve,
  viewRect,
} from './geometry';

const R: Rect = { minX: 0, minY: 0, maxX: 100, maxY: 100 };

describe('clipSegment', () => {
  it('keeps a segment that is inside', () => {
    expect(clipSegment({ x: 10, y: 10 }, { x: 90, y: 50 }, R)).toEqual([
      { x: 10, y: 10 },
      { x: 90, y: 50 },
    ]);
  });
  it('drops a segment that misses', () => {
    expect(clipSegment({ x: -10, y: -10 }, { x: -5, y: 200 }, R)).toBeNull();
    expect(clipSegment({ x: 150, y: 50 }, { x: 300, y: 50 }, R)).toBeNull();
  });
  it('cuts a crossing segment at the edges', () => {
    const s = clipSegment({ x: -100, y: 50 }, { x: 200, y: 50 }, R)!;
    expect(s[0].x).toBeCloseTo(0);
    expect(s[1].x).toBeCloseTo(100);
    expect(s[0].y).toBe(50);
  });
});

describe('clipPolyline', () => {
  it('splits a line that leaves and re-enters into two runs', () => {
    const runs = clipPolyline(
      [
        { x: 10, y: 50 },
        { x: 50, y: 50 },
        { x: 50, y: 500 },
        { x: 60, y: 500 },
        { x: 60, y: 50 },
        { x: 90, y: 50 },
      ],
      R,
    );
    expect(runs).toHaveLength(2);
    expect(runs[0][0]).toEqual({ x: 10, y: 50 });
    expect(runs[1][runs[1].length - 1]).toEqual({ x: 90, y: 50 });
    for (const run of runs) for (const p of run) expect(p.y).toBeLessThanOrEqual(100);
  });
});

describe('sampleCurve', () => {
  it('follows a circle millions of pixels across to sub-pixel accuracy where it is visible', () => {
    // A circle whose top passes through the middle of an 800 x 600 screen.
    const radius = 1e7;
    const cx = 400;
    const cy = 300 + radius;
    const rect = viewRect(800, 600, 50);
    const f = (a: number) => ({ x: cx + radius * Math.cos(a), y: cy + radius * Math.sin(a) });
    const pts = sampleCurve(f, 0, 2 * Math.PI, { rect, focus: { x: cx, y: cy } });
    const runs = clipPolyline(pts, rect);
    expect(runs.length).toBeGreaterThan(0);
    expect(pts.length).toBeLessThan(2000);
    for (const run of runs) {
      for (let i = 0; i + 1 < run.length; i++) {
        const mx = (run[i].x + run[i + 1].x) / 2;
        const my = (run[i].y + run[i + 1].y) / 2;
        // The chord midpoint is within a pixel of the true circle.
        expect(Math.abs(Math.hypot(mx - cx, my - cy) - radius)).toBeLessThan(1);
      }
      for (const p of run) {
        expect(p.x).toBeGreaterThanOrEqual(rect.minX - 1e-9);
        expect(p.x).toBeLessThanOrEqual(rect.maxX + 1e-9);
      }
    }
    // The visible arc passes through the screen centre.
    const near = runs.flat().some((p) => Math.abs(p.y - 300) < 1 && p.x > 0 && p.x < 800);
    expect(near).toBe(true);
  });

  it('returns the single point for an empty span', () => {
    expect(sampleCurve((s) => ({ x: s, y: 0 }), 3, 3, { rect: R })).toEqual([{ x: 3, y: 0 }]);
  });
});

describe('polygons', () => {
  it('clips a square to the rectangle', () => {
    const poly = clipPolygon(
      [
        { x: -50, y: -50 },
        { x: 50, y: -50 },
        { x: 50, y: 50 },
        { x: -50, y: 50 },
      ],
      R,
    );
    const xs = poly.map((p) => p.x);
    const ys = poly.map((p) => p.y);
    expect(Math.min(...xs)).toBe(0);
    expect(Math.max(...xs)).toBe(50);
    expect(Math.min(...ys)).toBe(0);
    expect(Math.max(...ys)).toBe(50);
  });

  it('a disc that covers the screen becomes the clip rectangle; its outline disappears', () => {
    expect(circlePolygon(50, 50, 1e6, R)).toHaveLength(4);
    expect(circleRuns(50, 50, 1e6, R)).toEqual([]);
  });

  it('a disc off-screen is empty', () => {
    expect(circlePolygon(5000, 5000, 10, R)).toEqual([]);
  });

  it('a huge disc whose edge crosses the screen is clipped to it', () => {
    const poly = circlePolygon(50, 1e8 + 60, 1e8, R);
    expect(poly.length).toBeGreaterThan(3);
    for (const p of poly) {
      expect(p.y).toBeGreaterThanOrEqual(R.minY - 1e-6);
      expect(p.y).toBeLessThanOrEqual(R.maxY + 1e-6);
    }
    // The edge sits about 60 px down.
    const top = Math.min(...poly.map((p) => p.y));
    expect(top).toBeGreaterThan(59);
    expect(top).toBeLessThan(61);
  });
});
