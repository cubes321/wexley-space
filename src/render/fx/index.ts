import { Container, Sprite, Texture } from 'pixi.js';
import type { GameContext } from '../../app/scene';
import { audioSettings } from '../../audio/settings';
import { airPressure } from '../../core/bodies/atmosphere';
import { altitudeAt, bodyAngularVelocity, heightAboveTerrain } from '../../core/bodies/surface';
import type { BodyDef, PartCatalogue, SimEvent, VesselState, WorldState } from '../../core/types';
import { vesselBounds, vesselMassProps } from '../../core/vessel/massProps';
import type { Camera } from '../camera';
import { screenRotation, viewRadius } from '../camera';
import { emptySample, engineLevel, sampleFlight } from './flightSample';
import { DEFAULT_SPAWN, defaultSpawn, lerpColour, ParticlePool, type SpawnSpec } from './pool';
import { explosionTrauma, rumbleLevel, Shake } from './shake';

/**
 * Flight visual effects: the plug-in seam between the flight scene and S10.
 *
 * The flight scene (`src/scenes/flight`, owned by S11) creates this, adds both containers,
 * forwards sim events, calls frame() every frame and applies `shake` to the whole scene layer.
 *
 * What is drawn
 * - behind the vessels: exhaust smoke (left behind in the air, drifting with it), launch-pad and
 *   landing dust, separation puffs, explosion smoke;
 * - in front (additive): explosion flash, fireball and sparks, re-entry plasma glow and streaks,
 *   a vapour hint around Mach 1 at high dynamic pressure.
 * Particles live in two fixed pools (`pool.ts`) in the parent body's frame, aged by simulation
 * time (so they freeze when the world is paused) and drawn with pre-made sprites: nothing is
 * allocated per particle per frame. Positions go to Pixi only as screen offsets computed in doubles.
 *
 * Debug (console): `__wexFx.stats()`, `__wexFx.burst('explosion' | 'puff' | 'dust')` at the active
 * vessel.
 */

/** Everything an effect or sound needs to know about this frame. Read-only. */
export interface FlightFrame {
  camera: Camera;
  state: WorldState;
  /** The active vessel and its parent body, or null when there is none. */
  vessel: VesselState | null;
  body: BodyDef | null;
  /** Wall-clock seconds since the last frame. */
  realDt: number;
  /** The world is not stepping (Esc menu, debug pause). */
  paused: boolean;
  width: number;
  height: number;
}

export interface FlightFx {
  /** Drawn between the planet and the vessels (smoke, dust). */
  readonly behind: Container;
  /** Drawn over the vessels (glow, sparks, flashes). */
  readonly front: Container;
  /** Screen-space camera shake in pixels; the scene offsets its whole layer by this. */
  readonly shake: { x: number; y: number };
  onEvent(e: SimEvent): void;
  frame(f: FlightFrame): void;
  dispose(): void;
}

// --- Budgets and looks ---------------------------------------------------------------------------

const BEHIND_CAP = 2400;
const FRONT_CAP = 700;
/** Texture size (px) of the soft particle disc. */
const TEX = 64;
/** Smoke particles per engine per frame, at most. */
const SMOKE_MAX_PER_FRAME = 10;
/** Below this height above the ground (m, per 200 kN of thrust, square-root scaled) engines kick up dust. */
const DUST_HEIGHT = 38;
/** Sim-time jump (s) treated as a discontinuity (load, revert, high warp): the pools are cleared. */
const MAX_CONTINUOUS_DT = 2.5;

const SMOKE_LIQUID: [number, number] = [0xe2ded6, 0xbdb9b2];
const SMOKE_SOLID: [number, number] = [0xf6f3ec, 0xd8d5ce];
const STEAM = 0xf1efe9;
const FIRE: [number, number] = [0xffe08a, 0xd23c16];
const SPARK: [number, number] = [0xfff0b0, 0xff7a20];
const BLAST_SMOKE: [number, number] = [0x4d4944, 0x8f8b84];
const PLASMA: [number, number] = [0xffd9a8, 0xff4a2a];

const rnd = Math.random;
const range = (a: number, b: number): number => a + (b - a) * rnd();
const smooth = (t: number): number => {
  const c = t < 0 ? 0 : t > 1 ? 1 : t;
  return c * c * (3 - 2 * c);
};

function makeDiscTexture(): Texture {
  if (typeof document === 'undefined') return Texture.WHITE;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = TEX;
  const g = canvas.getContext('2d');
  if (!g) return Texture.WHITE;
  const r = TEX / 2;
  const grad = g.createRadialGradient(r, r, 0, r, r, r);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.35, 'rgba(255,255,255,0.8)');
  grad.addColorStop(0.7, 'rgba(255,255,255,0.28)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, TEX, TEX);
  return Texture.from(canvas);
}

