import type { BodyDef, StateVector, Vec2 } from '../types';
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

interface TerrainTable {
  amps: number[];
  phases: number[];
}
const terrainTables = new Map<string, TerrainTable>();

function terrainTable(body: BodyDef): TerrainTable {
  const key = `${body.id}:${body.terrain?.seed ?? 0}`;
  let table = terrainTables.get(key);
  if (!table) {
    const rng = makeRng(body.terrain?.seed ?? 0);
    const raw = TERRAIN_FREQS.map((k) => 1 / Math.pow(k, TERRAIN_ROUGHNESS));
    const total = raw.reduce((a, b) => a + b, 0);
    table = {
      amps: raw.map((a) => a / total),
      phases: TERRAIN_FREQS.map(() => rng() * 2 * Math.PI),
    };
    terrainTables.set(key, table);
  }
  return table;
}

function rawTerrainHeight(body: BodyDef, surfaceAngle: number): number {
  const terrain = body.terrain;
  if (!terrain) return 0;
  const { amps, phases } = terrainTable(body);
  let sum = 0;
  for (let i = 0; i < TERRAIN_FREQS.length; i++) {
    sum += amps[i] * Math.sin(TERRAIN_FREQS[i] * surfaceAngle + phases[i]);
  }
  // sum is in [-1, 1]; map to [0, maxHeight].
  return terrain.maxHeight * 0.5 * (1 + sum);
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
