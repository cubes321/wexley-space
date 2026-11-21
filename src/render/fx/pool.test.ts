import { describe, expect, it } from 'vitest';
import { DEFAULT_SPAWN, defaultSpawn, lerpColour, ParticlePool, type SpawnSpec } from './pool';

const spawnAt = (pool: ParticlePool, over: Partial<SpawnSpec> = {}) => pool.spawn({ ...defaultSpawn(), ...over });

describe('ParticlePool', () => {
  it('spawns, ages and kills particles at the end of their life', () => {
    const pool = new ParticlePool(4);
    spawnAt(pool, { life: 1 });
    expect(pool.count).toBe(1);
    pool.update(0.5, 0, 0);
    expect(pool.count).toBe(1);
    pool.update(0.6, 0, 0);
    expect(pool.count).toBe(0);
  });

  it('never exceeds its capacity: a full pool recycles a slot', () => {
    const pool = new ParticlePool(8);
    for (let i = 0; i < 30; i++) spawnAt(pool, { life: 10 });
    expect(pool.count).toBe(8);
    expect(pool.stolen).toBe(22);
    let alive = 0;
    for (let i = 0; i < pool.capacity; i++) alive += pool.alive[i];
    expect(alive).toBe(8);
  });

  it('reuses freed slots before stealing', () => {
    const pool = new ParticlePool(2);
    const a = spawnAt(pool, { life: 0.1 });
    spawnAt(pool, { life: 10 });
    pool.update(0.2, 0, 0);
    const c = spawnAt(pool, { life: 10 });
    expect(c).toBe(a);
    expect(pool.stolen).toBe(0);
  });

  it('does nothing for dt <= 0 (paused)', () => {
    const pool = new ParticlePool(2);
    const i = spawnAt(pool, { x: 5, vx: 10, life: 1 });
    pool.update(0, 0, 0);
    expect(pool.x[i]).toBe(5);
    expect(pool.age[i]).toBe(0);
  });

  it('moves ballistically without drag or gravity', () => {
    const pool = new ParticlePool(1);
    const i = spawnAt(pool, { x: 1, y: 2, vx: 3, vy: -4, life: 10 });
    pool.update(2, 0, 0);
    expect(pool.x[i]).toBeCloseTo(7);
    expect(pool.y[i]).toBeCloseTo(-6);
  });

  it('drag relaxes velocity to the co-rotating air', () => {
    const omega = 1e-3;
    const pool = new ParticlePool(1);
    const i = spawnAt(pool, { x: 600_000, y: 0, drag: 5, life: 100 });
    for (let k = 0; k < 120; k++) pool.update(1 / 60, 0, omega);
    // Air at (x, y) moves at (-omega y, omega x).
    expect(pool.vy[i]).toBeCloseTo(omega * pool.x[i], 0);
    expect(pool.vx[i]).toBeCloseTo(-omega * pool.y[i], 0);
  });

  it('gravity keeps a puff in step with an orbiting vessel', () => {
    const mu = 3.98e12;
    const r = 720_000;
    const v = Math.sqrt(mu / r);
    const pool = new ParticlePool(2);
    const withG = spawnAt(pool, { x: r, vy: v, grav: 1, life: 100 });
    const noG = spawnAt(pool, { x: r, vy: v, grav: 0, life: 100 });
    for (let k = 0; k < 120; k++) pool.update(1 / 60, mu, 0);
    const t = 2;
    const ex = r * Math.cos((v / r) * t);
    const ey = r * Math.sin((v / r) * t);
    expect(Math.hypot(pool.x[withG] - ex, pool.y[withG] - ey)).toBeLessThan(0.05);
    expect(Math.hypot(pool.x[noG] - ex, pool.y[noG] - ey)).toBeGreaterThan(5);
  });

  it('size, alpha and colour follow the life curve', () => {
    const pool = new ParticlePool(1);
    const i = spawnAt(pool, { size0: 1, size1: 9, alpha: 0.8, fadeIn: 0.1, fadePow: 1, colour0: 0x000000, colour1: 0xffffff, life: 1 });
    expect(pool.sizeOf(i)).toBeCloseTo(1);
    expect(pool.alphaOf(i)).toBe(0); // fading in
    pool.update(0.5, 0, 0);
    expect(pool.sizeOf(i)).toBeGreaterThan(5);
    expect(pool.alphaOf(i)).toBeCloseTo(0.4);
    expect(pool.colourOf(i)).toBe(0x808080);
  });

  it('clear kills everything', () => {
    const pool = new ParticlePool(3);
    for (let k = 0; k < 3; k++) spawnAt(pool);
    pool.clear();
    expect(pool.count).toBe(0);
    spawnAt(pool);
    expect(pool.count).toBe(1);
  });

  it('DEFAULT_SPAWN is frozen', () => {
    expect(Object.isFrozen(DEFAULT_SPAWN)).toBe(true);
  });
});

describe('lerpColour', () => {
  it('blends channels and clamps t', () => {
    expect(lerpColour(0x000000, 0xff0000, 0.5)).toBe(0x800000);
    expect(lerpColour(0x102030, 0x405060, 0)).toBe(0x102030);
    expect(lerpColour(0x102030, 0x405060, 2)).toBe(0x405060);
  });
});
