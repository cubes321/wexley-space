import { describe, expect, it } from 'vitest';
import type { OrbitElements, StateVector, Vec2 } from '../types';
import {
  apoapsisRadius,
  elementsToState,
  orbitPeriod,
  periapsisRadius,
  positionAtTrueAnomaly,
  sampleOrbit,
  stateToElements,
  timeToApoapsis,
  timeToPeriapsis,
  trueAnomalyAt,
} from './conic';

// ---------------------------------------------------------------------------------------------
// Helpers independent of the code under test
// ---------------------------------------------------------------------------------------------

/** State from the polar conic formula (no anomaly solving involved). */
function conicState(
  mu: number,
  rp: number,
  e: number,
  argPe: number,
  dir: 1 | -1,
  nu: number,
): StateVector {
  const p = rp * (1 + e);
  const r = p / (1 + e * Math.cos(nu));
  const th = argPe + dir * nu;
  const k = Math.sqrt(mu / p);
  const vr = k * e * Math.sin(nu);
  const vt = dir * k * (1 + e * Math.cos(nu));
  const c = Math.cos(th);
  const s = Math.sin(th);
  return { pos: { x: r * c, y: r * s }, vel: { x: vr * c - vt * s, y: vr * s + vt * c } };
}

const norm = (v: Vec2) => Math.hypot(v.x, v.y);
const diff = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y);
const relErr = (a: StateVector, b: StateVector) =>
  Math.max(diff(a.pos, b.pos) / norm(b.pos), diff(a.vel, b.vel) / norm(b.vel));
const finite = (s: StateVector) =>
  [s.pos.x, s.pos.y, s.vel.x, s.vel.y].every((x) => Number.isFinite(x));
const finiteEl = (el: OrbitElements) =>
  [el.a, el.e, el.argPe, el.meanAnomalyAtEpoch, el.epoch].every((x) => Number.isFinite(x));

/** Fixed-step RK4 two-body integrator. */
function rk4(sv: StateVector, mu: number, duration: number, steps: number): StateVector {
  let [x, y, vx, vy] = [sv.pos.x, sv.pos.y, sv.vel.x, sv.vel.y];
  const h = duration / steps;
  const acc = (px: number, py: number): [number, number] => {
    const r2 = px * px + py * py;
    const f = -mu / (r2 * Math.sqrt(r2));
    return [f * px, f * py];
  };
  for (let i = 0; i < steps; i++) {
    const [a1x, a1y] = acc(x, y);
    const [a2x, a2y] = acc(x + 0.5 * h * vx, y + 0.5 * h * vy);
    const [a3x, a3y] = acc(x + 0.5 * h * (vx + 0.5 * h * a1x), y + 0.5 * h * (vy + 0.5 * h * a1y));
    const [a4x, a4y] = acc(x + h * (vx + 0.5 * h * a2x), y + h * (vy + 0.5 * h * a2y));
    // Classic RK4 for x'' = a(x): positions use the velocity stages.
    const k1x = vx;
    const k1y = vy;
    const k2x = vx + 0.5 * h * a1x;
    const k2y = vy + 0.5 * h * a1y;
    const k3x = vx + 0.5 * h * a2x;
    const k3y = vy + 0.5 * h * a2y;
    const k4x = vx + h * a3x;
    const k4y = vy + h * a3y;
    x += (h / 6) * (k1x + 2 * k2x + 2 * k3x + k4x);
    y += (h / 6) * (k1y + 2 * k2y + 2 * k3y + k4y);
    vx += (h / 6) * (a1x + 2 * a2x + 2 * a3x + a4x);
    vy += (h / 6) * (a1y + 2 * a2y + 2 * a3y + a4y);
  }
  return { pos: { x, y }, vel: { x: vx, y: vy } };
}

const MU = 4.018176e12; // Brindle
const RP = 720_000;

// ---------------------------------------------------------------------------------------------