/** A pool plus one pre-made sprite per slot. */
class SpriteLayer {
  readonly pool: ParticlePool;
  readonly container = new Container();
  private sprites: Sprite[] = [];
  /** Minimum on-screen diameter (px); smaller particles are drawn at this size, fainter. */
  constructor(
    capacity: number,
    texture: Texture,
    additive: boolean,
    private minPx: number,
  ) {
    this.pool = new ParticlePool(capacity);
    for (let i = 0; i < capacity; i++) {
      const s = new Sprite(texture);
      s.anchor.set(0.5);
      s.visible = false;
      if (additive) s.blendMode = 'add';
      this.sprites.push(s);
      this.container.addChild(s);
    }
  }

  clear(): void {
    this.pool.clear();
    for (const s of this.sprites) s.visible = false;
  }

  /** Place every sprite. `kill2` (m^2): particles further than this from the camera are dropped. */
  sync(view: Camera, kill2: number, alphaScale: number): void {
    const p = this.pool;
    const rot = screenRotation(view);
    const c = Math.cos(rot);
    const s = Math.sin(rot);
    const cx = view.centre.x;
    const cy = view.centre.y;
    const ppm = view.ppm;
    const hw = view.width / 2;
    const hh = view.height / 2;
    for (let i = 0; i < p.capacity; i++) {
      const sprite = this.sprites[i];
      if (!p.alive[i]) {
        if (sprite.visible) sprite.visible = false;
        continue;
      }
      const dx = p.x[i] - cx;
      const dy = p.y[i] - cy;
      if (dx * dx + dy * dy > kill2) {
        p.kill(i);
        sprite.visible = false;
        continue;
      }
      const sx = hw + (dx * c - dy * s) * ppm;
      const sy = hh - (dx * s + dy * c) * ppm;
      const raw = p.sizeOf(i) * ppm;
      const stretch = p.stretch[i];
      const px = Math.max(raw, this.minPx);
      let alpha = p.alphaOf(i) * alphaScale * (raw < this.minPx ? raw / this.minPx : 1);
      const reach = px * Math.max(1, stretch);
      if (alpha < 0.004 || sx < -reach || sx > view.width + reach || sy < -reach || sy > view.height + reach) {
        if (sprite.visible) sprite.visible = false;
        continue;
      }
      if (alpha > 1) alpha = 1;
      sprite.visible = true;
      sprite.position.set(sx, sy);
      if (stretch > 1.01) {
        sprite.scale.set((px * stretch) / TEX, px / TEX);
        sprite.rotation = -(p.dir[i] + rot);
      } else {
        sprite.scale.set(px / TEX);
        sprite.rotation = 0;
      }
      sprite.tint = p.colourOf(i);
      sprite.alpha = alpha;
    }
  }
}

/** Per-vessel memory: where it was last frame (explosions are reported after the parts are gone). */
interface VesselMemo {
  x: number;
  y: number;
  vx: number;
  vy: number;
  heightAboveGround: number;
  frame: number;
}

/** Per-engine memory: last nozzle position, to lay smoke continuously along the path. */
interface EngineMemo {
  x: number;
  y: number;
  frame: number;
}

interface ShapeMemo {
  key: string;
  /** Half-length along the nose and half-width (m), about the centre of mass (approximate). */
  halfL: number;
  halfW: number;
}

