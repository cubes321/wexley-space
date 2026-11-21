import type { OrbitElements, StateVector, Vec2 } from '../types';
import { angleOf, cross, dot, len, len2, wrapAngle2Pi } from '../math/vec2';
import {
  asymptoteTrueAnomaly,
  eCoshHMinusOne,
  eccentricFromTrue,
  hyperbolicFromTrue,
  meanFromEccentric,
  meanFromHyperbolic,
  oneMinusECosE,
  solveKeplerElliptic,
  solveKeplerHyperbolic,
  trueFromEccentric,
  trueFromHyperbolic,
  wrapPi,
} from './kepler';

/**
 * Single-conic Kepler orbits in 2D.
 *
 * Conventions (see also OrbitElements in types.ts):
 * - The polar angle of a point on the orbit is `argPe + dir * trueAnomaly`.
 * - Mean anomaly always increases with time at the mean motion n = sqrt(mu / |a|^3), whichever
 *   way the orbit turns; `dir` only mirrors the geometry.
 * - Elliptic iff a > 0 (then 0 <= e < 1); hyperbolic iff a < 0 (then e > 1). Classify by the
 *   sign of `a` (`isHyperbolic`), not by e: the one exception is a radial orbit (zero angular
 *   momentum, e.g. dropped from rest), which has e === 1 exactly and a finite a of either sign.
 *   It moves along a straight line through the focus, on the side opposite `argPe`.
 * - A circular orbit has e = 0, argPe = 0, and its phase is in the mean anomaly.
 */

const TWO_PI = 2 * Math.PI;

/** Eccentricities below this are snapped to an exact circle (e = 0, argPe = 0). */
export const CIRCULAR_E = 1e-10;
/**
 * The "nudge" for near-parabolic states: |r / a| is never allowed below this, so a is finite.
 *
 * Why 1e-7: the elements store e as a double, so 1 - e carries an absolute error of ~1e-16,
 * which puts a relative error of ~1e-16 / (r / |a|) on the periapsis distance and on
 * positions near it. Keeping r / |a| >= 1e-7 holds that to ~1e-9. The price is a change in
 * specific energy of at most 1e-7 mu / (2 r) (speed changes by < 3e-8 relative; an exactly
 * parabolic escape from low Brindle orbit leaves with ~0.7 m/s instead of 0).
 */
export const PARABOLIC_ALPHA_TOL = 1e-7;

export const isHyperbolic = (el: OrbitElements): boolean => el.a < 0;

/** Mean motion (rad/s). */
export function meanMotion(el: OrbitElements, mu: number): number {
  const a = Math.abs(el.a);
  return Math.sqrt(mu / (a * a * a));
}

/** Mean anomaly at `ut` (unwrapped). */
export function meanAnomalyAt(el: OrbitElements, mu: number, ut: number): number {
  return el.meanAnomalyAtEpoch + meanMotion(el, mu) * (ut - el.epoch);
}

/** Semi-latus rectum p = a (1 - e^2) (positive for both kinds). */
export function semiLatusRectum(el: OrbitElements): number {
  return el.a * (1 - el.e) * (1 + el.e);
}

/** Map a perifocal (periapsis along +x, motion towards +y) vector into the parent frame. */
function fromPerifocal(el: OrbitElements, x: number, y: number): Vec2 {
  const c = Math.cos(el.argPe);
  const s = Math.sin(el.argPe);
  const yy = el.dir * y;
  return { x: x * c - yy * s, y: x * s + yy * c };
}

/** State at a given eccentric (elliptic) or hyperbolic anomaly. */
export function stateAtAnomaly(el: OrbitElements, mu: number, anomaly: number): StateVector {
  const { a, e } = el;
  if (a < 0) {
    const H = anomaly;
    const absA = -a;
    const sh = Math.sinh(H / 2);
    const sqrtE = Math.sqrt((e - 1) * (e + 1));
    const r = absA * eCoshHMinusOne(H, e);
    // x = a (cosh H - e) = |a| ((e - 1) - 2 sinh^2(H/2))
    const x = absA * (e - 1 - 2 * sh * sh);
    const y = absA * sqrtE * Math.sinh(H);
    const k = Math.sqrt(mu * absA) / r;
    const vx = -k * Math.sinh(H);
    const vy = k * sqrtE * Math.cosh(H);
    return { pos: fromPerifocal(el, x, y), vel: fromPerifocal(el, vx, vy) };
  }
  const E = anomaly;
  const s = Math.sin(E / 2);
  const sqrtE = Math.sqrt((1 - e) * (1 + e));
  const r = a * oneMinusECosE(E, e);
  // x = a (cos E - e) = a ((1 - e) - 2 sin^2(E/2))
  const x = a * (1 - e - 2 * s * s);
  const y = a * sqrtE * Math.sin(E);
  const k = Math.sqrt(mu * a) / r;
  const vx = -k * Math.sin(E);
  const vy = k * sqrtE * Math.cos(E);
  return { pos: fromPerifocal(el, x, y), vel: fromPerifocal(el, vx, vy) };
}