describe('stateToElements / elementsToState round trip', () => {
  const ut = 1234.5;
  const elliptic = [0, 1e-6, 0.3, 0.9, 0.99];
  const hyperbolic = [1.01, 1.5, 5];
  const dirs: (1 | -1)[] = [1, -1];

  for (const e of elliptic) {
    for (const dir of dirs) {
      it(`elliptic e=${e} dir=${dir}`, () => {
        for (const nu of [0, 0.4, 1.5, 3, Math.PI, -2.5, -0.01]) {
          const sv = conicState(MU, RP, e, 0.7, dir, nu);
          const el = stateToElements(sv, MU, ut);
          expect(el.dir).toBe(dir);
          expect(el.a).toBeGreaterThan(0);
          expect(Math.abs(el.e - e)).toBeLessThan(1e-12);
          expect(Math.abs(el.a - RP / (1 - e)) / el.a).toBeLessThan(1e-12);
          expect(relErr(elementsToState(el, MU, ut), sv)).toBeLessThan(1e-9);
        }
      });
    }
  }

  for (const e of hyperbolic) {
    for (const dir of dirs) {
      it(`hyperbolic e=${e} dir=${dir}`, () => {
        const inf = Math.acos(-1 / e);
        for (const f of [0, 0.3, 0.9, -0.5, -0.95]) {
          const sv = conicState(MU, RP, e, -2, dir, f * inf);
          const el = stateToElements(sv, MU, ut);
          expect(el.dir).toBe(dir);
          expect(el.a).toBeLessThan(0);
          expect(Math.abs(el.e - e) / e).toBeLessThan(1e-12);
          expect(relErr(elementsToState(el, MU, ut), sv)).toBeLessThan(1e-9);
        }
      });
    }
  }

  it('uses argPe = 0 for a circular orbit and puts the phase in the mean anomaly', () => {
    const r = 720_000;
    const v = Math.sqrt(MU / r);
    const el = stateToElements({ pos: { x: 0, y: r }, vel: { x: -v, y: 0 } }, MU, 0);
    expect(el.e).toBe(0);
    expect(el.argPe).toBe(0);
    expect(el.meanAnomalyAtEpoch).toBeCloseTo(Math.PI / 2, 12);
    const cw = stateToElements({ pos: { x: 0, y: r }, vel: { x: v, y: 0 } }, MU, 0);
    expect(cw.dir).toBe(-1);
    // Clockwise: polar angle = argPe - nu, so nu = -PI/2.
    expect(cw.meanAnomalyAtEpoch).toBeCloseTo(-Math.PI / 2, 12);
  });
});

describe('near-parabolic and radial states', () => {
  it('never produce NaN and stay accurate for |e - 1| down to 0', () => {
    for (const e of [1 - 1e-6, 1 - 1e-9, 1 - 1e-13, 1, 1 + 1e-13, 1 + 1e-9, 1 + 1e-6]) {
      for (const nu of [0, 0.5, -1.5, 2.5]) {
        if (e >= 1 && Math.abs(nu) >= Math.acos(-1 / e)) continue;
        const sv = conicState(MU, RP, e, 0.3, 1, nu);
        const el = stateToElements(sv, MU, 50);
        expect(finiteEl(el)).toBe(true);
        const back = elementsToState(el, MU, 50);
        expect(finite(back)).toBe(true);
        // Limited by the parabolic nudge (PARABOLIC_ALPHA_TOL), not by the solver.
        expect(relErr(back, sv)).toBeLessThan(2e-7);
        // And propagation stays finite and on the energy shell.
        const later = elementsToState(el, MU, 50 + 3000);
        expect(finite(later)).toBe(true);
      }
    }
  });

  it('handles radial (zero angular momentum) states, rising and falling, bound and unbound', () => {
    const r = 800_000;
    const vEsc = Math.sqrt((2 * MU) / r);
    for (const v of [0, 0.5 * vEsc, -0.5 * vEsc, vEsc, 1.5 * vEsc, -1.5 * vEsc]) {
      const sv = { pos: { x: 0, y: r }, vel: { x: 0, y: v } };
      const el = stateToElements(sv, MU, 0);
      expect(finiteEl(el)).toBe(true);
      const back = elementsToState(el, MU, 0);
      expect(finite(back)).toBe(true);
      expect(diff(back.pos, sv.pos) / r).toBeLessThan(1e-6);
      expect(diff(back.vel, sv.vel)).toBeLessThan(1e-6 * vEsc);
      // 60 s later it matches a numerical integration (still well clear of the centre).
      const num = rk4(sv, MU, 60, 6000);
      const ana = elementsToState(el, MU, 60);
      expect(diff(ana.pos, num.pos) / r).toBeLessThan(1e-6);
    }
  });
});

