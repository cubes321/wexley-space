import type { Vec2 } from '../../core/types';

/**
 * Screen-space curve geometry for the map. Pure maths, no Pixi.
 *
 * The map spans fourteen orders of magnitude of pixels: zoomed in on a low orbit, Brindle's
 * orbit around Halden is a circle millions of pixels across. Two things keep that drawable:
 *
 * 1. `sampleCurve` refines a parametric curve adaptively, but only where it can be seen. A
 *    segment whose (bulge-padded) bounding box misses the clip rectangle is left coarse; one that
 *    reaches it is split until its chord is within a fraction of a pixel of the curve. So a
 *    14 Gm orbit line passes exactly through Brindle even at the closest zoom, at the cost of a
 *    few dozen extra samples.
 * 2. `clipPolyline` / `clipPolygon` cut the result to the clip rectangle, so no coordinate
 *    beyond a few thousand pixels ever reaches the GPU (float32 would wobble out there).
 */

export interface Rect {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/** The screen rectangle grown by `margin` pixels on every side. */
export function viewRect(width: number, height: number, margin: number): Rect {
  return { minX: -margin, minY: -margin, maxX: width + margin, maxY: height + margin };
}

export interface SampleOptions {
  /** Refine only where the curve can be seen (usually the screen plus a margin). */
  rect: Rect;
  /** Largest allowed distance (px) between the curve's midpoint and the chord. */
  tolerance?: number;
  /** Evenly spaced starting segments. */
  initialSegments?: number;
  /** Deepest bisection level below the starting segments. */
  maxDepth?: number;
  /** Hard cap on the number of points returned. */
  maxPoints?: number;
  /**
   * Screen position of the conic's focus (the body centre). When given, a segment that turns
   * through more than `maxTurn` radians about it is always split, wherever it is: this keeps
   * the coarse shape honest off-screen and catches a fast periapsis swing between two samples.
   */
  focus?: Vec2;
  maxTurn?: number;
}

function rectHit(r: Rect, minX: number, minY: number, maxX: number, maxY: number): boolean {
  return maxX >= r.minX && minX <= r.maxX && maxY >= r.minY && minY <= r.maxY;
}

function turnAbout(f: Vec2, a: Vec2, b: Vec2): number {
  const ax = a.x - f.x;
  const ay = a.y - f.y;
  const bx = b.x - f.x;
  const by = b.y - f.y;
  return Math.abs(Math.atan2(ax * by - ay * bx, ax * bx + ay * by));
}

/**
 * Sample a parametric screen-space curve `f(s)` for s in [s0, s1] into a polyline.
 * Returns screen points (possibly far outside the rectangle; clip them before drawing).
 */
export function sampleCurve(f: (s: number) => Vec2, s0: number, s1: number, opts: SampleOptions): Vec2[] {
  const tol = opts.tolerance ?? 0.35;
  const n0 = Math.max(1, Math.floor(opts.initialSegments ?? 64));
  const maxDepth = opts.maxDepth ?? 26;
  const maxPoints = opts.maxPoints ?? 6000;
  const maxTurn = opts.maxTurn ?? 0.3;
  const { rect, focus } = opts;
  if (!(s1 > s0) || !Number.isFinite(s0) || !Number.isFinite(s1)) {
    return Number.isFinite(s0) ? [f(s0)] : [];
  }

  const out: Vec2[] = [];
  let budget = maxPoints;

  const refine = (sa: number, pa: Vec2, sb: number, pb: Vec2, depth: number): void => {
    if (depth < maxDepth && budget > 0) {
      const sm = (sa + sb) / 2;
      const pm = f(sm);
      // Distance from the curve's midpoint to the chord's midpoint: a cheap bulge estimate.
      const dev = Math.hypot(pm.x - (pa.x + pb.x) / 2, pm.y - (pa.y + pb.y) / 2);
      const pad = dev * 2;
      const visible = rectHit(
        rect,
        Math.min(pa.x, pb.x, pm.x) - pad,
        Math.min(pa.y, pb.y, pm.y) - pad,
        Math.max(pa.x, pb.x, pm.x) + pad,
        Math.max(pa.y, pb.y, pm.y) + pad,
      );
      const turning = focus !== undefined && turnAbout(focus, pa, pb) > maxTurn;
      if (turning || (visible && dev > tol)) {
        budget--;
        refine(sa, pa, sm, pm, depth + 1);
        out.push(pm);
        refine(sm, pm, sb, pb, depth + 1);
      }
    }
  };

  let sPrev = s0;
  let pPrev = f(s0);
  out.push(pPrev);
  for (let i = 1; i <= n0; i++) {
    const s = i === n0 ? s1 : s0 + ((s1 - s0) * i) / n0;
    const p = f(s);
    refine(sPrev, pPrev, s, p, 0);
    out.push(p);
    sPrev = s;
    pPrev = p;
  }
  return out;
}

/**
 * Clip a polyline to a rectangle (Liang-Barsky per segment). Returns the visible runs; each run
 * has at least two points, all inside the rectangle.
 */
export function clipPolyline(points: Vec2[], r: Rect): Vec2[][] {
  const runs: Vec2[][] = [];
  let run: Vec2[] | null = null;
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i];
    const b = points[i + 1];
    const seg = clipSegment(a, b, r);
    if (!seg) {
      run = null;
      continue;
    }
    const [p, q] = seg;
    const last: Vec2 | undefined = run ? run[run.length - 1] : undefined;
    if (!run || !last || last.x !== p.x || last.y !== p.y) {
      run = [p];
      runs.push(run);
    }
    run.push(q);
  }
  return runs.filter((rr) => rr.length >= 2);
}