export function createFlightFx(ctx: GameContext): FlightFx {
  const catalogue: PartCatalogue = ctx.catalogue;
  const texture = makeDiscTexture();
  const behindLayer = new SpriteLayer(BEHIND_CAP, texture, false, 1.4);
  const frontLayer = new SpriteLayer(FRONT_CAP, texture, true, 1.0);
  const behind = new Container();
  const front = new Container();
  behind.addChild(behindLayer.container);
  // Re-entry glow sprites, under the front particles.
  const bowGlow = new Sprite(texture);
  const sheathGlow = new Sprite(texture);
  for (const s of [sheathGlow, bowGlow]) {
    s.anchor.set(0.5);
    s.blendMode = 'add';
    s.visible = false;
    front.addChild(s);
  }
  front.addChild(frontLayer.container);

  const shake = { x: 0, y: 0 };
  const shaker = new Shake();
  const spec: SpawnSpec = defaultSpawn();
  const sample = emptySample();
  const vessels = new Map<string, VesselMemo>();
  const engines = new Map<string, EngineMemo>();
  const shapes = new Map<string, ShapeMemo>();
  const pending: SimEvent[] = [];
  let frameNo = 0;
  let lastUt = NaN;
  let bodyId: string | null = null;
  let lastBody: BodyDef | null = null;
  let fxMs = 0;
  let disposed = false;

  const resetAll = () => {
    behindLayer.clear();
    frontLayer.clear();
    vessels.clear();
    engines.clear();
    pending.length = 0;
  };

  // --- Helpers ---------------------------------------------------------------------------------

  const shapeOf = (v: VesselState): ShapeMemo => {
    const key = v.parts.map((p) => p.id).join(',');
    let m = shapes.get(v.id);
    if (m && m.key === key) return m;
    const b = vesselBounds(v.parts, catalogue);
    const { com } = vesselMassProps(v.parts, catalogue);
    m = {
      key,
      halfL: Math.max(b.maxY - com.y, com.y - b.minY, 0.5),
      halfW: Math.max(b.maxX - com.x, com.x - b.minX, 0.4),
    };
    shapes.set(v.id, m);
    return m;
  };

  /** Dust colour for a body: its ground colour, lightened (steam and dust on a world with air). */
  const dustColour = (body: BodyDef): number => {
    const ground = body.terrain?.colour ?? 0x9a968f;
    return body.atmosphere ? lerpColour(ground, STEAM, 0.62) : lerpColour(ground, 0xd8d4cc, 0.35);
  };

  const airVx = (omega: number, y: number) => -omega * y;
  const airVy = (omega: number, x: number) => omega * x;

  // --- Bursts ----------------------------------------------------------------------------------

  const explosion = (body: BodyDef, x: number, y: number, bvx: number, bvy: number, size: number, camera: Camera) => {
    const omega = bodyAngularVelocity(body);
    const air = airPressure(body, altitudeAt(body, { x, y })) > 0.001;
    const r = Math.hypot(x, y) || 1;
    const ux = x / r;
    const uy = y / r;
    const reduce = audioSettings.value.reduceMotion;
    const fl = frontLayer.pool;
    const bl = behindLayer.pool;
    // Flash.
    Object.assign(spec, DEFAULT_SPAWN);
    spec.x = x;
    spec.y = y;
    spec.vx = bvx;
    spec.vy = bvy;
    spec.life = 0.28;
    spec.size0 = 26 * size;
    spec.size1 = 44 * size;
    spec.colour0 = spec.colour1 = 0xfff6dc;
    spec.alpha = reduce ? 0.35 : 1;
    spec.fadePow = 2;
    fl.spawn(spec);
    // Fireball.
    const nFire = Math.round(26 * size);
    for (let k = 0; k < nFire; k++) {
      const a = rnd() * Math.PI * 2;
      const sp = range(4, 26) * Math.sqrt(size);
      spec.vx = bvx + Math.cos(a) * sp + ux * range(2, 10);
      spec.vy = bvy + Math.sin(a) * sp + uy * range(2, 10);
      spec.x = x + Math.cos(a) * range(0, 2);
      spec.y = y + Math.sin(a) * range(0, 2);
      spec.life = range(0.5, 1.2);
      spec.size0 = range(2, 4) * size;
      spec.size1 = range(8, 15) * size;
      spec.colour0 = FIRE[0];
      spec.colour1 = FIRE[1];
      spec.alpha = 0.85;
      spec.fadeIn = 0;
      spec.fadePow = 1.4;
      spec.drag = air ? 1.6 : 0.2;
      spec.grav = 0;
      fl.spawn(spec);
    }
    // Sparks and debris.
    const nSpark = Math.round(44 * size);
    for (let k = 0; k < nSpark; k++) {
      // Upper hemisphere (away from the ground), in world terms.
      const a = range(-1.35, 1.35);
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      // Local up (u) rotated by a.
      const dx = ux * ca - uy * sa;
      const dy = ux * sa + uy * ca;
      const sp = range(22, 75) * Math.sqrt(size);
      spec.vx = bvx + dx * sp;
      spec.vy = bvy + dy * sp;
      spec.x = x;
      spec.y = y;
      spec.life = range(0.6, 1.6);
      spec.size0 = range(0.25, 0.5);
      spec.size1 = spec.size0 * 0.6;
      spec.colour0 = SPARK[0];
      spec.colour1 = SPARK[1];
      spec.alpha = 1;
      spec.fadePow = 0.7;
      spec.drag = air ? 0.25 : 0;
      spec.grav = 1;
      spec.stretch = 4;
      spec.dir = Math.atan2(dy, dx);
      fl.spawn(spec);
    }
    // Smoke.
    const nSmoke = Math.round(20 * size);
    for (let k = 0; k < nSmoke; k++) {
      Object.assign(spec, DEFAULT_SPAWN);
      const a = rnd() * Math.PI * 2;
      const sp = range(2, 12) * Math.sqrt(size);
      spec.x = x + Math.cos(a) * range(0, 3) * size;
      spec.y = y + Math.sin(a) * range(0, 3) * size;
      spec.vx = (air ? airVx(omega, y) : bvx) + Math.cos(a) * sp + ux * range(3, 9);
      spec.vy = (air ? airVy(omega, x) : bvy) + Math.sin(a) * sp + uy * range(3, 9);
      spec.life = air ? range(4, 8) : range(1.2, 2.2);
      spec.size0 = range(3, 6) * size;
      spec.size1 = range(16, 28) * size;
      spec.colour0 = BLAST_SMOKE[0];
      spec.colour1 = BLAST_SMOKE[1];
      spec.alpha = air ? 0.7 : 0.45;
      spec.fadeIn = 0.1;
      spec.fadePow = 1.2;
      spec.drag = air ? 0.7 : 0;
      bl.spawn(spec);
    }
    const d = Math.hypot(x - camera.centre.x, y - camera.centre.y);
    shaker.kick(explosionTrauma(d, size));
  };

  const puff = (body: BodyDef, x: number, y: number, bvx: number, bvy: number, angle: number, camera: Camera) => {
    const pressure = airPressure(body, altitudeAt(body, { x, y }));
    const air = pressure > 0.02;
    // Thin air barely slows a puff: it keeps pace with the stages (drag scales with pressure).
    const drag = 2.2 * Math.min(1, pressure * 4);
    // Sideways from the nose axis, both ways.
    const px = Math.cos(angle);
    const py = Math.sin(angle);
    for (let k = 0; k < 18; k++) {
      Object.assign(spec, DEFAULT_SPAWN);
      const side = k % 2 === 0 ? 1 : -1;
      const sp = air ? range(3, 9) : range(5, 13);
      const along = range(-0.35, 0.35);
      spec.x = x + px * side * range(0.2, 0.7);
      spec.y = y + py * side * range(0.2, 0.7);
      spec.vx = bvx + (px * side + -py * along) * sp;
      spec.vy = bvy + (py * side + px * along) * sp;
      spec.life = air ? range(1.0, 1.8) : range(0.6, 1.0);
      spec.size0 = range(0.4, 0.8);
      spec.size1 = air ? range(2.5, 4) : range(4, 6.5);
      spec.colour0 = 0xffffff;
      spec.colour1 = 0xd6d4cf;
      spec.alpha = air ? 0.75 : 0.55;
      spec.fadePow = 1.3;
      spec.drag = drag;
      spec.grav = 1;
      behindLayer.pool.spawn(spec);
    }
    const d = Math.hypot(x - camera.centre.x, y - camera.centre.y);
    shaker.kick(0.18 / (1 + d / 60));
  };

  const dustBurst = (body: BodyDef, gx: number, gy: number, speed: number) => {
    const omega = bodyAngularVelocity(body);
    const r = Math.hypot(gx, gy) || 1;
    const ux = gx / r;
    const uy = gy / r;
    const tx = -uy;
    const ty = ux;
    const air = !!body.atmosphere;
    const n = Math.min(44, Math.round(12 + speed * 4));
    const colour = dustColour(body);
    for (let k = 0; k < n; k++) {
      Object.assign(spec, DEFAULT_SPAWN);
      const side = rnd() < 0.5 ? -1 : 1;
      const sp = range(3, 7 + speed * 2.2);
      spec.x = gx + tx * side * range(0, 1.2);
      spec.y = gy + ty * side * range(0, 1.2);
      spec.vx = airVx(omega, gy) + tx * side * sp + ux * range(0.5, 3);
      spec.vy = airVy(omega, gx) + ty * side * sp + uy * range(0.5, 3);
      spec.life = air ? range(2, 3.6) : range(1.4, 2.4);
      spec.size0 = range(0.8, 1.4);
      spec.size1 = range(5, 9);
      spec.colour0 = colour;
      spec.colour1 = lerpColour(colour, 0x9a968f, 0.3);
      spec.alpha = 0.55 * Math.min(1, 0.35 + speed / 6);
      spec.fadeIn = 0.05;
      spec.fadePow = 1.3;
      spec.drag = air ? 1.8 : 0.4;
      behindLayer.pool.spawn(spec);
    }
  };

  /** Ground point directly below a position (m), given its height above the terrain. */
  const groundBelow = (x: number, y: number, hag: number): [number, number] => {
    const r = Math.hypot(x, y) || 1;
    const k = (r - Math.max(0, hag)) / r;
    return [x * k, y * k];
  };

  const handleEvent = (e: SimEvent, state: WorldState, body: BodyDef, camera: Camera) => {
    const find = (id: string) => state.vessels.find((v) => v.id === id && v.parentBodyId === body.id) ?? null;
    switch (e.type) {
      case 'vesselSplit': {
        const nv = find(e.newVesselId);
        if (!nv) return;
        const root = nv.parts.find((p) => p.id === nv.rootPartId) ?? nv.parts[0];
        const def = root && catalogue[root.defId];
        if (!root || !def) return;
        const { com } = vesselMassProps(nv.parts, catalogue);
        const lx = root.pos.x - com.x;
        const ly = root.pos.y + def.size.h / 2 - com.y;
        const c = Math.cos(nv.angle);
        const s = Math.sin(nv.angle);
        puff(body, nv.pos.x + lx * c - ly * s, nv.pos.y + lx * s + ly * c, nv.vel.x, nv.vel.y, nv.angle, camera);
        return;
      }
      case 'crashed':
      case 'partDestroyed': {
        const v = find(e.vesselId);
        const memo = vessels.get(e.vesselId);
        const x = v?.pos.x ?? memo?.x;
        const y = v?.pos.y ?? memo?.y;
        if (x === undefined || y === undefined) return;
        const vx = v?.vel.x ?? memo?.vx ?? 0;
        const vy = v?.vel.y ?? memo?.vy ?? 0;
        const hag = v ? heightAboveTerrain(body, v.pos, state.ut) : (memo?.heightAboveGround ?? 1e9);
        const omega = bodyAngularVelocity(body);
        let ex = x;
        let ey = y;
        if (hag < 40) [ex, ey] = groundBelow(x, y, hag);
        // Debris carries a little of the vessel's own motion; the rest is in the ground frame.
        const bvx = airVx(omega, ey) + 0.2 * (vx - airVx(omega, ey));
        const bvy = airVy(omega, ex) + 0.2 * (vy - airVy(omega, ex));
        explosion(body, ex, ey, bvx, bvy, e.type === 'crashed' ? 1 : 0.55, camera);
        return;
      }
      case 'landed': {
        const v = find(e.vesselId);
        if (!v) return;
        const hag = heightAboveTerrain(body, v.pos, state.ut);
        const [gx, gy] = groundBelow(v.pos.x, v.pos.y, hag);
        dustBurst(body, gx, gy, e.speed);
        return;
      }
      default:
        return;
    }
  };

  // --- Continuous emitters -----------------------------------------------------------------------

  const emitEngines = (v: VesselState, body: BodyDef, ut: number, simDt: number) => {
    if (simDt <= 0) return;
    const { com } = vesselMassProps(v.parts, catalogue);
    const c = Math.cos(v.angle);
    const s = Math.sin(v.angle);
    const nx = -s;
    const ny = c;
    const omega = bodyAngularVelocity(body);
    const pressure = Math.min(1, airPressure(body, altitudeAt(body, v.pos)));
    const smokeAmt = Math.min(1, pressure * 2.5);
    for (const p of v.parts) {
      const def = catalogue[p.defId];
      const eng = def?.engine;
      if (!eng) continue;
      const level = engineLevel(v, p, catalogue);
      const key = `${v.id}:${p.id}`;
      let memo = engines.get(key);
      if (level <= 0) {
        if (memo) memo.frame = -1;
        continue;
      }
      const lx = p.pos.x - com.x;
      const ly = p.pos.y - def.size.h / 2 - com.y;
      const ex = v.pos.x + lx * c - ly * s;
      const ey = v.pos.y + lx * s + ly * c;
      const nozzle = def.size.w * 0.8;
      const solid = eng.propellant === 'solid';
      const continuous = !!memo && memo.frame === frameNo - 1;
      const px = continuous ? memo!.x : ex;
      const py = continuous ? memo!.y : ey;
      if (!memo) {
        memo = { x: ex, y: ey, frame: frameNo };
        engines.set(key, memo);
      }
      memo.x = ex;
      memo.y = ey;
      memo.frame = frameNo;

      // Smoke along the path since last frame.
      if (smokeAmt > 0.01) {
        const dist = Math.hypot(ex - px, ey - py);
        const spacing = nozzle * 0.8;
        const n = Math.min(SMOKE_MAX_PER_FRAME, Math.max(Math.ceil(dist / spacing), Math.ceil(simDt * 36 * level)));
        const colours = solid ? SMOKE_SOLID : SMOKE_LIQUID;
        // Young puffs at least overlap their neighbours, so a fast trail stays continuous.
        const birthSize = Math.max(nozzle * 1.6, (dist / n) * 1.8);
        for (let k = 0; k < n; k++) {
          Object.assign(spec, DEFAULT_SPAWN);
          const f = (k + rnd()) / n;
          const sx = px + (ex - px) * f;
          const sy = py + (ey - py) * f;
          const push = range(8, 30) * level;
          spec.x = sx;
          spec.y = sy;
          spec.vx = airVx(omega, sy) - nx * push + range(-2.5, 2.5);
          spec.vy = airVy(omega, sx) - ny * push + range(-2.5, 2.5);
          spec.life = range(5, 9);
          spec.size0 = birthSize;
          spec.size1 = Math.max(birthSize * 2, nozzle * range(9, 15) * (1 + 1.6 * (1 - pressure)));
          spec.colour0 = colours[0];
          spec.colour1 = colours[1];
          spec.alpha = (solid ? 0.65 : 0.42) * smokeAmt * (0.6 + 0.4 * level);
          // Almost no fade-in: at speed even 0.3 s would leave the first 100 m of trail empty.
          spec.fadeIn = 0.006;
          spec.fadePow = 1.4;
          spec.drag = 1.1;
          behindLayer.pool.spawn(spec);
        }
      }

      // Pad dust / steam: the exhaust hitting the ground.
      const thrustScale = Math.sqrt(Math.max(0.2, eng.thrustVac / 200_000));
      const dustH = DUST_HEIGHT * thrustScale;
      const hN = heightAboveTerrain(body, { x: ex, y: ey }, ut);
      if (hN < dustH) {
        const intensity = Math.pow(1 - Math.max(0, hN) / dustH, 1.4) * level;
        const n = Math.min(8, Math.ceil(simDt * 110 * intensity));
        const [gx, gy] = groundBelow(ex, ey, hN);
        const r = Math.hypot(gx, gy) || 1;
        const ux = gx / r;
        const uy = gy / r;
        const tx = -uy;
        const ty = ux;
        const colour = dustColour(body);
        const air = !!body.atmosphere;
        for (let k = 0; k < n; k++) {
          Object.assign(spec, DEFAULT_SPAWN);
          const side = rnd() < 0.5 ? -1 : 1;
          const sp = range(14, 42) * Math.sqrt(intensity) * thrustScale;
          spec.x = gx + tx * side * range(0, nozzle);
          spec.y = gy + ty * side * range(0, nozzle);
          spec.vx = airVx(omega, gy) + tx * side * sp + ux * range(1, 6);
          spec.vy = airVy(omega, gx) + ty * side * sp + uy * range(1, 6);
          spec.life = air ? range(2.5, 4.5) : range(1.2, 2.2);
          spec.size0 = nozzle * 1.4;
          spec.size1 = nozzle * range(5, 9);
          spec.colour0 = colour;
          spec.colour1 = lerpColour(colour, 0xffffff, 0.25);
          spec.alpha = 0.6 * intensity;
          spec.fadeIn = 0.05;
          spec.fadePow = 1.2;
          spec.drag = air ? 1.3 : 0.3;
          behindLayer.pool.spawn(spec);
        }
      }
    }
  };

  /** Re-entry glow sprites, plasma streaks and the vapour hint for the active vessel. */
  const emitAero = (v: VesselState, body: BodyDef, simDt: number, camera: Camera) => {
    const shape = shapeOf(v);
    const speed = sample.airSpeed;
    const ax = speed > 1 ? sample.airVx / speed : 0;
    const ay = speed > 1 ? sample.airVy / speed : 1;
    const nx = -Math.sin(v.angle);
    const ny = Math.cos(v.angle);
    // Extent of the vessel along and across the airflow.
    const along = Math.abs(ax * nx + ay * ny) * shape.halfL + Math.abs(ax * ny - ay * nx) * shape.halfW;
    const across = Math.abs(ax * ny - ay * nx) * shape.halfL + Math.abs(ax * nx + ay * ny) * shape.halfW;
    const plasma = sample.plasma;
    const rot = screenRotation(camera);
    const ppm = camera.ppm;
    const flow = Math.atan2(ay, ax);

    const place = (sprite: Sprite, wx: number, wy: number, lenAlong: number, lenAcross: number, alpha: number, tint: number) => {
      const dx = wx - camera.centre.x;
      const dy = wy - camera.centre.y;
      const c = Math.cos(rot);
      const s = Math.sin(rot);
      sprite.position.set(camera.width / 2 + (dx * c - dy * s) * ppm, camera.height / 2 - (dx * s + dy * c) * ppm);
      sprite.scale.set(Math.max(2, lenAlong * ppm) / TEX, Math.max(2, lenAcross * ppm) / TEX);
      sprite.rotation = -(flow + rot);
      sprite.alpha = Math.min(1, alpha);
      sprite.tint = tint;
      sprite.visible = alpha > 0.01;
    };

    if (plasma > 0.01) {
      const flick = 0.85 + 0.15 * Math.sin(frameNo * 0.9) * Math.sin(frameNo * 0.37);
      // Bow shock: a broad cap just ahead of the leading face. Sheath: an envelope trailing back.
      place(bowGlow, v.pos.x + ax * (along + across * 0.4), v.pos.y + ay * (along + across * 0.4), across * 2.4 + 1, across * (4.5 + 2.5 * plasma), plasma * flick, 0xffa060);
      place(sheathGlow, v.pos.x - ax * along * 0.5, v.pos.y - ay * along * 0.5, along * (3.5 + 2 * plasma), across * 3.4, 0.6 * plasma * flick, 0xff5a2e);
      if (simDt > 0) {
        const n = Math.min(12, Math.ceil(simDt * 200 * plasma));
        for (let k = 0; k < n; k++) {
          Object.assign(spec, DEFAULT_SPAWN);
          const lat = range(-1, 1) * across * 1.2;
          spec.x = v.pos.x + ax * along * 0.8 + -ay * lat;
          spec.y = v.pos.y + ay * along * 0.8 + ax * lat;
          const back = range(30, 90);
          spec.vx = v.vel.x - ax * back;
          spec.vy = v.vel.y - ay * back;
          spec.life = range(0.25, 0.5);
          spec.size0 = across * range(0.6, 1.0);
          spec.size1 = spec.size0 * 0.5;
          spec.colour0 = PLASMA[0];
          spec.colour1 = PLASMA[1];
          spec.alpha = 0.9 * plasma;
          spec.fadePow = 1;
          spec.stretch = range(6, 12);
          spec.dir = flow;
          frontLayer.pool.spawn(spec);
        }
      }
    } else {
      bowGlow.visible = false;
      sheathGlow.visible = false;
    }

    // Vapour hint near Mach 1 at high dynamic pressure.
    const mach = speed / 340;
    const vapour = smooth(sample.dynPressure / 14_000) * Math.max(0, 1 - Math.abs(mach - 1.02) / 0.22);
    if (vapour > 0.05 && simDt > 0) {
      const n = Math.min(6, Math.ceil(simDt * 100 * vapour));
      for (let k = 0; k < n; k++) {
        Object.assign(spec, DEFAULT_SPAWN);
        const side = rnd() < 0.5 ? -1 : 1;
        const back = range(-0.1, 0.45) * along;
        const lat = side * shape.halfW * range(1.0, 1.7);
        spec.x = v.pos.x - ax * back + -ay * lat;
        spec.y = v.pos.y - ay * back + ax * lat;
        spec.vx = v.vel.x;
        spec.vy = v.vel.y;
        spec.life = range(0.12, 0.22);
        spec.size0 = shape.halfW * 1.6;
        spec.size1 = shape.halfW * 2.6;
        spec.colour0 = spec.colour1 = 0xf4f8ff;
        spec.alpha = 0.32 * vapour;
        spec.fadeIn = 0.25;
        spec.fadePow = 1;
        frontLayer.pool.spawn(spec);
      }
    }
  };

  // --- Debug handle ----------------------------------------------------------------------------

  let lastCamera: Camera | null = null;
  const debug = {
    stats: () => ({
      behind: behindLayer.pool.count,
      front: frontLayer.pool.count,
      stolen: behindLayer.pool.stolen + frontLayer.pool.stolen,
      fxMs: +fxMs.toFixed(3),
      shake: { x: +shake.x.toFixed(2), y: +shake.y.toFixed(2) },
      trauma: +shaker.trauma.toFixed(3),
      rumble: +shaker.rumble.toFixed(3),
      plasma: +sample.plasma.toFixed(3),
      dynPressure: Math.round(sample.dynPressure),
      heating: sample.heating,
      airSpeed: Math.round(sample.airSpeed),
    }),
    burst: (kind: 'explosion' | 'puff' | 'dust' = 'explosion') => {
      const v = ctx.world.state.vessels.find((x) => x.id === ctx.world.state.activeVesselId);
      const body = v ? ctx.system.bodies[v.parentBodyId] : null;
      if (!v || !body || !lastCamera) return false;
      if (kind === 'explosion') explosion(body, v.pos.x, v.pos.y, v.vel.x, v.vel.y, 1, lastCamera);
      else if (kind === 'puff') puff(body, v.pos.x, v.pos.y, v.vel.x, v.vel.y, v.angle, lastCamera);
      else {
        const hag = heightAboveTerrain(body, v.pos, ctx.world.state.ut);
        const [gx, gy] = groundBelow(v.pos.x, v.pos.y, hag);
        dustBurst(body, gx, gy, 6);
      }
      return true;
    },
  };
  if (typeof window !== 'undefined') (window as unknown as { __wexFx?: typeof debug }).__wexFx = debug;

  return {
    behind,
    front,
    shake,

    onEvent(e: SimEvent) {
      if (disposed) return;
      if (e.type === 'vesselSplit' || e.type === 'crashed' || e.type === 'partDestroyed' || e.type === 'landed') {
        if (pending.length < 64) pending.push(e);
      }
    },

    frame(f: FlightFrame) {
      if (disposed) return;
      const t0 = performance.now();
      frameNo++;
      const camera = f.camera;
      lastCamera = camera;
      const body = f.body ?? lastBody;
      if (!body) {
        shake.x = shake.y = 0;
        return;
      }
      lastBody = body;
      const ut = f.state.ut;
      let simDt = Number.isFinite(lastUt) ? ut - lastUt : 0;
      if (body.id !== bodyId || simDt < 0 || simDt > MAX_CONTINUOUS_DT) {
        if (bodyId !== null) resetAll();
        bodyId = body.id;
        simDt = 0;
      }
      lastUt = ut;

      // Age what is already there first, then add this frame's particles where things are now
      // (spawning first would push every new particle one frame ahead of its source).
      const omega = bodyAngularVelocity(body);
      behindLayer.pool.update(simDt, body.mu, omega);
      frontLayer.pool.update(simDt, body.mu, omega);

      for (const e of pending) handleEvent(e, f.state, body, camera);
      pending.length = 0;

      const viewR = viewRadius(camera);
      const near2 = (viewR + 3000) * (viewR + 3000);
      for (const v of f.state.vessels) {
        if (v.parentBodyId !== body.id || v.situation === 'rails') continue;
        const dx = v.pos.x - camera.centre.x;
        const dy = v.pos.y - camera.centre.y;
        if (dx * dx + dy * dy > near2) continue;
        let m = vessels.get(v.id);
        if (!m) {
          m = { x: 0, y: 0, vx: 0, vy: 0, heightAboveGround: 0, frame: 0 };
          vessels.set(v.id, m);
        }
        m.x = v.pos.x;
        m.y = v.pos.y;
        m.vx = v.vel.x;
        m.vy = v.vel.y;
        m.heightAboveGround = heightAboveTerrain(body, v.pos, ut);
        m.frame = frameNo;
        emitEngines(v, body, ut, simDt);
      }
      // Forget vessels not seen for a while (their explosions can no longer be placed anyway).
      if (frameNo % 120 === 0) {
        for (const [id, m] of vessels) if (frameNo - m.frame > 600) vessels.delete(id);
        for (const [id, m] of engines) if (m.frame < frameNo - 2) engines.delete(id);
        for (const id of shapes.keys()) if (!f.state.vessels.some((v) => v.id === id)) shapes.delete(id);
      }

      const v = f.vessel;
      if (v && f.body) {
        sampleFlight(v, f.body, ut, catalogue, sample);
        emitAero(v, f.body, simDt, camera);
      } else {
        sample.plasma = 0;
        sample.dynPressure = 0;
        bowGlow.visible = false;
        sheathGlow.visible = false;
      }

      const kill = Math.max(4 * viewR, 3500);
      const reduce = audioSettings.value.reduceMotion;
      behindLayer.sync(camera, kill * kill, 1);
      frontLayer.sync(camera, kill * kill, 1);

      const nearGround = v ? Math.max(0, 1 - sample.heightAboveGround / 60) : 0;
      const rumble = v ? rumbleLevel(sample.liquidThrust + sample.solidThrust, sample.pressure, sample.dynPressure, nearGround) : 0;
      shaker.update(f.realDt, rumble, camera.ppm, { paused: f.paused, reduceMotion: reduce }, shake);
      fxMs = performance.now() - t0;
    },

    dispose() {
      disposed = true;
      const w = typeof window !== 'undefined' ? (window as unknown as { __wexFx?: typeof debug }) : null;
      if (w?.__wexFx === debug) delete w.__wexFx;
      behind.destroy({ children: true });
      front.destroy({ children: true });
      if (texture !== Texture.WHITE) texture.destroy(true);
    },
  };
}
