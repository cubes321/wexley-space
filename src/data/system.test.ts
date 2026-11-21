import { describe, expect, it } from 'vitest';
import { terrainClearanceAltitude, terrainHeight } from '../core/bodies/surface';
import { bodyAbsoluteState, bodyStateAt, childBodies } from '../core/orbit';
import type { BodyDef } from '../core/types';
import { HALDEN_SYSTEM, LAUNCH_SITE_ANGLE } from './system';

const sys = HALDEN_SYSTEM;
const bodies = Object.values(sys.bodies);
const nonRoot = bodies.filter((b) => b.parent !== null);
const parentOf = (b: BodyDef): BodyDef => sys.bodies[b.parent!];
const apoapsis = (b: BodyDef): number => b.orbit!.a * (1 + b.orbit!.e);
const periapsis = (b: BodyDef): number => b.orbit!.a * (1 - b.orbit!.e);
const period = (b: BodyDef): number => 2 * Math.PI * Math.sqrt(b.orbit!.a ** 3 / parentOf(b).mu);

/** The roster table (docs/DELTAV.md has the full version). */
const TABLE: Record<string, { parent: string | null; radius: number; g?: number; kind: 'star' | 'rocky' | 'gas' }> = {
  halden: { parent: null, radius: 2.5e8, kind: 'star' },
  cinder: { parent: 'halden', radius: 240_000, g: 2.6, kind: 'rocky' },
  veil: { parent: 'halden', radius: 680_000, g: 14, kind: 'rocky' },
  brindle: { parent: 'halden', radius: 640_000, g: 9.81, kind: 'rocky' },
  pip: { parent: 'brindle', radius: 190_000, g: 1.5, kind: 'rocky' },
  morrow: { parent: 'brindle', radius: 70_000, g: 0.5, kind: 'rocky' },
  ochre: { parent: 'halden', radius: 330_000, g: 3.1, kind: 'rocky' },
  grist: { parent: 'ochre', radius: 45_000, g: 0.2, kind: 'rocky' },
  bombast: { parent: 'halden', radius: 5_800_000, g: 8.5, kind: 'gas' },
  tassel: { parent: 'bombast', radius: 90_000, g: 0.35, kind: 'rocky' },
  gavel: { parent: 'bombast', radius: 260_000, g: 1.1, kind: 'rocky' },
  bluster: { parent: 'bombast', radius: 520_000, g: 1.9, kind: 'rocky' },
  hush: { parent: 'halden', radius: 200_000, g: 1.6, kind: 'rocky' },
};

describe('the roster', () => {
  it('has exactly the bodies in the table, with their parents, radii and kinds', () => {
    expect(Object.keys(sys.bodies).sort()).toEqual(Object.keys(TABLE).sort());
    for (const b of bodies) {
      const row = TABLE[b.id];
      expect(b.parent, b.id).toBe(row.parent);
      expect(b.radius, b.id).toBe(row.radius);
      expect(b.kind ?? (b.parent === null ? 'star' : 'rocky'), b.id).toBe(row.kind);
    }
  });

  it('surface gravity matches the table', () => {
    for (const b of nonRoot) {
      expect(b.mu / (b.radius * b.radius), b.id).toBeCloseTo(TABLE[b.id].g!, 10);
    }
  });

  it('derives every SOI radius from a (mu / parent mu)^0.4', () => {
    for (const b of nonRoot) {
      expect(b.soiRadius / (b.orbit!.a * Math.pow(b.mu / parentOf(b).mu, 0.4)), b.id).toBeCloseTo(1, 12);
    }
  });

  it('has a solid surface on every rocky body and none on the star or the gas giant', () => {
    for (const b of bodies) expect(b.terrain === null, b.id).toBe(b.kind === 'star' || b.kind === 'gas');
  });

  it('gives Bombast rings above its atmosphere and inside its innermost moon', () => {
    const bombast = sys.bodies.bombast;
    const rings = bombast.rings!;
    expect(rings.inner).toBeGreaterThan(bombast.radius + bombast.atmosphere!.height);
    expect(rings.outer).toBeGreaterThan(rings.inner);
    for (const moon of childBodies(sys, 'bombast')) {
      expect(periapsis(moon) - moon.soiRadius, moon.id).toBeGreaterThan(rings.outer);
    }
  });

  it('gives every atmosphere its own sky colour (the flight sky identifies the world by it)', () => {
    const colours = bodies.filter((b) => b.atmosphere).map((b) => b.atmosphere!.colour);
    expect(new Set(colours).size).toBe(colours.length);
  });

  it('uses only original names', () => {
    expect(bodies.map((b) => b.name).sort()).toEqual(
      ['Bluster', 'Bombast', 'Brindle', 'Cinder', 'Gavel', 'Grist', 'Halden', 'Hush', 'Morrow', 'Ochre', 'Pip', 'Tassel', 'Veil'],
    );
  });
});

