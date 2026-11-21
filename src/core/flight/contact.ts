import type { BodyDef, PartCatalogue, SimEvent, StarSystem, Vec2, VesselState } from '../types';
import {
  altitudeAt,
  bodyAngularVelocity,
  heightAboveTerrain,
  surfaceAngleAt,
  surfaceVelocityAt,
} from '../bodies/surface';
import { clamp, normalize, wrapAngle } from '../math/vec2';
import { getPartDef, vesselMassProps, type MassProps } from '../vessel/massProps';
import { pointVelocity, worldOffset } from '../vessel/frame';
import { destroyParts } from '../vessel/staging';
import { placeOnSurface } from '../vessel/surfacePlacement';
import {
  CONTACT_ITERATIONS,
  CONTACT_SKIP_MARGIN,
  GROUND_FRICTION,
  LAND_MAX_TILT,
  LAND_REST_SPEED,
  LAND_REST_SPIN,
} from './constants';

/**
 * Terrain contact (S2).
 *
 * Every part's four bounding-box corners are tested against the terrain. A part touching the
 * ground faster (relative to the ground) than its `crashTolerance` is destroyed with everything
 * below it; losing the root destroys the vessel. Destroyed parts absorb nothing: the rest of the
 * vessel carries on and may hit the ground itself a moment later.
 *
 * What survives:
 *  - upright (nose within LAND_MAX_TILT of local vertical): snaps upright onto the terrain and
 *    becomes `landed`.
 *  - not upright: an inelastic impulse with friction at the contact corners, so the vessel
 *    topples; once it is nearly at rest relative to the ground it becomes `landed` where it lies.
 * Simplification: the ground normal is the local vertical (slopes are ignored).
 */

export type ContactResult = 'none' | 'touching' | 'landed' | 'crashed';

interface Contact {
  partId: string;
  /** Offset of the corner from the centre of mass (world frame). */
  r: Vec2;
  /** Depth below the terrain (m, positive). */
  depth: number;
  /** Corner speed relative to the ground (m/s). */
  speed: number;
  /** Corner velocity relative to the ground along the local vertical (m/s; negative = into it). */
  normalSpeed: number;
}

/** Distance from the centre of mass to the farthest part corner (m). */
export function boundingRadius(v: VesselState, mp: MassProps, catalogue: PartCatalogue): number {
  let r = 0;
  for (const p of v.parts) {
    const { w, h } = getPartDef(catalogue, p.defId).size;
    const d = Math.hypot(p.pos.x - mp.com.x, p.pos.y - mp.com.y) + Math.hypot(w, h) / 2;
    if (d > r) r = d;
  }
  return r;
}

function findContacts(
  v: VesselState,
  mp: MassProps,
  body: BodyDef,
  catalogue: PartCatalogue,
  ut: number,
): Contact[] {
  const out: Contact[] = [];
  for (const p of v.parts) {
    const { w, h } = getPartDef(catalogue, p.defId).size;
    for (let i = 0; i < 4; i++) {
      const local = { x: p.pos.x + (i & 1 ? w / 2 : -w / 2), y: p.pos.y + (i & 2 ? h / 2 : -h / 2) };
      const r = worldOffset(v, mp.com, local);
      const wp = { x: v.pos.x + r.x, y: v.pos.y + r.y };
      const height = heightAboveTerrain(body, wp, ut);
      if (height >= 0) continue;
      const vp = pointVelocity(v, r);
      const ground = surfaceVelocityAt(body, wp);
      const rx = vp.x - ground.x;
      const ry = vp.y - ground.y;
      const rr = Math.hypot(wp.x, wp.y);
      out.push({
        partId: p.id,
        r,
        depth: -height,
        speed: Math.hypot(rx, ry),
        normalSpeed: (rx * wp.x + ry * wp.y) / rr,
      });
    }
  }
  return out;
}

/** Angle between the nose and the local vertical at the vessel's position (rad, >= 0). */
export function tiltFromVertical(v: VesselState): number {
  const upright = Math.atan2(v.pos.y, v.pos.x) - Math.PI / 2;
  return Math.abs(wrapAngle(v.angle - upright));
}

function settle(
  v: VesselState,
  body: BodyDef,
  ut: number,
  speed: number,
  events: SimEvent[],
): void {
  v.situation = 'landed';
  v.orbit = null;
  events.push({ type: 'situationChanged', ut, vesselId: v.id, from: 'flight', to: 'landed' });
  events.push({ type: 'landed', ut, vesselId: v.id, bodyId: body.id, speed });
}

