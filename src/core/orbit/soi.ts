import type { BodyDef, BodyId, OrbitElements, StarSystem } from '../types';
import {
  apoapsisRadius,
  elementsToState,
  meanAnomalyAt,
  anomalyAtRadius,
  meanAtAnomaly,
  meanMotion,
  periapsisRadius,
  speedAtRadius,
  timeAtAnomaly,
} from './conic';
import { bodyStateAt, childBodies } from './frames';

/**
 * Sphere-of-influence transitions.
 *
 * Leaving the current SOI and crossing an altitude are both "r = constant" events, solved
 * analytically. Entering a child's SOI needs a search, because the child moves:
 *
 * 1. Only the stretches of time when the object's radius is within [r_child_min - R,
 *    r_child_max + R] can possibly be inside the child's SOI (R = child SOI radius). These
 *    "band" intervals are found analytically.
 * 2. Within a band interval the relative speed is bounded by vmax (object speed at the band's
 *    inner edge + child's periapsis speed). Stepping by (distance - R) / vmax can never jump
 *    over an entry (conservative advancement); when close, steps are R / (2 vmax), short
 *    enough that a closest approach between two samples shows up as the range-rate changing
 *    sign, and that minimum is then checked explicitly. So fast fly-bys are not missed.
 *
 * Crossings count only in the right direction (entry: distance falling through R; exit:
 * radius rising through the SOI radius), so a patch that starts exactly on a boundary does
 * not bounce straight back.
 */

const MAX_REVOLUTIONS = 10_000;
const MAX_SAMPLES_PER_CHILD = 200_000;
const ROOT_TIME_TOL = 1e-6;
/**
 * Relative radius tolerance for "already on the boundary". Re-querying at exactly a returned
 * event time must give that same time, not one revolution later because rounding put the
 * object a hair on the wrong side.
 */
const BOUNDARY_TOL = 1e-9;

/**
 * Earliest time >= fromUt at which the orbit leaves a sphere of radius `soi` outbound.
 * fromUt itself if already outside (or on the boundary) and moving out. Infinity if never.
 */
export function soiExitTime(el: OrbitElements, mu: number, soi: number, fromUt: number): number {
  if (!Number.isFinite(soi)) return Infinity;
  const s = elementsToState(el, mu, fromUt);
  const r = Math.hypot(s.pos.x, s.pos.y);
  const rv = s.pos.x * s.vel.x + s.pos.y * s.vel.y;
  if (r >= soi * (1 - BOUNDARY_TOL) && rv > 0) return fromUt;
  if (el.a > 0 && apoapsisRadius(el) < soi) return Infinity;
  const X = anomalyAtRadius(el, soi);
  if (X === null) return Infinity;
  const t = timeAtAnomaly(el, mu, X, fromUt);
  return t < fromUt ? fromUt : t;
}

/**
 * Next time >= fromUt the orbit descends through radius `r` (inbound crossing). If it is
 * already at or below `r` and descending: fromUt when `includeNow` (the default), otherwise the
 * next fresh crossing after it has climbed back out. Infinity if never.
 */
export function descentTime(
  el: OrbitElements,
  mu: number,
  r: number,
  fromUt: number,
  includeNow = true,
): number {
  const s = elementsToState(el, mu, fromUt);
  const rNow = Math.hypot(s.pos.x, s.pos.y);
  const rv = s.pos.x * s.vel.x + s.pos.y * s.vel.y;
  if (includeNow && rNow <= r * (1 + BOUNDARY_TOL) && rv <= 0) return fromUt;
  if (periapsisRadius(el) >= r) return Infinity;
  const X = anomalyAtRadius(el, r);
  if (X === null) return Infinity;
  const t = timeAtAnomaly(el, mu, -X, fromUt);
  return t < fromUt ? Infinity : t;
}

/** Time intervals within [t0, t1] during which the orbit's radius is within [bLo, bHi]. */
function bandIntervals(
  el: OrbitElements,
  mu: number,
  bLo: number,
  bHi: number,
  t0: number,
  t1: number,
): [number, number][] {
  const rp = periapsisRadius(el);
  const ra = apoapsisRadius(el);
  if (rp > bHi || ra < bLo || !(t1 >= t0)) return [];
  const xLo = bLo <= rp ? 0 : anomalyAtRadius(el, bLo)!;
  const xHi = bHi >= ra ? Math.PI : anomalyAtRadius(el, bHi)!;
  const n = meanMotion(el, mu);
  const out: [number, number][] = [];
  const push = (ta: number, tb: number): boolean => {
    if (tb < t0) return true;
    if (ta > t1) return false;
    out.push([Math.max(ta, t0), Math.min(tb, t1)]);
    return true;
  };

  if (el.a < 0) {
    const mHi = meanAtAnomaly(el, xHi);
    const ranges: [number, number][] =
      xLo === 0 ? [[-mHi, mHi]] : [[-mHi, -meanAtAnomaly(el, xLo)], [meanAtAnomaly(el, xLo), mHi]];
    for (const [m1, m2] of ranges) {
      push(el.epoch + (m1 - el.meanAnomalyAtEpoch) / n, el.epoch + (m2 - el.meanAnomalyAtEpoch) / n);
    }
    return out;
  }

  if (xLo === 0 && xHi === Math.PI) return [[t0, t1]];
  const mLo = meanAtAnomaly(el, xLo);
  const mHi = meanAtAnomaly(el, xHi);
  const TWO_PI = 2 * Math.PI;
  const ranges: [number, number][] =
    xLo === 0
      ? [[-mHi, mHi]]
      : xHi === Math.PI
        ? [[mLo, TWO_PI - mLo]]
        : [
            [mLo, mHi],
            [TWO_PI - mHi, TWO_PI - mLo],
          ];
  const M0 = meanAnomalyAt(el, mu, t0);
  const kStart = Math.floor(M0 / TWO_PI) - 1;
  for (let k = kStart; k < kStart + MAX_REVOLUTIONS; k++) {
    for (const [m1, m2] of ranges) {
      const base = TWO_PI * k - M0;
      if (!push(t0 + (base + m1) / n, t0 + (base + m2) / n)) return out;
    }
  }
  return out;
}

