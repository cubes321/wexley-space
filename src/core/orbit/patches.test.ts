import { describe, expect, it } from 'vitest';
import { loadFixture } from '../../app/fixtures';
import { PART_CATALOGUE } from '../../data/parts';
import { HALDEN_SYSTEM } from '../../data/system';
import { terrainClearanceAltitude } from '../bodies/surface';
import type { StateVector } from '../types';
import { anomalyAtRadius, elementsToState, orbitPeriod, stateToElements, timeAtAnomaly } from './conic';
import { bodyStateAt, convertFrame } from './frames';
import { predictPatches } from './patches';
import { descentTime, nextSoiTransition, soiExitTime } from './soi';

const sys = HALDEN_SYSTEM;
const brindle = sys.bodies.brindle;
const pip = sys.bodies.pip;
const mag = (v: { x: number; y: number }) => Math.hypot(v.x, v.y);
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

function fixtureVessel(name: 'orbit' | 'transfer') {
  const state = loadFixture(name, sys, PART_CATALOGUE);
  const v = state.vessels[0];
  return { v, ut: state.ut, sv: { pos: v.pos, vel: v.vel } as StateVector };
}

describe('fixtures agree with the orbit library', () => {
  for (const name of ['orbit', 'transfer'] as const) {
    it(`${name}: state vector <-> elements`, () => {
      const { v, ut, sv } = fixtureVessel(name);
      const el = v.orbit!;
      // Elements -> state reproduces the hand-computed state vector.
      const s = elementsToState(el, brindle.mu, ut);
      expect(mag({ x: s.pos.x - sv.pos.x, y: s.pos.y - sv.pos.y }) / mag(sv.pos)).toBeLessThan(1e-12);
      expect(mag({ x: s.vel.x - sv.vel.x, y: s.vel.y - sv.vel.y }) / mag(sv.vel)).toBeLessThan(1e-12);
      // State -> elements reproduces the hand-computed elements.
      const back = stateToElements(sv, brindle.mu, ut);
      expect(back.dir).toBe(el.dir);
      expect(Math.abs(back.a - el.a) / el.a).toBeLessThan(1e-12);
      expect(Math.abs(back.e - el.e)).toBeLessThan(1e-12);
      if (el.e > 0) expect(Math.abs(wrap(back.argPe - el.argPe))).toBeLessThan(1e-12);
      // Same orbit at the same time: same phase (compare through position later on).
      const T = orbitPeriod(el, brindle.mu);
      const p1 = elementsToState(el, brindle.mu, ut + 0.37 * T).pos;
      const p2 = elementsToState(back, brindle.mu, ut + 0.37 * T).pos;
      expect(mag({ x: p1.x - p2.x, y: p1.y - p2.y }) / mag(p1)).toBeLessThan(1e-10);
    });
  }
});