/** Clip one segment to a rectangle; null if it misses. Returns new points (inputs untouched). */
export function clipSegment(a: Vec2, b: Vec2, r: Rect): [Vec2, Vec2] | null {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  let t0 = 0;
  let t1 = 1;
  const edges: [number, number][] = [
    [-dx, a.x - r.minX],
    [dx, r.maxX - a.x],
    [-dy, a.y - r.minY],
    [dy, r.maxY - a.y],
  ];
  for (const [p, q] of edges) {
    if (p === 0) {
      if (q < 0) return null;
      continue;
    }
    const t = q / p;
    if (p < 0) {
      if (t > t1) return null;
      if (t > t0) t0 = t;
    } else {
      if (t < t0) return null;
      if (t < t1) t1 = t;
    }
  }
  // Keep the original endpoints exactly when they are inside (so consecutive runs join up).
  const p = t0 === 0 ? { x: a.x, y: a.y } : { x: a.x + dx * t0, y: a.y + dy * t0 };
  const q = t1 === 1 ? { x: b.x, y: b.y } : { x: a.x + dx * t1, y: a.y + dy * t1 };
  return [p, q];
}

/** Clip a closed polygon to a rectangle (Sutherland-Hodgman). May return an empty list. */
export function clipPolygon(points: Vec2[], r: Rect): Vec2[] {
  type Edge = { inside: (p: Vec2) => boolean; cut: (a: Vec2, b: Vec2) => Vec2 };
  const lerpX = (a: Vec2, b: Vec2, x: number): Vec2 => ({ x, y: a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x) });
  const lerpY = (a: Vec2, b: Vec2, y: number): Vec2 => ({ x: a.x + ((b.x - a.x) * (y - a.y)) / (b.y - a.y), y });
  const edges: Edge[] = [
    { inside: (p) => p.x >= r.minX, cut: (a, b) => lerpX(a, b, r.minX) },
    { inside: (p) => p.x <= r.maxX, cut: (a, b) => lerpX(a, b, r.maxX) },
    { inside: (p) => p.y >= r.minY, cut: (a, b) => lerpY(a, b, r.minY) },
    { inside: (p) => p.y <= r.maxY, cut: (a, b) => lerpY(a, b, r.maxY) },
  ];
  let poly = points;
  for (const e of edges) {
    if (poly.length === 0) break;
    const next: Vec2[] = [];
    for (let i = 0; i < poly.length; i++) {
      const cur = poly[i];
      const prev = poly[(i + poly.length - 1) % poly.length];
      const cIn = e.inside(cur);
      const pIn = e.inside(prev);
      if (cIn) {
        if (!pIn) next.push(e.cut(prev, cur));
        next.push(cur);
      } else if (pIn) {
        next.push(e.cut(prev, cur));
      }
    }
    poly = next;
  }
  return poly;
}

