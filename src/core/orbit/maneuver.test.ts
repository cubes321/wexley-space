import { describe, expect, it } from 'vitest';
import { loadFixture } from '../../app/fixtures';
import { PART_CATALOGUE } from '../../data/parts';
import { HALDEN_SYSTEM } from '../../data/system';
import type { ManeuverNode, StateVector } from '../types';
import { G0 } from '../types';
import { apoapsisRadius, elementsToState, orbitPeriod, periapsisRadius, stateToElements } from './conic';
import { bodyStateAt } from './frames';
import {
  burnTime,
  burnVectorIn,
  closestApproach,
  componentsIn,
  nodeBurnVector,
  nodeDeltaV,
  nodeTiming,
  orbitFrame,
  predictWithNodes,
  truncatePatches,
  vesselPropulsion,
} from './maneuver';
import { predictPatches } from './patches';

const sys = HALDEN_SYSTEM;
const brindle = sys.bodies.brindle;
const pip = sys.bodies.pip;
const mag = (v: { x: number; y: number }) => Math.hypot(v.x, v.y);
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const node = (ut: number, prograde: number, radial = 0, id = 'n'): ManeuverNode => ({ id, ut, prograde, radial });

function orbitFixture() {
  const state = loadFixture('orbit', sys, PART_CATALOGUE);
  const v = state.vessels[0];
  return { state, v, ut: state.ut, sv: { pos: v.pos, vel: v.vel } as StateVector };
}

/**
 * Hohmann arithmetic from the 80 km circular orbit to Pip's orbit: when to burn so the vessel
 * reaches apoapsis just as Pip gets there, and how hard.
 */
function hohmannToPip(ut0: number, sv: StateVector) {
  const r1 = mag(sv.pos);
  const r2 = pip.orbit!.a;
  const a = (r1 + r2) / 2;
  const dv = Math.sqrt(brindle.mu * (2 / r1 - 1 / a)) - Math.sqrt(brindle.mu / r1);
  const transfer = Math.PI * Math.sqrt((a * a * a) / brindle.mu);
  const el = stateToElements(sv, brindle.mu, ut0);
  const angleOf = (p: { x: number; y: number }) => Math.atan2(p.y, p.x);
  // Phase error: where Pip will be at arrival minus where apoapsis (opposite the burn) is.
  const err = (t: number) =>
    wrap(angleOf(bodyStateAt(sys, 'pip', t + transfer).pos) - (angleOf(elementsToState(el, brindle.mu, t).pos) + Math.PI));
  const period = orbitPeriod(el, brindle.mu);
  let t = ut0 + 1;
  // The vessel gains on Pip by 2 pi per synodic period; scan a few orbits for a sign change.
  for (let k = 0; k < 4000; k++) {
    const t2 = t + period / 100;
    const e1 = err(t);
    const e2 = err(t2);
    if (Math.sign(e1) !== Math.sign(e2) && Math.abs(e1 - e2) < 1) {
      let lo = t;
      let hi = t2;
      for (let i = 0; i < 60; i++) {
        const mid = (lo + hi) / 2;
        if (Math.sign(err(mid)) === Math.sign(err(lo))) lo = mid;
        else hi = mid;
      }
      return { ut: (lo + hi) / 2, dv, rAp: r2 };
    }
    t = t2;
  }
  throw new Error('no Hohmann window found');
}

describe('node frame', () => {
  it('on a circular orbit prograde is the velocity and radial is straight out', () => {
    const { sv } = orbitFixture();
    const f = orbitFrame(sv);
    expect(f.prograde.x).toBeCloseTo(-1, 12);
    expect(f.prograde.y).toBeCloseTo(0, 12);
    expect(f.radial.x).toBeCloseTo(0, 12);
    expect(f.radial.y).toBeCloseTo(1, 12);
  });

  it('is orthonormal on an eccentric orbit, with radial on the outward side, for both directions', () => {
    for (const dir of [1, -1]) {
      const sv = { pos: { x: 7e5, y: 2e5 }, vel: { x: -1200 * dir, y: 2600 * dir } };
      const f = orbitFrame(sv);
      expect(mag(f.prograde)).toBeCloseTo(1, 12);
      expect(mag(f.radial)).toBeCloseTo(1, 12);
      expect(f.prograde.x * f.radial.x + f.prograde.y * f.radial.y).toBeCloseTo(0, 12);
      expect(f.radial.x * sv.pos.x + f.radial.y * sv.pos.y).toBeGreaterThan(0);
      const back = componentsIn(f, burnVectorIn(f, { prograde: 12, radial: -5 }));
      expect(back.prograde).toBeCloseTo(12, 10);
      expect(back.radial).toBeCloseTo(-5, 10);
      expect(mag(burnVectorIn(f, { prograde: 3, radial: 4 }))).toBeCloseTo(5, 10);
    }
  });

  it('the burn vector of a node ahead is the frame where the vessel will be then', () => {
    const { sv, ut } = orbitFixture();
    const period = orbitPeriod(stateToElements(sv, brindle.mu, ut), brindle.mu);
    // A quarter orbit on (counter-clockwise from the top), prograde points straight down.
    const b = nodeBurnVector(sv, brindle.mu, ut, node(ut + period / 4, 100));
    expect(b.x).toBeCloseTo(0, 6);
    expect(b.y).toBeCloseTo(-100, 6);
    expect(nodeDeltaV(node(0, 3, -4))).toBe(5);
  });
});