describe('predictPatches', () => {
  it('transfer fixture: Brindle patch ends entering Pip, then a Pip patch', () => {
    const { ut, sv } = fixtureVessel('transfer');
    const patches = predictPatches(sys, 'brindle', sv, ut, 5);
    expect(patches.length).toBeGreaterThanOrEqual(2);

    const [p0, p1] = patches;
    expect(p0.bodyId).toBe('brindle');
    expect(p0.end).toBe('soiEnter');
    expect(p0.nextBodyId).toBe('pip');
    expect(p0.startUt).toBe(ut);
    // Arrival is before apoapsis (half the transfer period): Pip's SOI is ~2000 km across and
    // the closing speed ~400 m/s, so entry comes ~5000 s early.
    const halfT = orbitPeriod(p0.elements, brindle.mu) / 2;
    expect(p0.endUt).toBeLessThan(ut + halfT);
    expect(p0.endUt).toBeGreaterThan(ut + 0.6 * halfT);
    // At the switch the vessel is on Pip's SOI boundary.
    const at = elementsToState(p0.elements, brindle.mu, p0.endUt);
    const pipAt = bodyStateAt(sys, 'pip', p0.endUt);
    const d = mag({ x: at.pos.x - pipAt.pos.x, y: at.pos.y - pipAt.pos.y });
    expect(d).toBeLessThanOrEqual(pip.soiRadius);
    expect(d).toBeGreaterThan(pip.soiRadius - 1);

    expect(p1.bodyId).toBe('pip');
    expect(p1.startUt).toBe(p0.endUt);
    // The Pip patch starts where the Brindle patch ended.
    const inPip = elementsToState(p1.elements, pip.mu, p1.startUt);
    const expected = convertFrame(sys, at, 'brindle', 'pip', p0.endUt);
    expect(mag({ x: inPip.pos.x - expected.pos.x, y: inPip.pos.y - expected.pos.y })).toBeLessThan(1e-3);
    // Aimed at Pip's centre: it hits the surface.
    expect(p1.end).toBe('impact');
    expect(patches.length).toBe(2);
  });

  it('orbit fixture: one closed patch that never ends', () => {
    const { ut, sv } = fixtureVessel('orbit');
    const patches = predictPatches(sys, 'brindle', sv, ut, 5);
    expect(patches).toHaveLength(1);
    expect(patches[0]).toMatchObject({ bodyId: 'brindle', end: 'none', endUt: Infinity, nextBodyId: null });
  });

  it('respects maxPatches', () => {
    const { ut, sv } = fixtureVessel('transfer');
    expect(predictPatches(sys, 'brindle', sv, ut, 1)).toHaveLength(1);
    expect(predictPatches(sys, 'brindle', sv, ut, 0)).toHaveLength(0);
  });

  it('ends at the top of the atmosphere on descent', () => {
    const r0 = brindle.radius + 100_000;
    const rp = brindle.radius + 30_000;
    const a = (r0 + rp) / 2;
    const v0 = Math.sqrt(brindle.mu * (2 / r0 - 1 / a)); // r0 is apoapsis
    const patches = predictPatches(sys, 'brindle', { pos: { x: r0, y: 0 }, vel: { x: 0, y: v0 } }, 50, 3);
    expect(patches).toHaveLength(1);
    const p = patches[0];
    expect(p.end).toBe('atmosphere');
    const s = elementsToState(p.elements, brindle.mu, p.endUt);
    expect(mag(s.pos)).toBeCloseTo(brindle.radius + brindle.atmosphere!.height, 2);
    expect(s.pos.x * s.vel.x + s.pos.y * s.vel.y).toBeLessThan(0);
  });

  it('ends at terrain clearance on an airless body', () => {
    const r0 = pip.radius + 50_000;
    const rp = pip.radius + 1_000;
    const a = (r0 + rp) / 2;
    const v0 = Math.sqrt(pip.mu * (2 / r0 - 1 / a));
    const patches = predictPatches(sys, 'pip', { pos: { x: 0, y: r0 }, vel: { x: -v0, y: 0 } }, 0, 3);
    expect(patches[0].end).toBe('impact');
    const s = elementsToState(patches[0].elements, pip.mu, patches[0].endUt);
    expect(mag(s.pos)).toBeCloseTo(pip.radius + terrainClearanceAltitude(pip), 2);
  });

  it('a climbing sub-orbital hop inside the atmosphere shows its arc down to the datum', () => {
    const r0 = brindle.radius + 10_000;
    const sv = { pos: { x: 0, y: r0 }, vel: { x: -400, y: 900 } };
    const [p] = predictPatches(sys, 'brindle', sv, 0, 3);
    expect(p.end).toBe('impact');
    expect(p.endUt).toBeGreaterThan(100);
    const s = elementsToState(p.elements, brindle.mu, p.endUt);
    expect(mag(s.pos)).toBeCloseTo(brindle.radius, 2);
  });

  /** Brindle orbit with the given periapsis/apoapsis altitudes, at `alt` going up or down. */
  function brindleOrbitAt(peAlt: number, apAlt: number, alt: number, outbound: boolean) {
    const rp = brindle.radius + peAlt;
    const ra = brindle.radius + apAlt;
    const el = { a: (rp + ra) / 2, e: (ra - rp) / (ra + rp), argPe: 0.3, meanAnomalyAtEpoch: 0, epoch: 0, dir: 1 as const };
    const X = anomalyAtRadius(el, brindle.radius + alt)!;
    const t = timeAtAnomaly(el, brindle.mu, outbound ? X : -X, 0);
    return { sv: elementsToState(el, brindle.mu, t), t };
  }

  it('starting inside the air, climbing out: ends when it comes back down into the air', () => {
    const { sv, t } = brindleOrbitAt(30_000, 200_000, 50_000, true);
    const [p] = predictPatches(sys, 'brindle', sv, t, 3);
    expect(p.end).toBe('atmosphere');
    const s = elementsToState(p.elements, brindle.mu, p.endUt);
    expect(mag(s.pos)).toBeCloseTo(brindle.radius + 64_000, 2);
    expect(s.pos.x * s.vel.x + s.pos.y * s.vel.y).toBeLessThan(0);
    expect(p.endUt).toBeGreaterThan(t + 0.5 * orbitPeriod(p.elements, brindle.mu));
  });

  it('starting inside the air, descending, periapsis above the datum: next fresh re-entry', () => {
    const { sv, t } = brindleOrbitAt(30_000, 200_000, 50_000, false);
    const [p] = predictPatches(sys, 'brindle', sv, t, 3);
    expect(p.end).toBe('atmosphere');
    expect(p.endUt).toBeGreaterThan(t + 0.5 * orbitPeriod(p.elements, brindle.mu));
  });

  it('starting inside the air, descending below the datum: impact', () => {
    const { sv, t } = brindleOrbitAt(-100_000, 200_000, 50_000, false);
    const [p] = predictPatches(sys, 'brindle', sv, t, 3);
    expect(p.end).toBe('impact');
    expect(p.endUt).toBeGreaterThan(t);
    expect(mag(elementsToState(p.elements, brindle.mu, p.endUt).pos)).toBeCloseTo(brindle.radius, 2);
  });

  it('an orbit entirely inside the air ends at once', () => {
    const r = brindle.radius + 40_000;
    const sv = { pos: { x: r, y: 0 }, vel: { x: 0, y: Math.sqrt(brindle.mu / r) } };
    const [p] = predictPatches(sys, 'brindle', sv, 10, 3);
    expect(p).toMatchObject({ end: 'atmosphere', startUt: 10, endUt: 10 });
  });

  it('a straight drop from rest (radial orbit) impacts without NaN', () => {
    const r0 = pip.radius + 20_000;
    const [p] = predictPatches(sys, 'pip', { pos: { x: r0, y: 0 }, vel: { x: 0, y: 0 } }, 0, 2);
    expect(p.end).toBe('impact');
    expect(Number.isFinite(p.endUt)).toBe(true);
    const s = elementsToState(p.elements, pip.mu, p.endUt);
    expect(s.pos.x).toBeCloseTo(pip.radius + terrainClearanceAltitude(pip), 2);
    expect(Math.abs(s.pos.y)).toBeLessThan(1e-6);
  });

  it('escaping Brindle: exits to Halden, and the frames join up', () => {
    const r0 = brindle.radius + 200_000;
    const v0 = 1.2 * Math.sqrt((2 * brindle.mu) / r0);
    const patches = predictPatches(sys, 'brindle', { pos: { x: r0, y: 0 }, vel: { x: 0, y: v0 } }, 0, 3);
    expect(patches[0].end).toBe('soiExit');
    expect(patches[0].nextBodyId).toBe('halden');
    expect(patches[1].bodyId).toBe('halden');
    expect(patches[1].startUt).toBe(patches[0].endUt);
    const t = patches[0].endUt;
    const inB = elementsToState(patches[0].elements, brindle.mu, t);
    expect(mag(inB.pos)).toBeCloseTo(brindle.soiRadius, 0);
    const inH = elementsToState(patches[1].elements, sys.bodies.halden.mu, t);
    const expected = convertFrame(sys, inB, 'brindle', 'halden', t);
    expect(mag({ x: inH.pos.x - expected.pos.x, y: inH.pos.y - expected.pos.y })).toBeLessThan(1);
  });

  it('a Pip fly-by exits Pip and does not bounce straight back in', () => {
    // Pip-frame hyperbola, periapsis 400 km, v_inf 300 m/s.
    const rp = 400_000;
    const vp = Math.sqrt((2 * pip.mu) / rp + 300 * 300);
    const ut = 5000;
    const patches = predictPatches(sys, 'pip', { pos: { x: rp, y: 0 }, vel: { x: 0, y: vp } }, ut, 4);
    expect(patches[0].bodyId).toBe('pip');
    expect(patches[0].end).toBe('soiExit');
    expect(patches[0].endUt).toBeGreaterThan(ut);
    const p1 = patches[1];
    expect(p1.bodyId).toBe('brindle');
    // Whatever the Brindle patch does next, it is not an immediate re-entry into Pip.
    if (p1.end === 'soiEnter') expect(p1.endUt - p1.startUt).toBeGreaterThan(1000);
    expect(p1.endUt).toBeGreaterThan(p1.startUt);
  });

  it('a hyperbola around the star never ends', () => {
    const sv = { pos: { x: -5e9, y: 0 }, vel: { x: -1e5, y: 2e4 } };
    const patches = predictPatches({ ...sys, bodies: { halden: sys.bodies.halden } }, 'halden', sv, 0, 3);
    expect(patches).toHaveLength(1);
    expect(patches[0]).toMatchObject({ bodyId: 'halden', end: 'none', endUt: Infinity });
  });
});