/**
 * A circle (screen centre, radius in px) as a polygon, refined only where it is visible, then
 * clipped to `r`. For discs far bigger than the screen. Empty if the circle is off-screen.
 */
export function circlePolygon(cx: number, cy: number, radius: number, r: Rect, tolerance = 0.35): Vec2[] {
  if (!(radius > 0)) return [];
  if (!rectHit(r, cx - radius, cy - radius, cx + radius, cy + radius)) return [];
  // The screen is wholly inside the disc: the clipped polygon is the rectangle itself.
  const corners: Vec2[] = [
    { x: r.minX, y: r.minY },
    { x: r.maxX, y: r.minY },
    { x: r.maxX, y: r.maxY },
    { x: r.minX, y: r.maxY },
  ];
  if (corners.every((c) => Math.hypot(c.x - cx, c.y - cy) < radius)) return corners;
  const pts = sampleCurve((a) => ({ x: cx + radius * Math.cos(a), y: cy + radius * Math.sin(a) }), 0, 2 * Math.PI, {
    rect: r,
    tolerance,
    initialSegments: 32,
    focus: { x: cx, y: cy },
  });
  pts.pop(); // the last point repeats the first
  return clipPolygon(pts, r);
}

/** A circle outline (screen centre, radius in px), refined where visible and clipped to `r`. */
export function circleRuns(cx: number, cy: number, radius: number, r: Rect, tolerance = 0.35): Vec2[][] {
  if (!(radius > 0)) return [];
  if (!rectHit(r, cx - radius, cy - radius, cx + radius, cy + radius)) return [];
  const corners: Vec2[] = [
    { x: r.minX, y: r.minY },
    { x: r.maxX, y: r.minY },
    { x: r.maxX, y: r.maxY },
    { x: r.minX, y: r.maxY },
  ];
  if (corners.every((c) => Math.hypot(c.x - cx, c.y - cy) < radius)) return [];
  const pts = sampleCurve((a) => ({ x: cx + radius * Math.cos(a), y: cy + radius * Math.sin(a) }), 0, 2 * Math.PI, {
    rect: r,
    tolerance,
    initialSegments: 32,
    focus: { x: cx, y: cy },
  });
  return clipPolyline(pts, r);
}

/**
 * Cut polyline runs into dashes: `dash` px drawn, `gap` px skipped, the pattern carrying on
 * along each run (and restarting at each run). Pixi has no dashed stroke.
 */
export function dashRuns(runs: Vec2[][], dash: number, gap: number): Vec2[][] {
  const out: Vec2[][] = [];
  const period = dash + gap;
  if (!(dash > 0) || !(gap >= 0)) return runs;
  for (const run of runs) {
    let phase = 0; // distance into the current period
    let cur: Vec2[] | null = [run[0]];
    for (let i = 1; i < run.length; i++) {
      const a = run[i - 1];
      const b = run[i];
      const seg = Math.hypot(b.x - a.x, b.y - a.y);
      let done = 0;
      while (done < seg) {
        const drawing = phase < dash;
        const room = (drawing ? dash : period) - phase;
        const step = Math.min(room, seg - done);
        done += step;
        phase += step;
        const t = done / seg;
        const p = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
        if (drawing) cur!.push(p);
        if (phase >= period - 1e-9) {
          phase = 0;
          cur = [p];
        } else if (drawing && phase >= dash - 1e-9) {
          if (cur!.length > 1) out.push(cur!);
          cur = null;
        }
        if (cur === null && phase < dash) cur = [p];
      }
    }
    if (cur && cur.length > 1) out.push(cur);
  }
  return out;
}