describe('predictWithNodes', () => {
  it('a prograde node on the 80 km orbit raises the apoapsis by what vis-viva gives', () => {
    const { sv, ut } = orbitFixture();
    const tNode = ut + 300;
    const dv = 250;
    const plan = predictWithNodes(sys, 'brindle', sv, ut, [node(tNode, dv)], 4);
    expect(plan.after).toHaveLength(1);
    const after = plan.after[0];
    expect(after.applyUt).toBe(tNode);
    expect(after.bodyId).toBe('brindle');
    const el = after.patches[0].elements;
    const r = mag(sv.pos); // circular: same radius everywhere
    const v = Math.sqrt(brindle.mu / r) + dv;
    const a = 1 / (2 / r - (v * v) / brindle.mu);
    expect(Math.abs(apoapsisRadius(el) - (2 * a - r)) / (2 * a - r)).toBeLessThan(1e-9);
    expect(Math.abs(periapsisRadius(el) - r) / r).toBeLessThan(1e-9);
    // The burn point becomes the periapsis.
    const pe = elementsToState(el, brindle.mu, tNode).pos;
    expect(mag(pe)).toBeCloseTo(r, 3);
    // Before: the current orbit, cut at the node.
    expect(plan.before).toHaveLength(1);
    expect(plan.before[0].endUt).toBe(tNode);
    expect(plan.before[0].end).toBe('none');
    expect(plan.current[0].endUt).toBe(Infinity);
  });

  it('a node sized and timed by Hohmann arithmetic from the orbit fixture meets Pip', () => {
    const { sv, ut } = orbitFixture();
    const h = hohmannToPip(ut, sv);
    // Without the burn: no encounter.
    expect(predictPatches(sys, 'brindle', sv, ut, 4).some((p) => p.end === 'soiEnter')).toBe(false);
    const plan = predictWithNodes(sys, 'brindle', sv, ut, [node(h.ut, h.dv)], 4);
    const patches = plan.after[0].patches;
    expect(patches[0].end).toBe('soiEnter');
    expect(patches[0].nextBodyId).toBe('pip');
    expect(patches[1].bodyId).toBe('pip');
    expect(Math.abs(apoapsisRadius(patches[0].elements) - h.rAp) / h.rAp).toBeLessThan(1e-6);
  });

  it('a later node is applied on the trajectory the earlier one leaves (circularise at apoapsis)', () => {
    const { sv, ut } = orbitFixture();
    const t1 = ut + 100;
    const plan1 = predictWithNodes(sys, 'brindle', sv, ut, [node(t1, 200, 0, 'a')], 4);
    const el = plan1.after[0].patches[0].elements;
    const tAp = t1 + orbitPeriod(el, brindle.mu) / 2;
    const rAp = apoapsisRadius(el);
    const vAp = mag(elementsToState(el, brindle.mu, tAp).vel);
    const circ = Math.sqrt(brindle.mu / rAp) - vAp;
    // Given out of order: they are sorted.
    const plan = predictWithNodes(sys, 'brindle', sv, ut, [node(tAp, circ, 0, 'b'), node(t1, 200, 0, 'a')], 4);
    expect(plan.after.map((a) => a.node.id)).toEqual(['a', 'b']);
    expect(plan.after[1].fromPatch).toBe(0);
    const final = plan.after[1].patches[0].elements;
    expect(final.e).toBeLessThan(1e-6);
    expect(Math.abs(final.a - rAp) / rAp).toBeLessThan(1e-6);
  });

  it('a node after the trajectory hits the atmosphere is unreachable, and so is every later one', () => {
    const { sv, ut } = orbitFixture();
    // A deorbit burn, then two nodes long after the vessel has come down.
    const plan = predictWithNodes(
      sys,
      'brindle',
      sv,
      ut,
      [node(ut + 10, -300, 0, 'down'), node(ut + 50_000, 10, 0, 'late'), node(ut + 60_000, 10, 0, 'later')],
      4,
    );
    expect(plan.after.map((a) => a.node.id)).toEqual(['down']);
    expect(plan.after[0].patches[0].end).toBe('atmosphere');
    expect(plan.unreachable).toEqual(['late', 'later']);
  });

  it('a node in the past is applied now, with its frame still at its own time', () => {
    const { sv, ut } = orbitFixture();
    const past = node(ut - 50, 100);
    const plan = predictWithNodes(sys, 'brindle', sv, ut, [past], 4);
    expect(plan.after[0].applyUt).toBe(ut);
    const b = nodeBurnVector(sv, brindle.mu, ut, past);
    expect(plan.after[0].burn.x).toBeCloseTo(b.x, 9);
    expect(plan.after[0].burn.y).toBeCloseTo(b.y, 9);
  });

  it('with no nodes it is exactly predictPatches', () => {
    const { sv, ut } = orbitFixture();
    const plan = predictWithNodes(sys, 'brindle', sv, ut, [], 4);
    expect(plan.before).toEqual(predictPatches(sys, 'brindle', sv, ut, 4));
    expect(plan.after).toEqual([]);
  });
});