/** Eccentric (elliptic, in [-PI, PI]) or hyperbolic anomaly at `ut`. */
export function anomalyAt(el: OrbitElements, mu: number, ut: number): number {
  const M = meanAnomalyAt(el, mu, ut);
  return el.a < 0 ? solveKeplerHyperbolic(M, el.e) : solveKeplerElliptic(M, el.e);
}

/** Convert position/velocity at time `ut` into orbit elements around a body with GM `mu`. */
export function stateToElements(sv: StateVector, mu: number, ut: number): OrbitElements {
  const { pos, vel } = sv;
  const r = len(pos);
  const v2 = len2(vel);
  const rv = dot(pos, vel);
  const h = cross(pos, vel);
  const dir: 1 | -1 = h < 0 ? -1 : 1;
  const p = (h * h) / mu;

  // alpha = 1/a from the energy (vis-viva). Keep it away from 0 so a stays finite.
  let alpha = 2 / r - v2 / mu;
  if (Math.abs(alpha * r) < PARABOLIC_ALPHA_TOL) {
    alpha = (alpha > 0 ? 1 : -1) * (PARABOLIC_ALPHA_TOL / r);
  }
  const elliptic = alpha > 0;

  // Eccentricity vector: points at periapsis.
  const c1 = v2 - mu / r;
  const ex = (c1 * pos.x - rv * vel.x) / mu;
  const ey = (c1 * pos.y - rv * vel.y) / mu;
  const eVecMag = Math.hypot(ex, ey);

  // Small e: the vector's magnitude is accurate; 1 - p*alpha would cancel.
  // Large e: e^2 = 1 - p*alpha is accurate and consistent with a and p.
  let e = elliptic && eVecMag < 0.5 ? eVecMag : Math.sqrt(Math.max(0, 1 - p * alpha));
  // Stay on the branch the energy says. e lands on exactly 1 only for a radial orbit.
  if (elliptic) e = Math.min(e, 1);
  else e = Math.max(e, 1);

  let argPe: number;
  if (e < CIRCULAR_E) {
    e = 0;
    argPe = 0;
  } else {
    argPe = angleOf({ x: ex, y: ey });
  }

  const a = 1 / alpha;
  let M: number;
  if (elliptic) {
    let E: number;
    if (e < 0.5) {
      // Near-circular: the position angle fixes the anomaly precisely.
      const nu = wrapPi(dir * (angleOf(pos) - argPe));
      E = eccentricFromTrue(nu, e);
    } else {
      // e sin E = r.v / sqrt(mu a), e cos E = 1 - r / a. Works for radial orbits too.
      E = Math.atan2(rv * Math.sqrt(alpha / mu), 1 - r * alpha);
    }
    M = meanFromEccentric(E, e);
  } else {
    // e sinh H = r.v / sqrt(-mu a)
    const H = Math.asinh((rv * Math.sqrt(-alpha / mu)) / e);
    M = meanFromHyperbolic(H, e);
  }

  return { a, e, argPe, meanAnomalyAtEpoch: M, epoch: ut, dir };
}

/** Position/velocity on an orbit at time `ut`. */
export function elementsToState(el: OrbitElements, mu: number, ut: number): StateVector {
  return stateAtAnomaly(el, mu, anomalyAt(el, mu, ut));
}

/**
 * True anomaly at `ut`, measured in the direction of motion from periapsis. In (-PI, PI] for
 * an ellipse; between the asymptotes for a hyperbola.
 */
export function trueAnomalyAt(el: OrbitElements, mu: number, ut: number): number {
  const X = anomalyAt(el, mu, ut);
  return el.a < 0 ? trueFromHyperbolic(X, el.e) : trueFromEccentric(X, el.e);
}

