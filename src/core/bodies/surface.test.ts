import { describe, expect, it } from 'vitest';
import { HALDEN_SYSTEM, LAUNCH_SITE_ANGLE } from '../../data/system';
import type { BodyDef, TerrainDef } from '../types';
import { airDensity, airPressure } from './atmosphere';
import {
  bodyRotationAngle,
  heightAboveTerrain,
  surfaceAngleAt,
  surfacePoint,
  terrainHeight,
} from './surface';

const brindle = HALDEN_SYSTEM.bodies.brindle;

describe('terrain', () => {
  it('stays within [0, maxHeight] and is periodic', () => {
    for (let i = 0; i < 2000; i++) {
      const a = (i / 2000) * 2 * Math.PI;
      const h = terrainHeight(brindle, a);
      expect(h).toBeGreaterThanOrEqual(0);
      expect(h).toBeLessThanOrEqual(brindle.terrain!.maxHeight);
    }
    expect(terrainHeight(brindle, 1.234)).toBeCloseTo(terrainHeight(brindle, 1.234 + 2 * Math.PI), 6);
  });

  it('is deterministic', () => {
    expect(terrainHeight(brindle, 0.5)).toBe(terrainHeight(brindle, 0.5));
  });

  it('is level across the launch site', () => {
    const half = brindle.terrain!.flatSites[0].halfWidth;
    const centre = terrainHeight(brindle, LAUNCH_SITE_ANGLE);
    expect(terrainHeight(brindle, LAUNCH_SITE_ANGLE + half * 0.9)).toBe(centre);
    expect(terrainHeight(brindle, LAUNCH_SITE_ANGLE - half * 0.9)).toBe(centre);
  });

  it('has gentle slopes (under 15%)', () => {
    const step = 20 / brindle.radius; // 20 m of ground
    let worst = 0;
    for (let i = 0; i < 20000; i++) {
      const a = i * 0.000314;
      worst = Math.max(worst, Math.abs(terrainHeight(brindle, a + step) - terrainHeight(brindle, a)) / 20);
    }
    expect(worst).toBeLessThan(0.15);
  });
});

describe('craters and terraces on TerrainDef (Wave 4)', () => {
  // Plain TerrainDef values, no TerrainDetail cast: the fields live in types.ts now.
  const withTerrain = (id: string, terrain: TerrainDef): BodyDef => ({ ...brindle, id, terrain });
  const base: TerrainDef = { ...brindle.terrain!, flatSites: [] };

  it('craters and terraces change the terrain and keep it within [0, maxHeight]', () => {
    const plain = withTerrain('w4-plain', base);
    const cratered = withTerrain('w4-craters', { ...base, craters: { count: 60, minRadius: 2_000, maxRadius: 20_000, depth: 0.08 } });
    const terraced = withTerrain('w4-terraces', { ...base, terraces: 4 });
    let craterDiff = 0;
    let terraceDiff = 0;
    for (let i = 0; i < 2000; i++) {
      const a = (i / 2000) * 2 * Math.PI;
      craterDiff = Math.max(craterDiff, Math.abs(terrainHeight(cratered, a) - terrainHeight(plain, a)));
      terraceDiff = Math.max(terraceDiff, Math.abs(terrainHeight(terraced, a) - terrainHeight(plain, a)));
      for (const b of [cratered, terraced]) {
        expect(terrainHeight(b, a)).toBeGreaterThanOrEqual(0);
        expect(terrainHeight(b, a)).toBeLessThanOrEqual(base.maxHeight);
      }
    }
    expect(craterDiff).toBeGreaterThan(10);
    expect(terraceDiff).toBeGreaterThan(10);
  });
});

describe('rotation', () => {
  it('turns once per rotation period', () => {
    expect(bodyRotationAngle(brindle, brindle.rotationPeriod) - bodyRotationAngle(brindle, 0)).toBeCloseTo(
      2 * Math.PI,
      12,
    );
  });

  it('surfacePoint and surfaceAngleAt are inverses, and the point co-rotates', () => {
    const ut = 5000;
    const sv = surfacePoint(brindle, 0.7, ut, 1234);
    expect(surfaceAngleAt(brindle, sv.pos, ut)).toBeCloseTo(0.7, 10);
    expect(Math.hypot(sv.pos.x, sv.pos.y)).toBeCloseTo(brindle.radius + 1234, 6);
    // Equatorial speed = 2*PI*r / period, about 186 m/s on Brindle.
    const speed = Math.hypot(sv.vel.x, sv.vel.y);
    expect(speed).toBeCloseTo((2 * Math.PI * (brindle.radius + 1234)) / brindle.rotationPeriod, 6);
    // Counter-clockwise: velocity is 90 degrees ahead of position.
    expect(sv.pos.x * sv.vel.y - sv.pos.y * sv.vel.x).toBeGreaterThan(0);
  });

  it('heightAboveTerrain is zero for a point on the ground', () => {
    const ut = 123;
    const sv = surfacePoint(brindle, 2.1, ut, terrainHeight(brindle, 2.1));
    expect(heightAboveTerrain(brindle, sv.pos, ut)).toBeCloseTo(0, 5);
  });
});

describe('atmosphere', () => {
  it('is 1 atm at sea level, thins with height, and stops at the cut-off', () => {
    expect(airPressure(brindle, 0)).toBe(1);
    expect(airDensity(brindle, 0)).toBe(1.225);
    expect(airDensity(brindle, 10_000)).toBeLessThan(airDensity(brindle, 5_000));
    expect(airDensity(brindle, brindle.atmosphere!.height)).toBe(0);
    expect(airDensity(HALDEN_SYSTEM.bodies.pip, 0)).toBe(0);
  });
});
