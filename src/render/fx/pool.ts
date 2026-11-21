/**
 * A fixed-capacity particle pool, struct-of-arrays, no Pixi. Positions are in the parent body's
 * non-rotating, body-centred frame (the same frame as `VesselState.pos`), in Float64 because they
 * reach ~1e6 m and Float32 would put a particle centimetres (several pixels) off.
 *
 * Motion per particle:
 * - drag `k` (1/s) relaxes its velocity towards the co-rotating air's velocity at its position
 *   (`(-w y, w x)`), so smoke is left behind in the ground frame and drifts with the air;
 * - `grav` (0..1) times the body's point-mass gravity, so sparks fall and a puff released in orbit
 *   keeps pace with the vessel it came from.
 *
 * Nothing allocates after construction. When the pool is full the next spawn steals a slot (in
 * rotation), so a burst never fails silently because smoke filled the pool.
 */

export interface SpawnSpec {
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Lifetime (s of sim time). */
  life: number;
  /** Diameter (m) at birth and at death. */
  size0: number;
  size1: number;
  /** 0xRRGGBB at birth and at death. */
  colour0: number;
  colour1: number;
  /** Peak opacity. */
  alpha: number;
  /** Fraction of the life spent fading in (0 = born at full opacity). */
  fadeIn: number;
  /** Fade-out exponent: alpha falls as (1 - t)^fadePow. */
  fadePow: number;
  /** Air drag rate (1/s), 0 = none. */
  drag: number;
  /** Gravity factor (0..1). */
  grav: number;
  /** Length / width ratio; > 1 draws a streak along `dir`. */
  stretch: number;
  /** World polar angle (rad) of the streak's long axis. */
  dir: number;
}

export function defaultSpawn(): SpawnSpec {
  return {
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    life: 1,
    size0: 1,
    size1: 1,
    colour0: 0xffffff,
    colour1: 0xffffff,
    alpha: 1,
    fadeIn: 0,
    fadePow: 1,
    drag: 0,
    grav: 0,
    stretch: 1,
    dir: 0,
  };
}

/** Slots examined when a full pool has to recycle one. */
const STEAL_WINDOW = 48;

export class ParticlePool {
  readonly capacity: number;
  readonly alive: Uint8Array;
  readonly x: Float64Array;
  readonly y: Float64Array;
  readonly vx: Float64Array;
  readonly vy: Float64Array;
  readonly age: Float64Array;
  readonly life: Float64Array;
  readonly size0: Float32Array;
  readonly size1: Float32Array;
  readonly colour0: Uint32Array;
  readonly colour1: Uint32Array;
  readonly alpha: Float32Array;
  readonly fadeIn: Float32Array;
  readonly fadePow: Float32Array;
  readonly drag: Float32Array;
  readonly grav: Float32Array;
  readonly stretch: Float32Array;
  readonly dir: Float64Array;
  private free: Int32Array;
  private freeCount: number;
  private steal = 0;
  /** Live particles. */
  count = 0;
  /** Spawns that had to replace a live particle (pool full). */
  stolen = 0;

  constructor(capacity: number) {
    this.capacity = capacity;
    this.alive = new Uint8Array(capacity);
    this.x = new Float64Array(capacity);
    this.y = new Float64Array(capacity);
    this.vx = new Float64Array(capacity);
    this.vy = new Float64Array(capacity);
    this.age = new Float64Array(capacity);
    this.life = new Float64Array(capacity);
    this.size0 = new Float32Array(capacity);
    this.size1 = new Float32Array(capacity);
    this.colour0 = new Uint32Array(capacity);
    this.colour1 = new Uint32Array(capacity);
    this.alpha = new Float32Array(capacity);
    this.fadeIn = new Float32Array(capacity);
    this.fadePow = new Float32Array(capacity);
    this.drag = new Float32Array(capacity);
    this.grav = new Float32Array(capacity);
    this.stretch = new Float32Array(capacity);
    this.dir = new Float64Array(capacity);
    this.free = new Int32Array(capacity);
    this.freeCount = 0;
    this.clear();
  }

  /** Kill everything. */
  clear(): void {
    this.alive.fill(0);
    for (let i = 0; i < this.capacity; i++) this.free[i] = this.capacity - 1 - i;
    this.freeCount = this.capacity;
    this.count = 0;
  }