describe('propagation against RK4', () => {
  it('elliptic: matches after 100 orbits to 1e-6 relative position', () => {
    const mu = 1;
    const e = 0.3;
    const sv0 = conicState(mu, 1 - e, e, 0.4, -1, 0.2); // a = 1
    const el = stateToElements(sv0, mu, 0);
    const T = orbitPeriod(el, mu);
    expect(T).toBeCloseTo(2 * Math.PI, 12);
    const num = rk4(sv0, mu, 100 * T, 100 * 4000);
    const ana = elementsToState(el, mu, 100 * T);
    expect(diff(ana.pos, num.pos) / norm(num.pos)).toBeLessThan(1e-6);
    // And after 100 orbits it is back where it started.
    expect(diff(ana.pos, sv0.pos) / norm(sv0.pos)).toBeLessThan(1e-9);
  });

  it('hyperbolic fly-by: matches all along the pass', () => {
    const e = 1.8;
    const inf = Math.acos(-1 / e);
    const sv0 = conicState(MU, RP, e, 1, 1, -0.9 * inf);
    const el = stateToElements(sv0, MU, 0);
    const tPe = timeToPeriapsis(el, MU, 0);
    expect(tPe).toBeGreaterThan(0);
    const steps = 200_000;
    for (const t of [0.5 * tPe, tPe, 2 * tPe]) {
      const num = rk4(sv0, MU, t, steps);
      const ana = elementsToState(el, MU, t);
      expect(diff(ana.pos, num.pos) / norm(num.pos)).toBeLessThan(1e-6);
    }
    // At periapsis passage it is at periapsis radius.
    expect(norm(elementsToState(el, MU, tPe).pos)).toBeCloseTo(periapsisRadius(el), 3);
    expect(timeToPeriapsis(el, MU, 3 * tPe)).toBeLessThan(0);
  });
});

describe('period, apsides and timing', () => {
  it('80 km circular Brindle orbit: circular speed and 2 pi sqrt(r^3/mu)', () => {
    const r = 640_000 + 80_000;
    const v = Math.sqrt(MU / r);
    const el = stateToElements({ pos: { x: r, y: 0 }, vel: { x: 0, y: v } }, MU, 0);
    expect(orbitPeriod(el, MU)).toBeCloseTo(2 * Math.PI * Math.sqrt((r * r * r) / MU), 6);
    expect(orbitPeriod(el, MU)).toBeCloseTo(1914.98, 1); // ~32 minutes
    expect(v).toBeCloseTo(2362.4, 0);
    expect(periapsisRadius(el)).toBeCloseTo(r, 3);
    expect(apoapsisRadius(el)).toBeCloseTo(r, 3);
    const later = elementsToState(el, MU, 500);
    expect(norm(later.vel)).toBeCloseTo(v, 6);
  });

  it('eccentric orbit: apsides and times to them', () => {
    const rp = 700_000;
    const ra = 2_100_000;
    const a = (rp + ra) / 2;
    const e = (ra - rp) / (ra + rp);
    const T = 2 * Math.PI * Math.sqrt((a * a * a) / MU);
    const el: OrbitElements = { a, e, argPe: 1, meanAnomalyAtEpoch: 0, epoch: 100, dir: 1 };
    expect(periapsisRadius(el)).toBeCloseTo(rp, 6);
    expect(apoapsisRadius(el)).toBeCloseTo(ra, 6);
    expect(orbitPeriod(el, MU)).toBeCloseTo(T, 6);
    // At periapsis (epoch): apoapsis is half a period away, periapsis "now".
    expect(timeToApoapsis(el, MU, 100)).toBeCloseTo(T / 2, 6);
    expect(timeToPeriapsis(el, MU, 100)).toBeCloseTo(0, 6);
    // A quarter of the way round in mean anomaly: 3/4 T to periapsis, 1/4 T to apoapsis.
    expect(timeToPeriapsis(el, MU, 100 + T / 4)).toBeCloseTo((3 * T) / 4, 6);
    expect(timeToApoapsis(el, MU, 100 + T / 4)).toBeCloseTo(T / 4, 6);
    // Earlier than epoch works too.
    expect(timeToPeriapsis(el, MU, 100 - T / 4)).toBeCloseTo(T / 4, 6);
    // And the state there is at apoapsis, opposite argPe.
    const s = elementsToState(el, MU, 100 + T / 2);
    expect(norm(s.pos)).toBeCloseTo(ra, 4);
    expect(Math.atan2(s.pos.y, s.pos.x)).toBeCloseTo(1 - Math.PI, 9);
    expect(trueAnomalyAt(el, MU, 100 + T / 2)).toBeCloseTo(Math.PI, 9);
  });

  it('hyperbolic: infinite period and apoapsis', () => {
    const el = stateToElements(conicState(MU, RP, 1.5, 0, 1, 0), MU, 0);
    expect(orbitPeriod(el, MU)).toBe(Infinity);
    expect(apoapsisRadius(el)).toBe(Infinity);
    expect(timeToApoapsis(el, MU, 0)).toBe(Infinity);
    expect(periapsisRadius(el)).toBeCloseTo(RP, 3);
  });
});