describe('spheres of influence nest', () => {
  it("every body's orbit and SOI sit well inside its parent's SOI", () => {
    for (const b of nonRoot) {
      const p = parentOf(b);
      // Moons stay inside 60% of the planet's SOI at apoapsis (planets: the star's is infinite).
      expect(apoapsis(b) + b.soiRadius, b.id).toBeLessThan(0.6 * p.soiRadius);
      // And never dip into the parent, its atmosphere or its rings.
      const floor = p.radius + (p.atmosphere?.height ?? 0) + (p.terrain?.maxHeight ?? 0);
      expect(periapsis(b) - b.soiRadius, b.id).toBeGreaterThan(Math.max(floor, p.rings?.outer ?? 0));
    }
  });

  it('no two sibling SOIs can ever overlap (their radial bands are disjoint)', () => {
    for (const p of bodies) {
      const kids = childBodies(sys, p.id);
      for (let i = 0; i < kids.length; i++) {
        for (let j = i + 1; j < kids.length; j++) {
          const [x, y] = [kids[i], kids[j]];
          const disjoint =
            apoapsis(x) + x.soiRadius < periapsis(y) - y.soiRadius ||
            apoapsis(y) + y.soiRadius < periapsis(x) - x.soiRadius;
          expect(disjoint, `${x.id} / ${y.id}`).toBe(true);
        }
      }
    }
  });

  it('every body has room for a low orbit inside its SOI', () => {
    for (const b of nonRoot) {
      const floor = b.radius + Math.max(b.atmosphere?.height ?? 0, terrainClearanceAltitude(b));
      expect(floor * 1.5, b.id).toBeLessThan(b.soiRadius);
    }
  });
});

describe('body positions', () => {
  it('bodyAbsoluteState is continuous over a full period and closes after one', () => {
    for (const b of nonRoot) {
      const T = period(b);
      const n = 2000;
      const dt = T / n;
      const t0 = 12_345;
      let prev = bodyAbsoluteState(sys, b.id, t0);
      // Speed bound for the whole chain (body + ancestors) from vis-viva at periapsis.
      let vmax = 0;
      for (let c: BodyDef = b; c.parent !== null; c = parentOf(c)) {
        vmax += Math.sqrt(parentOf(c).mu * (2 / periapsis(c) - 1 / c.orbit!.a));
      }
      for (let i = 1; i <= n; i++) {
        const cur = bodyAbsoluteState(sys, b.id, t0 + i * dt);
        const step = Math.hypot(cur.pos.x - prev.pos.x, cur.pos.y - prev.pos.y);
        expect(step, `${b.id} step ${i}`).toBeLessThanOrEqual(vmax * dt * 1.0001 + 1e-3);
        prev = cur;
      }
      const a = bodyStateAt(sys, b.id, t0);
      const z = bodyStateAt(sys, b.id, t0 + T);
      expect(Math.hypot(z.pos.x - a.pos.x, z.pos.y - a.pos.y) / b.orbit!.a, b.id).toBeLessThan(1e-9);
    }
  });

  it('spreads the planets around Halden at ut = 0', () => {
    const angles = childBodies(sys, 'halden').map((b) => {
      const p = bodyStateAt(sys, b.id, 0).pos;
      return Math.atan2(p.y, p.x);
    });
    const distinct = new Set(angles.map((a) => Math.round(a * 4)));
    expect(distinct.size).toBeGreaterThanOrEqual(5);
  });
});