interface RelSample {
  t: number;
  /** distance - R */
  g: number;
  /** d(distance)/dt */
  gd: number;
}

/**
 * Earliest time in [t0, t1] at which an object on `el` (around the child's parent, GM `mu`)
 * falls into `child`'s SOI. null if it does not.
 */
export function soiEntryTime(
  system: StarSystem,
  child: BodyDef,
  el: OrbitElements,
  mu: number,
  t0: number,
  t1: number,
): number | null {
  const cel = child.orbit;
  if (!cel || !(t1 >= t0)) return null;
  const R = child.soiRadius;
  const bLo = Math.max(0, periapsisRadius(cel) - R);
  const bHi = apoapsisRadius(cel) + R;
  const intervals = bandIntervals(el, mu, bLo, bHi, t0, t1);
  if (intervals.length === 0) return null;

  const rInner = Math.max(periapsisRadius(el), bLo, 1e-9 * R);
  const vmax = speedAtRadius(el, mu, rInner) + speedAtRadius(cel, mu, periapsisRadius(cel));
  const hFloor = R / (2 * vmax);

  const sample = (t: number): RelSample => {
    const s = elementsToState(el, mu, t);
    const c = bodyStateAt(system, child.id, t);
    const rx = s.pos.x - c.pos.x;
    const ry = s.pos.y - c.pos.y;
    const d = Math.hypot(rx, ry);
    const gd = d > 0 ? (rx * (s.vel.x - c.vel.x) + ry * (s.vel.y - c.vel.y)) / d : 0;
    return { t, g: d - R, gd };
  };

  /** a.g > 0, b.g <= 0: the entry time, on the inside of the boundary. */
  const refineRoot = (ta: number, tb: number): number => {
    for (let i = 0; i < 200 && tb - ta > ROOT_TIME_TOL; i++) {
      const mid = 0.5 * (ta + tb);
      if (mid <= ta || mid >= tb) break;
      if (sample(mid).g > 0) ta = mid;
      else tb = mid;
    }
    return tb;
  };

  /** Range-rate goes - to + between a and b: is the closest approach inside the SOI? */
  const dipInside = (a: RelSample, b: RelSample): number | null => {
    for (let i = 0; i < 100 && b.t - a.t > ROOT_TIME_TOL; i++) {
      const mid = sample(0.5 * (a.t + b.t));
      if (mid.t <= a.t || mid.t >= b.t) break;
      if (mid.g <= 0) return refineRoot(a.t, mid.t);
      if (mid.gd < 0) a = mid;
      else b = mid;
    }
    return null;
  };

  let budget = MAX_SAMPLES_PER_CHILD;
  for (const [ta, tb] of intervals) {
    let prev: RelSample | null = null;
    let t = ta;
    while (budget-- > 0) {
      const s = sample(t);
      if (prev === null) {
        if (s.g <= 0 && s.gd < 0) return t;
      } else {
        if (prev.g > 0 && s.g <= 0) return refineRoot(prev.t, t);
        if (prev.gd < 0 && s.gd > 0 && prev.g > 0) {
          const hit = dipInside(prev, s);
          if (hit !== null) return hit;
        }
      }
      if (t >= tb) break;
      prev = s;
      t = Math.min(t + Math.max(s.g / vmax, hFloor), tb);
    }
  }
  return null;
}

/**
 * The next sphere-of-influence change for an object on orbit `el` around `bodyId`, searching
 * from `fromUt` to `maxUt`: either leaving this body's SOI ('exit', to its parent) or entering
 * one of its children's ('enter'). null if none in the window.
 */
export function nextSoiTransition(
  system: StarSystem,
  bodyId: BodyId,
  el: OrbitElements,
  fromUt: number,
  maxUt: number,
): { ut: number; kind: 'exit' | 'enter'; bodyId: BodyId } | null {
  if (!(maxUt >= fromUt)) return null;
  const body = system.bodies[bodyId];
  const exitUt = body.parent === null ? Infinity : soiExitTime(el, body.mu, body.soiRadius, fromUt);
  let end = Math.min(maxUt, exitUt);
  let best: { ut: number; kind: 'enter'; bodyId: BodyId } | null = null;
  for (const child of childBodies(system, bodyId)) {
    const t = soiEntryTime(system, child, el, body.mu, fromUt, end);
    if (t !== null && t <= end) {
      best = { ut: t, kind: 'enter', bodyId: child.id };
      end = t;
    }
  }
  if (best) return best;
  if (exitUt <= maxUt && body.parent !== null) return { ut: exitUt, kind: 'exit', bodyId: body.parent };
  return null;
}