/** Inelastic impulses with Coulomb friction at the contact corners; pushes the vessel out. */
function resolveImpulses(v: VesselState, mp: MassProps, body: BodyDef, contacts: Contact[]): void {
  const up = normalize(v.pos);
  const tangent = { x: -up.y, y: up.x };
  const invM = 1 / mp.mass;
  const invI = mp.inertia > 0 ? 1 / mp.inertia : 0;
  for (let it = 0; it < CONTACT_ITERATIONS; it++) {
    for (const c of contacts) {
      const vp = pointVelocity(v, c.r);
      const ground = surfaceVelocityAt(body, { x: v.pos.x + c.r.x, y: v.pos.y + c.r.y });
      const rel = { x: vp.x - ground.x, y: vp.y - ground.y };
      const vn = rel.x * up.x + rel.y * up.y;
      if (vn >= 0) continue;
      const rn = c.r.x * up.y - c.r.y * up.x;
      const jn = -vn / (invM + rn * rn * invI);
      const vt = rel.x * tangent.x + rel.y * tangent.y;
      const rt = c.r.x * tangent.y - c.r.y * tangent.x;
      const jt = clamp(-vt / (invM + rt * rt * invI), -GROUND_FRICTION * jn, GROUND_FRICTION * jn);
      const jx = up.x * jn + tangent.x * jt;
      const jy = up.y * jn + tangent.y * jt;
      v.vel = { x: v.vel.x + jx * invM, y: v.vel.y + jy * invM };
      v.angVel += (c.r.x * jy - c.r.y * jx) * invI;
    }
  }
  const depth = contacts.reduce((m, c) => Math.max(m, c.depth), 0);
  v.pos = { x: v.pos.x + up.x * depth, y: v.pos.y + up.y * depth };
}

/**
 * Test a flying vessel against the terrain at time `ut` and resolve what happens. On 'crashed'
 * the caller removes the vessel (the `crashed` event has been emitted here).
 */
export function resolveTerrainContact(
  v: VesselState,
  system: StarSystem,
  catalogue: PartCatalogue,
  ut: number,
  events: SimEvent[],
): ContactResult {
  const body = system.bodies[v.parentBodyId];
  if (!body?.terrain) return 'none';
  let mp = vesselMassProps(v.parts, catalogue);
  if (altitudeAt(body, v.pos) - boundingRadius(v, mp, catalogue) > body.terrain.maxHeight + CONTACT_SKIP_MARGIN) {
    return 'none';
  }

  let contacts = findContacts(v, mp, body, catalogue, ut);
  if (contacts.length === 0) return 'none';

  const broken = new Set<string>();
  let worst = 0;
  for (const c of contacts) {
    worst = Math.max(worst, c.speed);
    const tolerance = getPartDef(catalogue, v.parts.find((p) => p.id === c.partId)!.defId).crashTolerance;
    if (c.speed > tolerance) broken.add(c.partId);
  }
  if (broken.size > 0) {
    if (destroyParts(v, broken, catalogue, ut, events)) {
      events.push({ type: 'crashed', ut, vesselId: v.id, bodyId: body.id, speed: worst });
      return 'crashed';
    }
    mp = vesselMassProps(v.parts, catalogue);
    contacts = findContacts(v, mp, body, catalogue, ut);
    if (contacts.length === 0) return 'touching';
  }

  // Only corners pressing into the ground hold the vessel up. One that is already leaving (a
  // lift-off from sloped ground, where a bottom corner starts slightly buried) is left alone.
  contacts = contacts.filter((c) => c.normalSpeed < 0);
  if (contacts.length === 0) return 'touching';

  const speed = contacts.reduce((m, c) => Math.max(m, c.speed), 0);
  if (tiltFromVertical(v) <= LAND_MAX_TILT) {
    placeOnSurface(v, system, catalogue, body.id, surfaceAngleAt(body, v.pos, ut), ut);
    v.situation = 'flight'; // placeOnSurface sets 'landed'; settle() records the change
    settle(v, body, ut, speed, events);
    return 'landed';
  }

  resolveImpulses(v, mp, body, contacts);
  const ground = surfaceVelocityAt(body, v.pos);
  const comSpeed = Math.hypot(v.vel.x - ground.x, v.vel.y - ground.y);
  if (comSpeed < LAND_REST_SPEED && Math.abs(v.angVel - bodyAngularVelocity(body)) < LAND_REST_SPIN) {
    v.landedSurfaceAngle = surfaceAngleAt(body, v.pos, ut);
    v.vel = ground;
    v.angVel = 0;
    settle(v, body, ut, speed, events);
    return 'landed';
  }
  return 'touching';
}