describe('trueAnomalyAt and positionAtTrueAnomaly', () => {
  it('agree with the propagated state', () => {
    for (const [e, dir] of [
      [0.4, 1],
      [0.4, -1],
      [2.5, -1],
    ] as [number, 1 | -1][]) {
      const el = stateToElements(conicState(MU, RP, e, 2, dir, 0.3), MU, 0);
      for (const t of [0, 100, 900, 4000]) {
        const nu = trueAnomalyAt(el, MU, t);
        const p = positionAtTrueAnomaly(el, nu);
        const s = elementsToState(el, MU, t);
        expect(diff(p, s.pos) / norm(s.pos)).toBeLessThan(1e-10);
      }
    }
  });

  it('measures the anomaly in the direction of motion', () => {
    const el = stateToElements(conicState(MU, RP, 0.2, 0, -1, 0), MU, 0);
    const nu = trueAnomalyAt(el, MU, 60);
    expect(nu).toBeGreaterThan(0);
    // Clockwise: the vessel is below the x axis.
    expect(elementsToState(el, MU, 60).pos.y).toBeLessThan(0);
  });
});

describe('sampleOrbit', () => {
  it('samples a whole ellipse, closed, all on the conic', () => {
    const el: OrbitElements = { a: 2e6, e: 0.6, argPe: 0.5, meanAnomalyAtEpoch: 0, epoch: 0, dir: -1 };
    const pts = sampleOrbit(el, 65);
    expect(pts.length).toBe(65);
    expect(diff(pts[0], pts[64])).toBeLessThan(1e-6);
    expect(norm(pts[0])).toBeCloseTo(apoapsisRadius(el), 3);
    expect(norm(pts[32])).toBeCloseTo(periapsisRadius(el), 3);
    // Every point satisfies r = p / (1 + e cos(theta - argPe)).
    const p = el.a * (1 - el.e * el.e);
    for (const q of pts) {
      const th = Math.atan2(q.y, q.x) - el.argPe;
      expect(norm(q)).toBeCloseTo(p / (1 + el.e * Math.cos(th)), 3);
    }
  });

  it('samples a partial ellipse between anomalies, in the direction of motion', () => {
    const el: OrbitElements = { a: 1e6, e: 0, argPe: 0, meanAnomalyAtEpoch: 0, epoch: 0, dir: 1 };
    const pts = sampleOrbit(el, 3, { fromTrueAnomaly: 0, toTrueAnomaly: Math.PI / 2 });
    expect(pts[0].x).toBeCloseTo(1e6, 3);
    expect(pts[1].x).toBeCloseTo(1e6 * Math.SQRT1_2, 3);
    expect(pts[2].y).toBeCloseTo(1e6, 3);
  });

  it('runs forward across apoapsis when to < from', () => {
    const el: OrbitElements = { a: 1e6, e: 0.5, argPe: 0, meanAnomalyAtEpoch: 0, epoch: 0, dir: 1 };
    const pts = sampleOrbit(el, 21, { fromTrueAnomaly: 2.5, toTrueAnomaly: -2.5 });
    // The midpoint is apoapsis, not periapsis.
    expect(norm(pts[10])).toBeCloseTo(apoapsisRadius(el), 3);
    expect(diff(pts[0], positionAtTrueAnomaly(el, 2.5))).toBeLessThan(1e-6);
    expect(diff(pts[20], positionAtTrueAnomaly(el, -2.5))).toBeLessThan(1e-6);
  });

  it('clips a hyperbola at maxRadius', () => {
    const el = stateToElements(conicState(MU, RP, 1.3, 0, 1, 0), MU, 0);
    const pts = sampleOrbit(el, 101, { maxRadius: 5e6 });
    expect(pts.length).toBe(101);
    expect(norm(pts[0])).toBeCloseTo(5e6, 0);
    expect(norm(pts[100])).toBeCloseTo(5e6, 0);
    expect(norm(pts[50])).toBeCloseTo(RP, 3);
    for (const q of pts) expect(norm(q)).toBeLessThanOrEqual(5e6 * (1 + 1e-9));
    expect(sampleOrbit(el, 10, { maxRadius: RP / 2 }).length).toBeLessThanOrEqual(10);
    expect(sampleOrbit(el, 0)).toEqual([]);
  });
});
