import type { BodyDef, StateVector, TerrainDef, Vec2 } from '../types';
import { makeRng } from '../math/rng';
import { wrapAngle } from '../math/vec2';

/**
 * Body rotation and terrain. Written by Session 0 and NOT edited during Wave 1: flight
 * physics, the flight view and the fixtures all depend on it.
 *
 * "Surface angle" is a body-fixed polar angle. "World angle" is the polar angle in the body's
 * non-rotating frame: worldAngle = surfaceAngle + bodyRotationAngle(body, ut).
 */

/** Rotation of the body-fixed frame relative to the non-rotating frame at time `ut` (rad). */
export function bodyRotationAngle(body: BodyDef, ut: number): number {
  if (body.rotationPeriod === 0) return body.rotationAtEpoch;
  return body.rotationAtEpoch + (2 * Math.PI * ut) / body.rotationPeriod;
}

/** Angular velocity of the body's rotation (rad/s, CCW positive). */
export function bodyAngularVelocity(body: BodyDef): number {
  return body.rotationPeriod === 0 ? 0 : (2 * Math.PI) / body.rotationPeriod;
}

/** Body-fixed surface angle directly below a position given in the non-rotating frame. */
export function surfaceAngleAt(body: BodyDef, pos: Vec2, ut: number): number {
  return wrapAngle(Math.atan2(pos.y, pos.x) - bodyRotationAngle(body, ut));
}

// Integer frequencies keep the terrain periodic around the body. Amplitude falls with frequency.
const TERRAIN_FREQS = [3, 7, 13, 29, 61, 127, 257, 521, 1049, 2099, 4201];
const TERRAIN_ROUGHNESS = 0.85;

/**
 * Optional terrain features beyond `TerrainDef` (Wave 3, S8). They are opt-in: a terrain
 * without them (Brindle, Pip) takes exactly the original arithmetic path. Declared here rather
 * than in `types.ts` (frozen during the wave); bodies in `src/data/system.ts` use this type.
 */
export interface TerrainDetail extends TerrainDef {
  /** Impact craters cut into the natural terrain: bowls with a raised rim, flat where the bowl
   *  reaches the datum. Radii in metres along the surface. */
  craters?: {
    count: number;
    minRadius: number;
    maxRadius: number;
    /** Bowl depth as a fraction of the crater radius (about 0.05-0.1). */
    depth: number;
  };
  /** Quantise the terrain into this many flat-topped steps with steeper risers (mesas). */
  terraces?: number;
}

interface Crater {
  /** Body-fixed surface angle of the centre. */
  angle: number;
  /** Radius as a surface angle. */
  halfAngle: number;
  /** Bowl depth and rim height (m). */
  depth: number;
  rim: number;
}

/** Crater bins around the circle: each lists the craters whose influence (2 radii) reaches it. */
const CRATER_BINS = 512;

interface TerrainTable {
  amps: number[];
  phases: number[];
  craters: Crater[];
  bins: number[][];
}
const terrainTables = new Map<string, TerrainTable>();

function buildCraters(body: BodyDef, detail: TerrainDetail): { craters: Crater[]; bins: number[][] } {
  const spec = detail.craters;
  const bins: number[][] = [];
  const craters: Crater[] = [];
  if (!spec || spec.count <= 0) return { craters, bins };
  for (let i = 0; i < CRATER_BINS; i++) bins.push([]);
  // A separate stream so craters never disturb the base terrain phases.
  const rng = makeRng((detail.seed * 7919 + 104_729) >>> 0);
  const binWidth = (2 * Math.PI) / CRATER_BINS;
  for (let i = 0; i < spec.count; i++) {
    const angle = rng() * 2 * Math.PI;
    // Many small craters, a few big ones.
    const u = rng();
    const radius = spec.minRadius * Math.pow(spec.maxRadius / spec.minRadius, u * u);
    const depth = radius * spec.depth * (0.7 + 0.6 * rng());
    const c: Crater = { angle, halfAngle: radius / body.radius, depth, rim: depth * 0.25 };
    const index = craters.push(c) - 1;
    const reach = 2 * c.halfAngle;
    const b0 = Math.floor((angle - reach) / binWidth);
    const b1 = Math.floor((angle + reach) / binWidth);
    for (let b = b0; b <= b1 && b - b0 < CRATER_BINS; b++) {
      bins[((b % CRATER_BINS) + CRATER_BINS) % CRATER_BINS].push(index);
    }
  }
  return { craters, bins };
}

function terrainTable(body: BodyDef): TerrainTable {
  const roughness = body.terrain?.roughness ?? TERRAIN_ROUGHNESS;
  const key = `${body.id}:${body.terrain?.seed ?? 0}:${roughness}`;
  let table = terrainTables.get(key);
  if (!table) {
    const rng = makeRng(body.terrain?.seed ?? 0);
    const raw = TERRAIN_FREQS.map((k) => 1 / Math.pow(k, roughness));
    const total = raw.reduce((a, b) => a + b, 0);
    const extra = body.terrain ? buildCraters(body, body.terrain as TerrainDetail) : { craters: [], bins: [] };
    table = {
      amps: raw.map((a) => a / total),
      phases: TERRAIN_FREQS.map(() => rng() * 2 * Math.PI),
      ...extra,
    };
    terrainTables.set(key, table);
  }
  return table;
}