describe('Brindle and Pip are unchanged from Milestone 1', () => {
  // Literal values captured from the Milestone 1 definitions: the flagship flight test and much
  // else depend on them. These must never move.
  it('keeps every Brindle number', () => {
    const b = sys.bodies.brindle;
    expect(b.mu).toBe(4018176000000);
    expect(b.radius).toBe(640_000);
    expect(b.soiRadius).toBe(90378914.18474026);
    expect(b.orbit).toEqual({ a: 14e9, e: 0, argPe: 0, meanAnomalyAtEpoch: 0, epoch: 0, dir: 1 });
    expect(b.rotationPeriod).toBe(21_600);
    expect(b.rotationAtEpoch).toBe(0);
    expect(b.atmosphere).toEqual({
      height: 64_000,
      scaleHeight: 5_600,
      seaLevelDensity: 1.225,
      seaLevelPressure: 1,
      colour: 0x6fb4e8,
    });
    expect(b.terrain).toEqual({
      seed: 1977,
      maxHeight: 4_000,
      flatSites: [{ surfaceAngle: LAUNCH_SITE_ANGLE, halfWidth: 2_000 / 640_000 }],
      colour: 0x4f7d4a,
    });
    expect(b.colour).toBe(0x3f7fb8);
    expect(b.kind).toBeUndefined();
    expect(b.rings).toBeUndefined();
  });

  it('keeps every Pip number', () => {
    const p = sys.bodies.pip;
    expect(p.mu).toBe(54150000000);
    expect(p.radius).toBe(190_000);
    expect(p.soiRadius).toBe(1964357.310266841);
    expect(p.orbit).toEqual({ a: 11_000_000, e: 0, argPe: 0, meanAnomalyAtEpoch: 0, epoch: 0, dir: 1 });
    expect(p.rotationPeriod).toBe(114354.80519978116);
    expect(p.rotationAtEpoch).toBe(0);
    expect(p.atmosphere).toBeNull();
    expect(p.terrain).toEqual({ seed: 4242, maxHeight: 3_000, flatSites: [], colour: 0x9a968f });
    expect(p.colour).toBe(0xb5b0a6);
  });

  it('keeps the terrain function output for both, sample for sample', () => {
    const angles = [0, 0.1, 0.5, 1, 1.5707963267948966, 1.5711, 2, 3, 4.2, 5.5, 6.2];
    const expected: Record<string, number[]> = {
      brindle: [
        1872.3678320166605, 1870.268230022024, 3483.6970731481833, 1976.2410814161537, 1315.840926933907,
        1315.840926933907, 1748.7862754241648, 2855.967357423876, 1969.408334951401, 821.24662860129,
        1380.6637517982167,
      ],
      pip: [
        1548.1371279515824, 1448.4296023581387, 339.88089757360166, 1964.7862049973262, 2305.080881572685,
        2305.1332215592906, 1477.4020499934666, 1344.9822230208467, 1008.0080961430457, 2502.829465817918,
        1582.7784288576704,
      ],
    };
    for (const id of ['brindle', 'pip']) {
      expect(angles.map((a) => terrainHeight(sys.bodies[id], a)), id).toEqual(expected[id]);
    }
  });
});

describe('terrain on every body', () => {
  const solid = bodies.filter((b) => b.terrain);

  it('stays within [0, maxHeight] and is periodic', () => {
    for (const b of solid) {
      const max = b.terrain!.maxHeight;
      let lo = Infinity;
      let hi = -Infinity;
      for (let i = 0; i < 20_000; i++) {
        const h = terrainHeight(b, (i / 20_000) * 2 * Math.PI);
        lo = Math.min(lo, h);
        hi = Math.max(hi, h);
      }
      expect(lo, b.id).toBeGreaterThanOrEqual(0);
      expect(hi, b.id).toBeLessThanOrEqual(max);
      // It uses a good part of the range (not squashed flat by clamping).
      expect(hi - lo, b.id).toBeGreaterThan(0.4 * max);
      expect(terrainHeight(b, 2.5), b.id).toBeCloseTo(terrainHeight(b, 2.5 + 2 * Math.PI), 6);
    }
  });

  it('is 0 on bodies without a surface', () => {
    expect(terrainHeight(sys.bodies.bombast, 1)).toBe(0);
    expect(terrainHeight(sys.bodies.halden, 1)).toBe(0);
  });

  it('has slopes a lander can manage: 99% of 20 m steps under 25%, crater walls under 45%', () => {
    for (const b of solid) {
      const step = 20 / b.radius;
      const n = Math.min(200_000, Math.ceil((2 * Math.PI) / step));
      const slopes = new Float64Array(n);
      for (let i = 0; i < n; i++) {
        const a = (i / n) * 2 * Math.PI;
        slopes[i] = Math.abs(terrainHeight(b, a + step) - terrainHeight(b, a)) / 20;
      }
      slopes.sort();
      expect(slopes[Math.floor(n * 0.99)], b.id).toBeLessThan(0.25);
      expect(slopes[n - 1], b.id).toBeLessThan(0.45);
    }
  });

  it('gives the worlds different characters (craters cut deep, terraces flatten)', () => {
    // Fraction of 20 m steps that are dead level: high on terraced Ochre, low on smooth Veil.
    const levelFraction = (b: BodyDef): number => {
      const step = 20 / b.radius;
      let level = 0;
      const n = 20_000;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * 2 * Math.PI;
        if (Math.abs(terrainHeight(b, a + step) - terrainHeight(b, a)) < 0.05) level++;
      }
      return level / n;
    };
    expect(levelFraction(sys.bodies.ochre)).toBeGreaterThan(0.3);
    expect(levelFraction(sys.bodies.ochre)).toBeGreaterThan(3 * levelFraction(sys.bodies.veil));
    // Cratered bodies have bowl floors cut right down to the datum somewhere.
    for (const id of ['cinder', 'gavel', 'hush']) {
      let lowest = Infinity;
      for (let i = 0; i < 50_000; i++) lowest = Math.min(lowest, terrainHeight(sys.bodies[id], (i / 50_000) * 2 * Math.PI));
      expect(lowest, id).toBe(0);
    }
  });
});