describe('truncatePatches', () => {
  it('keeps whole patches before the cut and ends the one containing it', () => {
    const p = [
      { bodyId: 'brindle', elements: { a: 1, e: 0, argPe: 0, meanAnomalyAtEpoch: 0, epoch: 0, dir: 1 as const }, startUt: 0, endUt: 10, end: 'soiEnter' as const, nextBodyId: 'pip' },
      { bodyId: 'pip', elements: { a: 1, e: 0, argPe: 0, meanAnomalyAtEpoch: 0, epoch: 0, dir: 1 as const }, startUt: 10, endUt: 20, end: 'soiExit' as const, nextBodyId: 'brindle' },
    ];
    const t = truncatePatches(p, 15);
    expect(t).toHaveLength(2);
    expect(t[0]).toBe(p[0]);
    expect(t[1]).toMatchObject({ endUt: 15, end: 'none', nextBodyId: null });
  });
});

describe('burn time', () => {
  it('follows the rocket equation for the orbit fixture second stage', () => {
    const { v } = orbitFixture();
    const prop = vesselPropulsion(v, PART_CATALOGUE)!;
    expect(prop.thrust).toBe(200_000);
    expect(prop.isp).toBeCloseTo(320, 9);
    expect(prop.mass).toBe(800 + 100 + 250 + 1000 + 600);
    const t = burnTime(500, prop)!;
    const m1 = prop.mass * Math.exp(-500 / (320 * G0));
    expect(t).toBeCloseTo(((prop.mass - m1) * 320 * G0) / 200_000, 9);
    expect(burnTime(0, prop)).toBe(0);
    const timing = nodeTiming(node(1000, 300, 400), prop);
    expect(timing.deltaV).toBe(500);
    expect(timing.burnStartUt).toBeCloseTo(1000 - t / 2, 9);
  });

  it('is unknown with no lit engine, and the burn then starts at the node', () => {
    const { v } = orbitFixture();
    v.parts.find((p) => p.id === 'engine-u')!.active = false;
    expect(vesselPropulsion(v, PART_CATALOGUE)).toBeNull();
    expect(burnTime(100, null)).toBeNull();
    expect(nodeTiming(node(50, 10), null).burnStartUt).toBe(50);
    v.parts.find((p) => p.id === 'engine-u')!.active = true;
    v.parts.find((p) => p.id === 'tank-u')!.resources.liquid = 0;
    expect(vesselPropulsion(v, PART_CATALOGUE)).toBeNull();
  });
});

describe('closestApproach', () => {
  it('finds a near miss of Pip when the transfer burn is a little short', () => {
    const { sv, ut } = orbitFixture();
    const h = hohmannToPip(ut, sv);
    const plan = predictWithNodes(sys, 'brindle', sv, ut, [node(h.ut, h.dv - 25)], 4);
    const patches = plan.after[0].patches;
    expect(patches.some((p) => p.end === 'soiEnter')).toBe(false);
    const ca = closestApproach(sys, patches, 'pip', h.ut)!;
    expect(ca).not.toBeNull();
    expect(ca.distance).toBeGreaterThan(pip.soiRadius);
    expect(ca.distance).toBeLessThan(pip.orbit!.a);
    // A local minimum: a little before and after is further away.
    const el = patches[0].elements;
    const d = (t: number) => {
      const s = elementsToState(el, brindle.mu, t).pos;
      const q = bodyStateAt(sys, 'pip', t).pos;
      return Math.hypot(s.x - q.x, s.y - q.y);
    };
    expect(d(ca.ut)).toBeCloseTo(ca.distance, 0);
    expect(d(ca.ut - 60)).toBeGreaterThan(ca.distance);
    expect(d(ca.ut + 60)).toBeGreaterThan(ca.distance);
  });

  it('ignores patches around the target or a body it orbits', () => {
    const { sv, ut } = orbitFixture();
    const patches = predictPatches(sys, 'brindle', sv, ut, 4);
    expect(closestApproach(sys, patches, 'brindle', ut)).toBeNull();
    expect(closestApproach(sys, patches, 'halden', ut)).toBeNull();
    expect(closestApproach(sys, patches, 'nowhere', ut)).toBeNull();
  });
});