/** Height change (m) from the craters near a surface angle. */
function craterOffset(table: TerrainTable, surfaceAngle: number): number {
  const twoPi = 2 * Math.PI;
  const a = ((surfaceAngle % twoPi) + twoPi) % twoPi;
  const bin = table.bins[Math.min(CRATER_BINS - 1, Math.floor((a / twoPi) * CRATER_BINS))];
  let dh = 0;
  for (const i of bin) {
    const c = table.craters[i];
    const x = Math.abs(wrapAngle(a - c.angle)) / c.halfAngle;
    if (x < 1) {
      // Bowl, meeting the rim at the edge.
      dh += c.depth * (x * x - 1) + c.rim * x * x * x * x;
    } else if (x < 2) {
      // Ejecta apron falling smoothly to nothing at two radii.
      const t = 1 - (x - 1);
      dh += c.rim * t * t * (3 - 2 * t);
    }
  }
  return dh;
}

/** Steps with flat tops (55% of each step) and smooth risers. Maps [0, 1] onto [0, 1]. */
function terrace(f: number, steps: number): number {
  const t = f * steps;
  const k = Math.floor(t);
  const frac = t - k;
  const s = frac < 0.55 ? 0 : (frac - 0.55) / 0.45;
  return (k + s * s * (3 - 2 * s)) / steps;
}

function rawTerrainHeight(body: BodyDef, surfaceAngle: number): number {
  const terrain = body.terrain;
  if (!terrain) return 0;
  const table = terrainTable(body);
  const { amps, phases } = table;
  let sum = 0;
  for (let i = 0; i < TERRAIN_FREQS.length; i++) {
    sum += amps[i] * Math.sin(TERRAIN_FREQS[i] * surfaceAngle + phases[i]);
  }
  const detail = terrain as TerrainDetail;
  if (!detail.terraces && table.craters.length === 0) {
    // The original path, unchanged (Brindle, Pip): sum is in [-1, 1]; map to [0, maxHeight].
    return terrain.maxHeight * 0.5 * (1 + sum);
  }
  let f = 0.5 * (1 + sum);
  if (detail.terraces) f = terrace(Math.min(1, Math.max(0, f)), detail.terraces);
  const h = terrain.maxHeight * f + (table.craters.length ? craterOffset(table, surfaceAngle) : 0);
  return Math.min(terrain.maxHeight, Math.max(0, h));
}

const smoothstep = (t: number): number => t * t * (3 - 2 * t);

/**
 * Terrain height (m) above the body's datum `radius` at a body-fixed surface angle.
 * Always within [0, terrain.maxHeight]. 0 for bodies without a solid surface.
 * Flat sites are level across +-halfWidth and blend back to natural terrain over a further
 * halfWidth on each side.
 */
export function terrainHeight(body: BodyDef, surfaceAngle: number): number {
  const terrain = body.terrain;
  if (!terrain) return 0;
  const raw = rawTerrainHeight(body, surfaceAngle);
  for (const site of terrain.flatSites) {
    const d = Math.abs(wrapAngle(surfaceAngle - site.surfaceAngle));
    if (d < 2 * site.halfWidth) {
      const siteHeight = rawTerrainHeight(body, site.surfaceAngle);
      if (d <= site.halfWidth) return siteHeight;
      const t = smoothstep((d - site.halfWidth) / site.halfWidth);
      return siteHeight + (raw - siteHeight) * t;
    }
  }
  return raw;
}

/** Altitude above the datum radius ("sea level") for a position in the body's frame. */
export function altitudeAt(body: BodyDef, pos: Vec2): number {
  return Math.hypot(pos.x, pos.y) - body.radius;
}

/** Height above the terrain directly below a position in the body's non-rotating frame. */
export function heightAboveTerrain(body: BodyDef, pos: Vec2, ut: number): number {
  return altitudeAt(body, pos) - terrainHeight(body, surfaceAngleAt(body, pos, ut));
}

/**
 * Velocity (non-rotating frame) of the co-rotating surface/air at a position. Subtract this
 * from a vessel's velocity to get its surface-relative ("air-relative") velocity.
 */
export function surfaceVelocityAt(body: BodyDef, pos: Vec2): Vec2 {
  const w = bodyAngularVelocity(body);
  return { x: -w * pos.y, y: w * pos.x };
}

/**
 * Position and velocity (non-rotating frame) of a point fixed to the rotating body, at a
 * surface angle and `heightAboveDatum` metres above the datum radius.
 */
export function surfacePoint(
  body: BodyDef,
  surfaceAngle: number,
  ut: number,
  heightAboveDatum: number,
): StateVector {
  const theta = surfaceAngle + bodyRotationAngle(body, ut);
  const r = body.radius + heightAboveDatum;
  const pos = { x: r * Math.cos(theta), y: r * Math.sin(theta) };
  return { pos, vel: surfaceVelocityAt(body, pos) };
}

/**
 * Altitude above which a coasting vessel can never touch terrain: the "safe for rails / time
 * warp" floor on airless bodies. (On bodies with air the atmosphere height also applies.)
 */
export function terrainClearanceAltitude(body: BodyDef): number {
  return body.terrain ? body.terrain.maxHeight + 500 : 0;
}