/** Distance from the focus at a true anomaly. */
export function radiusAtTrueAnomaly(el: OrbitElements, nu: number): number {
  return semiLatusRectum(el) / (1 + el.e * Math.cos(nu));
}

/**
 * Position at a true anomaly (pure geometry). For a hyperbola this is only meaningful between
 * the asymptotes.
 */
export function positionAtTrueAnomaly(el: OrbitElements, trueAnomaly: number): Vec2 {
  const r = radiusAtTrueAnomaly(el, trueAnomaly);
  const theta = el.argPe + el.dir * trueAnomaly;
  return { x: r * Math.cos(theta), y: r * Math.sin(theta) };
}

/**
 * The non-negative true anomaly at which the orbit reaches radius `r` (outbound; the inbound
 * crossing is its negative). null if the orbit never reaches `r`.
 */
export function trueAnomalyAtRadius(el: OrbitElements, r: number): number | null {
  const rp = periapsisRadius(el);
  if (r < rp) return null;
  if (el.a > 0 && r > apoapsisRadius(el)) return null;
  if (el.e === 0) return 0;
  const c = (semiLatusRectum(el) / r - 1) / el.e;
  return Math.acos(Math.min(1, Math.max(-1, c)));
}

/**
 * The non-negative eccentric (elliptic) or hyperbolic anomaly at which the orbit reaches radius
 * `r` on the way out (the inbound crossing is its negative). null if never reached.
 * Uses r - r_pe = 2 |a| e sin^2(E/2) (or sinh^2(H/2)), which stays accurate near e = 1 and
 * also works for radial orbits, where true anomaly carries no information.
 */
export function anomalyAtRadius(el: OrbitElements, r: number): number | null {
  const rp = periapsisRadius(el);
  if (r < rp) return null;
  if (el.a > 0) {
    if (r > apoapsisRadius(el)) return null;
    if (el.e === 0) return 0;
    const s = (r - rp) / (2 * el.a * el.e);
    return 2 * Math.asin(Math.sqrt(Math.min(1, Math.max(0, s))));
  }
  const s = (r - rp) / (-2 * el.a * el.e);
  return 2 * Math.asinh(Math.sqrt(Math.max(0, s)));
}

/** Mean anomaly at an eccentric/hyperbolic anomaly. */
export function meanAtAnomaly(el: OrbitElements, X: number): number {
  return el.a < 0 ? meanFromHyperbolic(X, el.e) : meanFromEccentric(X, el.e);
}

/**
 * Time at which the orbit is at eccentric/hyperbolic anomaly X. Elliptic: the first time >= ut.
 * Hyperbolic: the only time it is there (may be before ut).
 */
export function timeAtAnomaly(el: OrbitElements, mu: number, X: number, ut: number): number {
  const n = meanMotion(el, mu);
  const Mt = meanAtAnomaly(el, X);
  if (el.a < 0) return el.epoch + (Mt - el.meanAnomalyAtEpoch) / n;
  return ut + wrapAngle2Pi(Mt - meanAnomalyAt(el, mu, ut)) / n;
}

/** Mean anomaly (within the first revolution) at a true anomaly. */
export function meanAtTrueAnomaly(el: OrbitElements, nu: number): number {
  if (el.a < 0) return meanFromHyperbolic(hyperbolicFromTrue(nu, el.e), el.e);
  return meanFromEccentric(eccentricFromTrue(nu, el.e), el.e);
}

/**
 * Time at which the orbit is next at true anomaly `nu`. Elliptic: the first time >= ut.
 * Hyperbolic: the only time it is there (may be before ut).
 */
export function timeAtTrueAnomaly(el: OrbitElements, mu: number, nu: number, ut: number): number {
  const n = meanMotion(el, mu);
  const Mt = meanAtTrueAnomaly(el, nu);
  if (el.a < 0) return el.epoch + (Mt - el.meanAnomalyAtEpoch) / n;
  return ut + wrapAngle2Pi(Mt - meanAnomalyAt(el, mu, ut)) / n;
}

/** Orbital period (s). Infinity for hyperbolic orbits. */
export function orbitPeriod(el: OrbitElements, mu: number): number {
  if (el.a < 0) return Infinity;
  return TWO_PI / meanMotion(el, mu);
}

