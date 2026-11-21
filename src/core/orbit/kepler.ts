/**
 * Kepler's equation and anomaly conversions, written to stay well-conditioned near e = 1.
 *
 * Elliptic:   M = E - e sin E      = (1 - e) E + e (E - sin E)
 * Hyperbolic: M = e sinh H - H     = (e - 1) H + e (sinh H - H)
 *
 * The second forms avoid the cancellation between E and e sin E when e is close to 1 and the
 * anomaly is small (a near-parabolic orbit near periapsis), as long as E - sin E and
 * sinh H - H are themselves computed from their series for small arguments.
 */

const SERIES_CUTOFF = 1;

/** E - sin E without cancellation for small E. */
export function eMinusSinE(E: number): number {
  if (Math.abs(E) >= SERIES_CUTOFF) return E - Math.sin(E);
  // E^3/3! - E^5/5! + E^7/7! - ...
  const x2 = E * E;
  let term = (E * x2) / 6;
  let sum = term;
  for (let k = 2; k < 30; k++) {
    term *= -x2 / ((2 * k) * (2 * k + 1));
    sum += term;
    if (Math.abs(term) <= 1e-18 * Math.abs(sum)) break;
  }
  return sum;
}

/** sinh H - H without cancellation for small H. */
export function sinhHMinusH(H: number): number {
  if (Math.abs(H) >= SERIES_CUTOFF) return Math.sinh(H) - H;
  const x2 = H * H;
  let term = (H * x2) / 6;
  let sum = term;
  for (let k = 2; k < 30; k++) {
    term *= x2 / ((2 * k) * (2 * k + 1));
    sum += term;
    if (Math.abs(term) <= 1e-18 * Math.abs(sum)) break;
  }
  return sum;
}

/** Mean anomaly from eccentric anomaly (elliptic, 0 <= e <= 1). */
export function meanFromEccentric(E: number, e: number): number {
  return (1 - e) * E + e * eMinusSinE(E);
}

/** Mean anomaly from hyperbolic anomaly (e > 1). */
export function meanFromHyperbolic(H: number, e: number): number {
  return (e - 1) * H + e * sinhHMinusH(H);
}

/** 1 - e cos E, accurate when e ~ 1 and E ~ 0. */
export function oneMinusECosE(E: number, e: number): number {
  const s = Math.sin(E / 2);
  return 1 - e + 2 * e * s * s;
}

/** e cosh H - 1, accurate when e ~ 1 and H ~ 0. */
export function eCoshHMinusOne(H: number, e: number): number {
  const s = Math.sinh(H / 2);
  return e - 1 + 2 * e * s * s;
}

/** Wrap into (-PI, PI]. Values already in range are returned untouched (no rounding). */
export function wrapPi(a: number): number {
  if (a > -Math.PI && a <= Math.PI) return a;
  const t = (a + Math.PI) % (2 * Math.PI);
  return (t <= 0 ? t + 2 * Math.PI : t) - Math.PI;
}

/**
 * Safeguarded Newton on a monotonic increasing, convex-on-[0, hi] function, searching [0, hi]
 * for f(x) = target (target >= 0). Starting from the right end, Newton converges monotonically
 * in exact arithmetic; the bracket keeps it safe against rounding.
 */
function solveMonotone(
  f: (x: number) => number,
  fp: (x: number) => number,
  target: number,
  lo: number,
  hi: number,
): number {
  let x = hi;
  for (let i = 0; i < 200; i++) {
    const fx = f(x) - target;
    if (fx === 0) return x;
    if (fx > 0) hi = x;
    else lo = x;
    const d = fp(x);
    let next = d > 0 ? x - fx / d : NaN;
    if (!(next > lo && next < hi)) next = 0.5 * (lo + hi);
    if (Math.abs(next - x) <= 4e-16 * Math.abs(x) || hi - lo <= 4e-16 * Math.abs(hi)) {
      return next;
    }
    x = next;
  }
  return x;
}

/**
 * Eccentric anomaly E in [-PI, PI] for mean anomaly M (any value; wrapped first), 0 <= e <= 1.
 */
export function solveKeplerElliptic(M: number, e: number): number {
  const Mw = wrapPi(M);
  const m = Math.abs(Mw);
  if (m === 0) return 0;
  let hi = Math.PI;
  if (e < 1) hi = Math.min(hi, m / (1 - e));
  // E - sin E >= E^3 / 12 on [0, PI]  =>  E <= cbrt(12 m / e).
  if (e > 0) hi = Math.min(hi, Math.cbrt((12 * m) / e));
  const E = solveMonotone(
    (x) => meanFromEccentric(x, e),
    (x) => oneMinusECosE(x, e),
    m,
    0,
    hi,
  );
  return Mw < 0 ? -E : E;
}

/** Hyperbolic anomaly H for hyperbolic mean anomaly M, e > 1. */
export function solveKeplerHyperbolic(M: number, e: number): number {
  const m = Math.abs(M);
  if (m === 0) return 0;
  // e sinh H = m + H >= m  =>  H >= asinh(m / e).
  const lo = Math.asinh(m / e);
  // (e - 1) sinh H <= m, and e (sinh H - H) <= m with sinh H - H >= H^3 / 6.
  let hi = Math.min(Math.asinh(m / (e - 1)), Math.cbrt((6 * m) / e));
  if (!(hi >= lo)) hi = lo; // rounding only
  const H = solveMonotone(
    (x) => meanFromHyperbolic(x, e),
    (x) => eCoshHMinusOne(x, e),
    m,
    lo,
    hi,
  );
  return M < 0 ? -H : H;
}

/** True anomaly from eccentric anomaly; result in (-PI, PI] for E in (-PI, PI]. */
export function trueFromEccentric(E: number, e: number): number {
  return 2 * Math.atan2(Math.sqrt(1 + e) * Math.sin(E / 2), Math.sqrt(1 - e) * Math.cos(E / 2));
}

/** Eccentric anomaly from true anomaly; keeps the revolution count of an unwrapped `nu`. */
export function eccentricFromTrue(nu: number, e: number): number {
  const w = wrapPi(nu);
  const k = Math.round((nu - w) / (2 * Math.PI));
  const E = 2 * Math.atan2(Math.sqrt(1 - e) * Math.sin(w / 2), Math.sqrt(1 + e) * Math.cos(w / 2));
  return E + 2 * Math.PI * k;
}

/** True anomaly from hyperbolic anomaly. */
export function trueFromHyperbolic(H: number, e: number): number {
  return 2 * Math.atan2(Math.sqrt(e + 1) * Math.sinh(H / 2), Math.sqrt(e - 1) * Math.cosh(H / 2));
}

/** Hyperbolic anomaly from true anomaly. `nu` must lie strictly inside the asymptotes. */
export function hyperbolicFromTrue(nu: number, e: number): number {
  const x = Math.sqrt((e - 1) / (e + 1)) * Math.tan(nu / 2);
  const c = Math.min(Math.max(x, -1 + 1e-16), 1 - 1e-16);
  return 2 * Math.atanh(c);
}

/** True anomaly of the asymptote of a hyperbola, acos(-1/e). */
export function asymptoteTrueAnomaly(e: number): number {
  return Math.acos(-1 / e);
}
