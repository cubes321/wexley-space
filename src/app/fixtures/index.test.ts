import { describe, expect, it } from 'vitest';
import { heightAboveTerrain, terrainClearanceAltitude } from '../../core/bodies/surface';
import { NEUTRAL_INPUT, PHYSICS_DT } from '../../core/types';
import { createWorld } from '../../core/world';
import { PART_CATALOGUE } from '../../data/parts';
import { HALDEN_SYSTEM } from '../../data/system';
import { FIXTURE_NAMES, loadFixture } from './index';

const sys = HALDEN_SYSTEM;

describe('fixtures', () => {
  it('include the Milestone 1 three and the Wave 3 ones from the brief', () => {
    for (const name of ['pad', 'orbit', 'transfer', 'pip-orbit', 'pip-landed', 'bombast-orbit', 'ochre-orbit']) {
      expect(FIXTURE_NAMES).toContain(name);
    }
  });

  it('keep the Milestone 1 orbit fixture exactly as it was', () => {
    const s = loadFixture('orbit', sys, PART_CATALOGUE);
    const v = s.vessels[0];
    const r = 640_000 + 80_000;
    expect(s.ut).toBe(600);
    expect(v.parentBodyId).toBe('brindle');
    expect(v.pos).toEqual({ x: 0, y: r });
    expect(v.vel).toEqual({ x: -Math.sqrt(sys.bodies.brindle.mu / r), y: 0 });
    expect(v.orbit).toEqual({ a: r, e: 0, argPe: 0, meanAnomalyAtEpoch: Math.PI / 2, epoch: 600, dir: 1 });
  });

  for (const name of FIXTURE_NAMES.filter((n) => n.endsWith('-orbit'))) {
    it(`${name}: a circular orbit above the rails floor, inside the SOI`, () => {
      const s = loadFixture(name, sys, PART_CATALOGUE);
      const v = s.vessels.find((x) => x.id === s.activeVesselId)!;
      const body = sys.bodies[v.parentBodyId];
      expect(name.startsWith(body.id)).toBe(true);
      const r = Math.hypot(v.pos.x, v.pos.y);
      const floor = Math.max(body.atmosphere?.height ?? 0, terrainClearanceAltitude(body));
      expect(r - body.radius).toBeGreaterThan(floor);
      expect(r).toBeLessThan(body.soiRadius);
      expect(Math.hypot(v.vel.x, v.vel.y)).toBeCloseTo(Math.sqrt(body.mu / r), 6);
      expect(v.situation).toBe('rails');
      expect(v.orbit!.a).toBeCloseTo(r, 6);

      // It stays put on rails for a while: no SOI change, no removal.
      const w = createWorld(sys, PART_CATALOGUE, s);
      for (let i = 0; i < 120; i++) w.step(PHYSICS_DT, NEUTRAL_INPUT);
      const after = w.state.vessels.find((x) => x.id === v.id)!;
      expect(after).toBeDefined();
      expect(after.parentBodyId).toBe(body.id);
      expect(Math.hypot(after.pos.x, after.pos.y)).toBeCloseTo(r, -1);
    });
  }

  for (const name of FIXTURE_NAMES.filter((n) => n.endsWith('-landed'))) {
    it(`${name}: standing on the ground and staying there`, () => {
      const s = loadFixture(name, sys, PART_CATALOGUE);
      const v = s.vessels[0];
      const body = sys.bodies[v.parentBodyId];
      expect(name.startsWith(body.id)).toBe(true);
      expect(v.situation).toBe('landed');
      expect(heightAboveTerrain(body, v.pos, s.ut)).toBeGreaterThan(0);
      expect(heightAboveTerrain(body, v.pos, s.ut)).toBeLessThan(10);
      const w = createWorld(sys, PART_CATALOGUE, s);
      for (let i = 0; i < 120; i++) w.step(PHYSICS_DT, NEUTRAL_INPUT);
      expect(w.state.vessels.find((x) => x.id === v.id)?.situation).toBe('landed');
    });
  }
});