  /** Add a particle; returns its slot. Never fails: a full pool recycles a live slot. */
  spawn(s: SpawnSpec): number {
    let i: number;
    if (this.freeCount > 0) {
      i = this.free[--this.freeCount];
      this.count++;
    } else {
      // Full: take the particle nearest the end of its life among the next few slots, so a busy
      // trail thins evenly at its old end instead of getting holes.
      i = this.steal;
      let best = -1;
      for (let k = 0; k < STEAL_WINDOW; k++) {
        const j = (this.steal + k) % this.capacity;
        const t = this.age[j] / this.life[j];
        if (t > best) {
          best = t;
          i = j;
        }
      }
      this.steal = (this.steal + STEAL_WINDOW) % this.capacity;
      this.stolen++;
    }
    this.alive[i] = 1;
    this.x[i] = s.x;
    this.y[i] = s.y;
    this.vx[i] = s.vx;
    this.vy[i] = s.vy;
    this.age[i] = 0;
    this.life[i] = Math.max(s.life, 1e-3);
    this.size0[i] = s.size0;
    this.size1[i] = s.size1;
    this.colour0[i] = s.colour0;
    this.colour1[i] = s.colour1;
    this.alpha[i] = s.alpha;
    this.fadeIn[i] = s.fadeIn;
    this.fadePow[i] = s.fadePow;
    this.drag[i] = s.drag;
    this.grav[i] = s.grav;
    this.stretch[i] = s.stretch;
    this.dir[i] = s.dir;
    return i;
  }

  kill(i: number): void {
    if (!this.alive[i]) return;
    this.alive[i] = 0;
    this.free[this.freeCount++] = i;
    this.count--;
  }

  /**
   * Advance every particle by `dt` seconds around a body with gravitational parameter `mu` and
   * rotation rate `omega` (rad/s; the air co-rotates).
   */
  update(dt: number, mu: number, omega: number): void {
    if (dt <= 0) return;
    for (let i = 0; i < this.capacity; i++) {
      if (!this.alive[i]) continue;
      const age = this.age[i] + dt;
      if (age >= this.life[i]) {
        this.kill(i);
        continue;
      }
      this.age[i] = age;
      const x = this.x[i];
      const y = this.y[i];
      let ax = 0;
      let ay = 0;
      const g = this.grav[i];
      if (g > 0) {
        const r2 = x * x + y * y;
        if (r2 > 1) {
          const k = (-g * mu) / (r2 * Math.sqrt(r2));
          ax = k * x;
          ay = k * y;
        }
      }
      let vx = this.vx[i];
      let vy = this.vy[i];
      // Constant acceleration over the step: exact for the gravity part.
      this.x[i] = x + vx * dt + 0.5 * ax * dt * dt;
      this.y[i] = y + vy * dt + 0.5 * ay * dt * dt;
      vx += ax * dt;
      vy += ay * dt;
      const d = this.drag[i];
      if (d > 0) {
        // Exponential relaxation towards the air velocity: stable for any dt.
        const f = 1 - Math.exp(-d * dt);
        vx += (-omega * y - vx) * f;
        vy += (omega * x - vy) * f;
      }
      this.vx[i] = vx;
      this.vy[i] = vy;
    }
  }

  /** Normalised age 0..1. */
  t(i: number): number {
    return this.age[i] / this.life[i];
  }

  /** Diameter (m) now: eases out from size0 to size1. */
  sizeOf(i: number): number {
    const t = this.t(i);
    const e = 1 - (1 - t) * (1 - t);
    return this.size0[i] + (this.size1[i] - this.size0[i]) * e;
  }

  /** Opacity now. */
  alphaOf(i: number): number {
    const t = this.t(i);
    const fi = this.fadeIn[i];
    const rise = fi > 0 ? Math.min(1, t / fi) : 1;
    return this.alpha[i] * rise * Math.pow(1 - t, this.fadePow[i]);
  }

  /** Colour now (linear blend of the two endpoint colours). */
  colourOf(i: number): number {
    const a = this.colour0[i];
    const b = this.colour1[i];
    if (a === b) return a;
    return lerpColour(a, b, this.t(i));
  }
}

export function lerpColour(a: number, b: number, t: number): number {
  const u = t < 0 ? 0 : t > 1 ? 1 : t;
  const r = ((a >> 16) & 255) + (((b >> 16) & 255) - ((a >> 16) & 255)) * u;
  const g = ((a >> 8) & 255) + (((b >> 8) & 255) - ((a >> 8) & 255)) * u;
  const bl = (a & 255) + ((b & 255) - (a & 255)) * u;
  return (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(bl);
}

/** Defaults to reset a reused SpawnSpec with (`Object.assign(spec, DEFAULT_SPAWN)`; no allocation). */
export const DEFAULT_SPAWN: Readonly<SpawnSpec> = Object.freeze(defaultSpawn());
