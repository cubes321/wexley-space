import { describe, expect, it } from 'vitest';
import { ALL_PARTS, PART_CATALOGUE, STARTER_PARTS } from './index';
import { WAVE1_PARTS } from './catalogue2';

const EPS = 1e-9;

describe('parts catalogue', () => {
  it('has unique ids that match their catalogue keys', () => {
    const ids = ALL_PARTS.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const p of ALL_PARTS) expect(PART_CATALOGUE[p.id]).toBe(p);
    expect(ALL_PARTS.length).toBeGreaterThanOrEqual(16);
  });

  it('keeps the six starter parts and their numbers', () => {
    expect(STARTER_PARTS.map((p) => p.id)).toEqual([
      'pod-s', 'chute-s', 'tank-s-2000', 'engine-s-liquid', 'decoupler-s', 'fin-s',
    ]);
    const c = PART_CATALOGUE;
    expect(c['pod-s'].dryMass).toBe(800);
    expect(c['chute-s'].dryMass).toBe(100);
    expect(c['tank-s-2000'].dryMass).toBe(250);
    expect(c['tank-s-2000'].resources.liquid).toBe(2000);
    expect(c['engine-s-liquid'].dryMass).toBe(600);
    expect(c['engine-s-liquid'].engine).toMatchObject({ thrustVac: 200_000, ispVac: 320, ispSL: 270 });
    expect(c['decoupler-s'].dryMass).toBe(80);
    expect(c['fin-s'].dryMass).toBe(30);
  });

  it('includes the parts the S4 brief asks for', () => {
    const cats = WAVE1_PARTS.map((p) => p.category);
    expect(cats.filter((c) => c === 'command').length).toBeGreaterThanOrEqual(2);
    expect(cats).toContain('landing');
    expect(cats).toContain('structural');
    expect(WAVE1_PARTS.some((p) => p.engine?.propellant === 'solid' && p.radialAttachable)).toBe(true);
    expect(WAVE1_PARTS.some((p) => p.decoupler && p.radialAttachable && p.acceptsRadial)).toBe(true);
    expect(WAVE1_PARTS.some((p) => p.reactionWheel && p.category === 'utility')).toBe(true);
  });

  describe.each(ALL_PARTS.map((p) => [p.id, p] as const))('%s', (_id, def) => {
    it('has sane basic data', () => {
      expect(def.name.length).toBeGreaterThan(3);
      expect(def.description.length).toBeGreaterThan(10);
      expect(def.dryMass).toBeGreaterThan(0);
      expect(def.size.w).toBeGreaterThan(0);
      expect(def.size.h).toBeGreaterThan(0);
      expect(def.crashTolerance).toBeGreaterThan(0);
      expect(def.cdA).toBeGreaterThan(0);
      for (const v of Object.values(def.resources)) expect(v).toBeGreaterThan(0);
    });

    it('keeps nodes and picture inside its box', () => {
      const hw = def.size.w / 2 + EPS;
      const hh = def.size.h / 2 + EPS;
      for (const n of def.attachNodes) {
        expect(Math.abs(n.pos.x)).toBeLessThanOrEqual(hw);
        expect(Math.abs(n.pos.y)).toBeLessThanOrEqual(hh);
      }
      const nodeIds = def.attachNodes.map((n) => n.id);
      expect(new Set(nodeIds).size).toBe(nodeIds.length);
      expect(def.shape.polys.length).toBeGreaterThan(0);
      for (const poly of def.shape.polys) {
        expect(poly.points.length % 2).toBe(0);
        expect(poly.points.length).toBeGreaterThanOrEqual(6);
        for (let i = 0; i < poly.points.length; i += 2) {
          expect(Math.abs(poly.points[i])).toBeLessThanOrEqual(hw);
          expect(Math.abs(poly.points[i + 1])).toBeLessThanOrEqual(hh);
        }
      }
    });

    it('gives every stack node a size (S9)', () => {
      for (const n of def.attachNodes) expect(['S', 'M']).toContain(n.size);
    });

    it('has a usable landing-leg spec if it is a leg (S9)', () => {
      const leg = def.landingLeg;
      if (!leg) return;
      expect(def.category).toBe('landing');
      expect(leg.maxTouchdownSpeed).toBeGreaterThan(def.crashTolerance);
      expect(leg.deployTime).toBeGreaterThan(0);
      expect(leg.strutPolys).toBeGreaterThanOrEqual(1);
      expect(leg.strutPolys).toBeLessThan(def.shape.polys.length);
    });

    it('can be attached somehow', () => {
      if (def.category === 'command') {
        expect(def.attachNodes.length).toBeGreaterThan(0);
        expect(def.radialAttachable).toBe(false);
      } else {
        expect(def.attachNodes.length > 0 || def.radialAttachable).toBe(true);
      }
    });

    it('has consistent engine, decoupler and parachute fields', () => {
      const e = def.engine;
      if (e) {
        expect(def.category).toBe('engine');
        expect(e.thrustVac).toBeGreaterThan(0);
        expect(e.ispVac).toBeGreaterThan(0);
        expect(e.ispSL).toBeGreaterThan(0);
        expect(e.ispSL).toBeLessThanOrEqual(e.ispVac);
        expect(e.gimbal).toBeGreaterThanOrEqual(0);
        expect(e.gimbal).toBeLessThan(0.2);
        if (e.propellant === 'solid') {
          expect(e.throttleable).toBe(false);
          expect(def.resources.solid).toBeGreaterThan(0);
        } else {
          expect(def.resources.solid ?? 0).toBe(0);
        }
      }
      if (def.decoupler) {
        expect(def.category).toBe('decoupler');
        expect(def.decoupler.ejectionImpulse).toBeGreaterThan(0);
      }
      if (def.parachute) {
        expect(def.parachute.deployedCdA).toBeGreaterThan(def.cdA);
        expect(def.parachute.maxSafeSpeed).toBeGreaterThan(0);
      }
      if (def.reactionWheel) expect(def.reactionWheel.torque).toBeGreaterThan(0);
      expect(!!def.engine && !!def.decoupler).toBe(false);
    });
  });
});
