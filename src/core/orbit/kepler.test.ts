import { describe, expect, it } from 'vitest';
import {
  eccentricFromTrue,
  eMinusSinE,
  hyperbolicFromTrue,
  meanFromEccentric,
  meanFromHyperbolic,
  sinhHMinusH,
  solveKeplerElliptic,
  solveKeplerHyperbolic,
  trueFromEccentric,
  trueFromHyperbolic,
} from './kepler';

describe('series helpers', () => {
  it('match the direct formulas where those are accurate', () => {
    for (const x of [0.99, 0.5, 0.1, -0.3]) {
      expect(eMinusSinE(x)).toBeCloseTo(x - Math.sin(x), 15);
      expect(sinhHMinusH(x)).toBeCloseTo(Math.sinh(x) - x, 15);
    }
  });

  it('keep full relative precision for tiny arguments', () => {
    expect(eMinusSinE(1e-6) / (1e-18 / 6)).toBeCloseTo(1, 12);
    expect(sinhHMinusH(-1e-6) / (-1e-18 / 6)).toBeCloseTo(1, 12);
  });
});

describe('solveKeplerElliptic', () => {
  const es = [0, 1e-6, 0.1, 0.5, 0.9, 0.99, 0.999999, 1 - 1e-12, 1 - 1e-14];
  const Ms = [0, 1e-12, 1e-6, 0.01, 0.5, 1, 2, 3, Math.PI, -0.2, -3, 7, 1000.5];
  it('solves M = E - e sin E to near machine precision for every e and M', () => {
    for (const e of es) {
      for (const M of Ms) {
        const E = solveKeplerElliptic(M, e);
        expect(Number.isFinite(E)).toBe(true);
        expect(Math.abs(E)).toBeLessThanOrEqual(Math.PI);
        const Mw = Math.atan2(Math.sin(M), Math.cos(M));
        const back = meanFromEccentric(E, e);
        const scale = Math.max(Math.abs(Mw), 1e-300);
        // Relative accuracy in M, also when M is tiny.
        expect(Math.abs(back - Mw) / scale).toBeLessThan(1e-13);
      }
    }
  });
});

describe('solveKeplerHyperbolic', () => {
  const es = [1 + 1e-14, 1 + 1e-9, 1.01, 1.5, 5, 100];
  const Ms = [0, 1e-12, 1e-6, 0.3, 1, 10, 1e3, 1e6, -2, -1e5];
  it('solves M = e sinh H - H for every e and M', () => {
    for (const e of es) {
      for (const M of Ms) {
        const H = solveKeplerHyperbolic(M, e);
        expect(Number.isFinite(H)).toBe(true);
        const back = meanFromHyperbolic(H, e);
        const scale = Math.max(Math.abs(M), 1e-300);
        expect(Math.abs(back - M) / scale).toBeLessThan(1e-13);
      }
    }
  });
});

describe('anomaly conversions', () => {
  it('true <-> eccentric round-trips, keeping the revolution count', () => {
    for (const e of [0, 0.3, 0.99]) {
      for (const nu of [-3, -1, 0, 0.5, 3, 3 + 2 * Math.PI, -1 - 4 * Math.PI]) {
        const E = eccentricFromTrue(nu, e);
        const w = Math.atan2(Math.sin(nu), Math.cos(nu));
        expect(trueFromEccentric(Math.atan2(Math.sin(E), Math.cos(E)), e)).toBeCloseTo(w, 12);
        expect(Math.round((E - Math.atan2(Math.sin(E), Math.cos(E))) / (2 * Math.PI))).toBe(
          Math.round((nu - w) / (2 * Math.PI)),
        );
      }
    }
  });

  it('true <-> hyperbolic round-trips', () => {
    for (const e of [1.01, 2, 10]) {
      const inf = Math.acos(-1 / e);
      for (const f of [-0.95, -0.3, 0, 0.6, 0.99]) {
        const nu = f * inf;
        expect(trueFromHyperbolic(hyperbolicFromTrue(nu, e), e)).toBeCloseTo(nu, 10);
      }
    }
  });
});
