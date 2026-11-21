import { describe, expect, it } from 'vitest';
import { HALDEN_SYSTEM } from '../../data/system';
import type { StarSystem } from '../types';
import { bodyAbsoluteState, bodyStateAt, childBodies, convertFrame } from './frames';

const sys = HALDEN_SYSTEM;
const speed = (v: { x: number; y: number }) => Math.hypot(v.x, v.y);

describe('bodyStateAt', () => {
  it('is zero for the root star', () => {
    const s = bodyStateAt(sys, 'halden', 1e6);
    expect([s.pos.x, s.pos.y, s.vel.x, s.vel.y]).toEqual([0, 0, 0, 0]);
  });

  it('puts circular bodies at their orbit radius with circular speed', () => {
    for (const id of ['brindle', 'pip']) {
      const b = sys.bodies[id];
      const parentMu = sys.bodies[b.parent!].mu;
      const a = b.orbit!.a;
      for (const t of [0, 12_345, 9.9e6]) {
        const s = bodyStateAt(sys, id, t);
        expect(speed(s.pos) / a).toBeCloseTo(1, 12);
        expect(speed(s.vel) / Math.sqrt(parentMu / a)).toBeCloseTo(1, 12);
      }
    }
  });

  it('starts circular bodies at their mean-anomaly phase', () => {
    const s = bodyStateAt(sys, 'pip', 0);
    expect(s.pos.x).toBeCloseTo(11_000_000, 3);
    expect(s.pos.y).toBeCloseTo(0, 3);
    expect(s.vel.y).toBeGreaterThan(0); // counter-clockwise
  });
});

describe('bodyAbsoluteState', () => {
  it('is continuous: position changes by velocity * dt', () => {
    for (const id of ['brindle', 'pip']) {
      for (const t of [0, 5000, 3.3e6]) {
        const dt = 0.01;
        const a = bodyAbsoluteState(sys, id, t);
        const b = bodyAbsoluteState(sys, id, t + dt);
        const predicted = { x: a.pos.x + a.vel.x * dt, y: a.pos.y + a.vel.y * dt };
        expect(Math.hypot(b.pos.x - predicted.x, b.pos.y - predicted.y)).toBeLessThan(1e-3);
      }
    }
  });

  it("speed matches circular speed (Brindle) and Pip = Brindle's state + its own", () => {
    const t = 77_777;
    const br = bodyAbsoluteState(sys, 'brindle', t);
    expect(speed(br.vel)).toBeCloseTo(Math.sqrt(sys.bodies.halden.mu / sys.bodies.brindle.orbit!.a), 6);
    const pipAbs = bodyAbsoluteState(sys, 'pip', t);
    const pipRel = bodyStateAt(sys, 'pip', t);
    expect(pipAbs.pos.x).toBeCloseTo(br.pos.x + pipRel.pos.x, 3);
    expect(pipAbs.vel.y).toBeCloseTo(br.vel.y + pipRel.vel.y, 9);
  });

  it('handles an eccentric body orbit', () => {
    const ecc: StarSystem = {
      ...sys,
      bodies: {
        ...sys.bodies,
        pip: {
          ...sys.bodies.pip,
          orbit: { a: 11e6, e: 0.4, argPe: 1, meanAnomalyAtEpoch: 0.3, epoch: 0, dir: 1 },
        },
      },
    };
    const mu = sys.bodies.brindle.mu;
    for (const t of [0, 10_000, 50_000]) {
      const s = bodyStateAt(ecc, 'pip', t);
      const r = speed(s.pos);
      expect(r).toBeGreaterThanOrEqual(11e6 * 0.6 - 1e-3);
      expect(r).toBeLessThanOrEqual(11e6 * 1.4 + 1e-3);
      // vis-viva
      expect(speed(s.vel) ** 2).toBeCloseTo(mu * (2 / r - 1 / 11e6), 3);
    }
  });
});

describe('convertFrame', () => {
  it('round-trips between frames', () => {
    const sv = { pos: { x: 1.2e6, y: -3e5 }, vel: { x: 120, y: 800 } };
    for (const [from, to] of [
      ['pip', 'brindle'],
      ['brindle', 'pip'],
      ['pip', 'halden'],
      ['halden', 'pip'],
      ['brindle', 'brindle'],
    ]) {
      const there = convertFrame(sys, sv, from, to, 4321);
      const back = convertFrame(sys, there, to, from, 4321);
      expect(back.pos.x).toBeCloseTo(sv.pos.x, 4);
      expect(back.pos.y).toBeCloseTo(sv.pos.y, 4);
      expect(back.vel.x).toBeCloseTo(sv.vel.x, 9);
    }
  });

  it("puts a body's own centre at the body's state in its parent's frame", () => {
    const zero = { pos: { x: 0, y: 0 }, vel: { x: 0, y: 0 } };
    const p = convertFrame(sys, zero, 'pip', 'brindle', 999);
    const s = bodyStateAt(sys, 'pip', 999);
    expect(p).toEqual(s);
    // And Pip's centre seen from Halden = Pip's absolute state.
    const abs = convertFrame(sys, zero, 'pip', 'halden', 999);
    const a = bodyAbsoluteState(sys, 'pip', 999);
    expect(abs.pos.x).toBeCloseTo(a.pos.x, 3);
    expect(abs.vel.y).toBeCloseTo(a.vel.y, 9);
  });

  it('keeps moon <-> planet conversions precise (no detour through star coordinates)', () => {
    const sv = { pos: { x: 0.001, y: 0 }, vel: { x: 0, y: 0 } };
    const there = convertFrame(sys, sv, 'pip', 'brindle', 0);
    expect(there.pos.x - 11_000_000).toBeCloseTo(0.001, 8);
  });
});

describe('childBodies', () => {
  it('lists direct children only', () => {
    expect(childBodies(sys, 'halden').map((b) => b.id)).toEqual(['bombast', 'brindle', 'cinder', 'hush', 'ochre', 'veil']);
    expect(childBodies(sys, 'brindle').map((b) => b.id)).toEqual(['morrow', 'pip']);
    expect(childBodies(sys, 'pip')).toEqual([]);
  });
});