describe('nextSoiTransition', () => {
  /** A fast straight-ish pass through Pip's SOI at `offset` SOI-radii from Pip's centre. */
  function flyBy(offset: number, speed: number, tc: number) {
    const ps = bodyStateAt(sys, 'pip', tc);
    const u = { x: Math.cos(0.7), y: Math.sin(0.7) };
    const nrm = { x: -u.y, y: u.x };
    const sv = {
      pos: { x: ps.pos.x + offset * pip.soiRadius * nrm.x, y: ps.pos.y + offset * pip.soiRadius * nrm.y },
      vel: { x: ps.vel.x + speed * u.x, y: ps.vel.y + speed * u.y },
    };
    return stateToElements(sv, brindle.mu, tc);
  }

  it('catches a fast, grazing fly-by lasting seconds', () => {
    const tc = 40_000;
    const speed = 30_000;
    const el = flyBy(0.99, speed, tc);
    const tr = nextSoiTransition(sys, 'brindle', el, tc - 1000, tc + 1000);
    expect(tr).not.toBeNull();
    expect(tr!.kind).toBe('enter');
    expect(tr!.bodyId).toBe('pip');
    // Chord ~ 2 * sqrt(1 - 0.99^2) R ~ 0.28 R, crossed in ~18 s.
    expect(tr!.ut).toBeLessThan(tc);
    expect(tr!.ut).toBeGreaterThan(tc - 20);
    const s = elementsToState(el, brindle.mu, tr!.ut);
    const p = bodyStateAt(sys, 'pip', tr!.ut);
    expect(mag({ x: s.pos.x - p.pos.x, y: s.pos.y - p.pos.y }) / pip.soiRadius).toBeCloseTo(1, 6);
  });

  it('reports nothing for a near miss', () => {
    const tc = 40_000;
    const el = flyBy(1.01, 30_000, tc);
    expect(nextSoiTransition(sys, 'brindle', el, tc - 1000, tc + 1000)).toBeNull();
  });

  it('reports an exit when the window reaches it, and nothing when it does not', () => {
    const rp = 400_000;
    const vp = Math.sqrt((2 * pip.mu) / rp + 300 * 300);
    const el = stateToElements({ pos: { x: rp, y: 0 }, vel: { x: 0, y: vp } }, pip.mu, 0);
    const tr = nextSoiTransition(sys, 'pip', el, 0, 1e7);
    expect(tr).toMatchObject({ kind: 'exit', bodyId: 'brindle' });
    expect(mag(elementsToState(el, pip.mu, tr!.ut).pos)).toBeCloseTo(pip.soiRadius, 1);
    expect(nextSoiTransition(sys, 'pip', el, 0, tr!.ut - 1)).toBeNull();
  });

  it('re-querying at (or just around) a returned event time gives the same event', () => {
    // SOI exit from Pip.
    const rp = 400_000;
    const vp = Math.sqrt((2 * pip.mu) / rp + 300 * 300);
    const el = stateToElements({ pos: { x: rp, y: 0 }, vel: { x: 0, y: vp } }, pip.mu, 0);
    const tExit = soiExitTime(el, pip.mu, pip.soiRadius, 0);
    for (const dt of [0, 1e-6, -1e-6]) {
      expect(Math.abs(soiExitTime(el, pip.mu, pip.soiRadius, tExit + dt) - tExit)).toBeLessThan(1e-5);
    }
    // Atmosphere descent on an ellipse.
    const ra = brindle.radius + 300_000;
    const rpe = brindle.radius + 20_000;
    const eel = { a: (ra + rpe) / 2, e: (ra - rpe) / (ra + rpe), argPe: 1, meanAnomalyAtEpoch: 0.5, epoch: 0, dir: -1 as const };
    const top = brindle.radius + 64_000;
    const tDown = descentTime(eel, brindle.mu, top, 0);
    for (const dt of [0, 1e-6, -1e-6]) {
      expect(Math.abs(descentTime(eel, brindle.mu, top, tDown + dt) - tDown)).toBeLessThan(1e-5);
    }
    // SOI entry into Pip (transfer fixture).
    const { ut, sv } = fixtureVessel('transfer');
    const tel = stateToElements(sv, brindle.mu, ut);
    const tr = nextSoiTransition(sys, 'brindle', tel, ut, ut + 30_000)!;
    for (const dt of [0, 1e-6, -1e-6]) {
      const again = nextSoiTransition(sys, 'brindle', tel, tr.ut + dt, tr.ut + 30_000)!;
      expect(again.kind).toBe('enter');
      expect(Math.abs(again.ut - tr.ut)).toBeLessThan(1e-5);
    }
  });

  it('enters immediately when it starts inside a child SOI heading in', () => {
    const t = 100;
    const ps = bodyStateAt(sys, 'pip', t);
    const sv = {
      pos: { x: ps.pos.x + 0.5 * pip.soiRadius, y: ps.pos.y },
      vel: { x: ps.vel.x - 500, y: ps.vel.y },
    };
    const el = stateToElements(sv, brindle.mu, t);
    expect(nextSoiTransition(sys, 'brindle', el, t, t + 1000)).toMatchObject({ ut: t, kind: 'enter', bodyId: 'pip' });
  });
});