/** Periapsis distance from the body centre (m). */
export function periapsisRadius(el: OrbitElements): number {
  return el.a * (1 - el.e);
}

/** Apoapsis distance from the body centre (m). Infinity for hyperbolic orbits. */
export function apoapsisRadius(el: OrbitElements): number {
  if (el.a < 0) return Infinity;
  return el.a * (1 + el.e);
}

/** Speed at distance r (vis-viva). */
export function speedAtRadius(el: OrbitElements, mu: number, r: number): number {
  return Math.sqrt(Math.max(0, mu * (2 / r - 1 / el.a)));
}

/** Seconds from `ut` until the next periapsis passage (negative only if hyperbolic and past it). */
export function timeToPeriapsis(el: OrbitElements, mu: number, ut: number): number {
  const n = meanMotion(el, mu);
  const M = meanAnomalyAt(el, mu, ut);
  if (el.a < 0) return -M / n;
  return wrapAngle2Pi(-M) / n;
}

/** Seconds from `ut` until the next apoapsis passage. Infinity for hyperbolic orbits. */
export function timeToApoapsis(el: OrbitElements, mu: number, ut: number): number {
  if (el.a < 0) return Infinity;
  const n = meanMotion(el, mu);
  return wrapAngle2Pi(Math.PI - meanAnomalyAt(el, mu, ut)) / n;
}

/**
 * Points along an orbit for drawing, between two true anomalies (inclusive).
 *
 * - Ellipse: defaults to one whole revolution starting at apoapsis (-PI .. PI), so the first
 *   and last points coincide. The arc always runs forward (direction of motion) from
 *   `fromTrueAnomaly` to `toTrueAnomaly`; if to < from, 2 PI is added to it.
 *   `maxRadius` is ignored.
 * - Hyperbola: the range is clipped to where r <= maxRadius. maxRadius defaults to
 *   max(10 r_pe, 4 |a|).
 *
 * Points are spaced evenly in eccentric/hyperbolic anomaly, which spreads them along the
 * curve far better than even true-anomaly spacing on eccentric orbits.
 */
export function sampleOrbit(
  el: OrbitElements,
  count: number,
  opts: { fromTrueAnomaly?: number; toTrueAnomaly?: number; maxRadius?: number } = {},
): Vec2[] {
  const n = Math.floor(count);
  if (!(n > 0)) return [];
  // Geometry only, so any mu works; 1 keeps the numbers tame.
  const at = (X: number): Vec2 => stateAtAnomaly(el, 1, X).pos;

  let X0: number;
  let X1: number;
  if (el.a >= 0) {
    let from = opts.fromTrueAnomaly;
    let to = opts.toTrueAnomaly;
    if (from === undefined && to === undefined) {
      X0 = -Math.PI;
      X1 = Math.PI;
    } else {
      if (from === undefined) from = to! - TWO_PI;
      else if (to === undefined) to = from + TWO_PI;
      // Always go forward along the orbit: an arc that passes apoapsis has to < from when
      // both come from trueAnomalyAt (which returns (-PI, PI]).
      while (to! < from) to = to! + TWO_PI;
      X0 = eccentricFromTrue(from, el.e);
      X1 = eccentricFromTrue(to!, el.e);
      // Same point of the orbit should not collapse a full-revolution request.
      if (to! - from >= TWO_PI - 1e-12) X1 = X0 + TWO_PI;
    }
  } else {
    const maxR = opts.maxRadius ?? Math.max(10 * periapsisRadius(el), 4 * Math.abs(el.a));
    const lim = anomalyAtRadius(el, maxR);
    if (lim === null) return [];
    X0 = -lim;
    X1 = lim;
    const inf = asymptoteTrueAnomaly(el.e);
    if (opts.fromTrueAnomaly !== undefined) {
      X0 = Math.max(X0, hyperbolicFromTrue(Math.max(opts.fromTrueAnomaly, -inf), el.e));
    }
    if (opts.toTrueAnomaly !== undefined) {
      X1 = Math.min(X1, hyperbolicFromTrue(Math.min(opts.toTrueAnomaly, inf), el.e));
    }
    if (X0 > X1) return [];
  }

  if (n === 1) return [at(X0)];
  const pts: Vec2[] = [];
  for (let i = 0; i < n; i++) pts.push(at(X0 + ((X1 - X0) * i) / (n - 1)));
  return pts;
}
