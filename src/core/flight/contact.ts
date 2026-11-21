import type { BodyDef, PartCatalogue, PartDef, PartState, SimEvent, StarSystem, Vec2, VesselState } from '../types';
import {
  altitudeAt,
  bodyAngularVelocity,
  bodyRotationAngle,
  heightAboveTerrain,
  surfaceAngleAt,
  surfaceVelocityAt,
  terrainHeight,
} from '../bodies/surface';
import { clamp, normalize, wrapAngle } from '../math/vec2';
import { deployFraction, isFootPoint, partContactPoints } from '../vessel/legs';
import { getPartDef, vesselMassProps, type MassProps } from '../vessel/massProps';
import { pointVelocity, worldOffset } from '../vessel/frame';
import { destroyParts } from '../vessel/staging';
import {
  CONTACT_ITERATIONS,
  CONTACT_SKIP_MARGIN,
  GROUND_FRICTION,
  LAND_REST_SPEED,
  LAND_REST_SPIN,
  SLOPE_BASELINE,
  SUPPORT_MARGIN,
  SUPPORT_SLOP,
  TOUCHDOWN_RESET_HEIGHT,
} from './constants';

/**
 * Terrain contact (S2, reworked by S9).
 *
 * Every part's bounding-box corners, and the two ends of each landing leg's foot pad, are tested
 * against the terrain. The ground at a contact is a plane whose normal comes from the terrain
 * height sampled SLOPE_BASELINE metres either side, so hillsides push sideways as well as up.
 *
 *  1. Legs first: if deployed feet are in the ground and none is faster than its leg's
 *     `maxTouchdownSpeed`, their impulses are applied and the vessel is lifted out on them
 *     before anything else is judged. That is how legs absorb a touchdown that would break the
 *     engine bell a few centimetres above them.
 *  2. Damage: any other point touching faster (relative to the ground) than its part's
 *     `crashTolerance` destroys that part and its subtree; losing the root destroys the vessel.
 *  3. Inelastic impulses with Coulomb friction at every point pressing into the ground, then the
 *     vessel is pushed out of the terrain. Nothing snaps upright: a vessel touching down tilted
 *     rocks onto its other foot, slides, or topples, as its geometry says.
 *  4. It becomes `landed` where it is, keeping its attitude (so it stands at the slope's angle),
 *     once it is nearly at rest relative to the ground AND its centre of mass lies between the
 *     outermost points supporting it (seen along gravity). A vessel balanced on one corner never
 *     settles; it falls.
 */

export type ContactResult = 'none' | 'touching' | 'landed' | 'crashed';

interface Contact {
  part: PartState;
  def: PartDef;
  /** One of a deployed landing leg's foot points. */
  foot: boolean;
  /** Offset of the point from the centre of mass (world frame). */
  r: Vec2;
  /** Vertical depth below the terrain (m, positive). */
  depth: number;
  /** Outward terrain normal at the point. */
  normal: Vec2;
  /** Point speed relative to the ground (m/s). */
  speed: number;
  /** Relative velocity along the normal (m/s; negative = into the ground). */
  normalSpeed: number;
}

/** Distance from the centre of mass to the farthest contact point (m). */
export function boundingRadius(v: VesselState, mp: MassProps, catalogue: PartCatalogue): number {
  let r = 0;
  for (const p of v.parts) {
    for (const q of partContactPoints(p, getPartDef(catalogue, p.defId))) {
      r = Math.max(r, Math.hypot(q.x - mp.com.x, q.y - mp.com.y));
    }
  }
  return r;
}

/**
 * Outward normal of the terrain at body-fixed surface angle `theta` (world frame), from the
 * terrain height sampled SLOPE_BASELINE metres either side.
 */
export function terrainNormal(body: BodyDef, theta: number, ut: number): Vec2 {
  const h = terrainHeight(body, theta);
  const r = body.radius + h;
  const d = SLOPE_BASELINE / r;
  const slope = (terrainHeight(body, theta + d) - terrainHeight(body, theta - d)) / (2 * SLOPE_BASELINE);
  const phi = theta + bodyRotationAngle(body, ut);
  const up = { x: Math.cos(phi), y: Math.sin(phi) };
  const east = { x: -up.y, y: up.x };
  return normalize({ x: up.x - slope * east.x, y: up.y - slope * east.y });
}

/** Local slope of the terrain (rad from level) at a surface angle. */
export function terrainSlope(body: BodyDef, theta: number): number {
  const n = terrainNormal(body, theta, 0);
  const up = { x: Math.cos(theta + bodyRotationAngle(body, 0)), y: Math.sin(theta + bodyRotationAngle(body, 0)) };
  return Math.acos(clamp(n.x * up.x + n.y * up.y, -1, 1));
}

function pointTolerance(part: PartState, def: PartDef, foot: boolean): number {
  return foot && def.landingLeg && deployFraction(part) >= 0.999 ? def.landingLeg.maxTouchdownSpeed : def.crashTolerance;
}

/** Contact points within `slop` metres of the terrain (or below it). */
function findContacts(
  v: VesselState,
  mp: MassProps,
  body: BodyDef,
  catalogue: PartCatalogue,
  ut: number,
  slop = 0,
): Contact[] {
  const out: Contact[] = [];
  for (const p of v.parts) {
    const def = getPartDef(catalogue, p.defId);
    const points = partContactPoints(p, def);
    for (let i = 0; i < points.length; i++) {
      const r = worldOffset(v, mp.com, points[i]);
      const wp = { x: v.pos.x + r.x, y: v.pos.y + r.y };
      const height = heightAboveTerrain(body, wp, ut);
      if (height >= slop) continue;
      const normal = terrainNormal(body, surfaceAngleAt(body, wp, ut), ut);
      const vp = pointVelocity(v, r);
      const ground = surfaceVelocityAt(body, wp);
      const rx = vp.x - ground.x;
      const ry = vp.y - ground.y;
      out.push({
        part: p,
        def,
        foot: isFootPoint(def, i) && deployFraction(p) > 0,
        r,
        depth: -height,
        normal,
        speed: Math.hypot(rx, ry),
        normalSpeed: rx * normal.x + ry * normal.y,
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

function settle(v: VesselState, body: BodyDef, ut: number, speed: number, events: SimEvent[]): void {
  delete v.touchdownSpeed;
  v.situation = 'landed';
  v.orbit = null;
  v.landedSurfaceAngle = surfaceAngleAt(body, v.pos, ut);
  v.vel = surfaceVelocityAt(body, v.pos);
  v.angVel = 0;
  events.push({ type: 'situationChanged', ut, vesselId: v.id, from: 'flight', to: 'landed' });
  events.push({ type: 'landed', ut, vesselId: v.id, bodyId: body.id, speed });
}

/**
 * Inelastic impulses with Coulomb friction at the contact points (each against its own terrain
 * normal), then push the vessel out of the ground.
 *
 * Projected Gauss-Seidel with ACCUMULATED impulses: each point's total normal impulse stays
 * >= 0 and its friction stays within GROUND_FRICTION times that total, but a later pass may take
 * back some of what an earlier one gave. Without that, a level two-footed touchdown comes out
 * spinning, because the first point served gets all the friction.
 */
function resolveImpulses(v: VesselState, mp: MassProps, body: BodyDef, contacts: Contact[]): void {
  const invM = 1 / mp.mass;
  const invI = mp.inertia > 0 ? 1 / mp.inertia : 0;
  const accN = contacts.map(() => 0);
  const accT = contacts.map(() => 0);
  const apply = (r: Vec2, jx: number, jy: number) => {
    v.vel = { x: v.vel.x + jx * invM, y: v.vel.y + jy * invM };
    v.angVel += (r.x * jy - r.y * jx) * invI;
  };
  const relVel = (c: Contact) => {
    const vp = pointVelocity(v, c.r);
    const ground = surfaceVelocityAt(body, { x: v.pos.x + c.r.x, y: v.pos.y + c.r.y });
    return { x: vp.x - ground.x, y: vp.y - ground.y };
  };
  for (let it = 0; it < CONTACT_ITERATIONS; it++) {
    contacts.forEach((c, i) => {
      const n = c.normal;
      const t = { x: -n.y, y: n.x };
      // Normal: stop the point moving into the ground.
      let rel = relVel(c);
      const rn = c.r.x * n.y - c.r.y * n.x;
      const vn = rel.x * n.x + rel.y * n.y;
      const newN = Math.max(accN[i] - vn / (invM + rn * rn * invI), 0);
      const dn = newN - accN[i];
      accN[i] = newN;
      apply(c.r, n.x * dn, n.y * dn);
      // Friction: stop it sliding, within the cone of the total normal impulse.
      rel = relVel(c);
      const rt = c.r.x * t.y - c.r.y * t.x;
      const vt = rel.x * t.x + rel.y * t.y;
      const limit = GROUND_FRICTION * accN[i];
      const newT = clamp(accT[i] - vt / (invM + rt * rt * invI), -limit, limit);
      const dt = newT - accT[i];
      accT[i] = newT;
      apply(c.r, t.x * dt, t.y * dt);
    });
  }
  const up = normalize(v.pos);
  const depth = contacts.reduce((m, c) => Math.max(m, c.depth), 0);
  v.pos = { x: v.pos.x + up.x * depth, y: v.pos.y + up.y * depth };
}

/**
 * Does the ground hold the vessel up where it stands? True if the centre of mass, seen along the
 * local vertical, lies between the outermost points within SUPPORT_SLOP of the terrain.
 */
export function supportIsStable(
  v: VesselState,
  body: BodyDef,
  catalogue: PartCatalogue,
  ut: number,
  mp: MassProps = vesselMassProps(v.parts, catalogue),
): boolean {
  const support = findContacts(v, mp, body, catalogue, ut, SUPPORT_SLOP);
  if (support.length < 2) return false;
  const up = normalize(v.pos);
  const east = { x: -up.y, y: up.x };
  let lo = Infinity;
  let hi = -Infinity;
  for (const c of support) {
    const s = c.r.x * east.x + c.r.y * east.y;
    lo = Math.min(lo, s);
    hi = Math.max(hi, s);
  }
  return lo < -SUPPORT_MARGIN && hi > SUPPORT_MARGIN;
}

/** Is any contact point of the vessel within SUPPORT_SLOP of the terrain (or in it)? */
export function onTheGround(
  v: VesselState,
  body: BodyDef,
  catalogue: PartCatalogue,
  ut: number,
  mp: MassProps = vesselMassProps(v.parts, catalogue),
): boolean {
  if (!body.terrain) return false;
  if (altitudeAt(body, v.pos) - boundingRadius(v, mp, catalogue) > body.terrain.maxHeight + CONTACT_SKIP_MARGIN) return false;
  return findContacts(v, mp, body, catalogue, ut, SUPPORT_SLOP).length > 0;
}

/** Is a landing leg part-way through deploying? (Its feet are still moving: do not settle.) */
function legsSwinging(v: VesselState, catalogue: PartCatalogue): boolean {
  return v.parts.some((p) => {
    if (!p.active || p.deploy === undefined || p.deploy >= 1) return false;
    return !!getPartDef(catalogue, p.defId).landingLeg;
  });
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
  if (!body) return 'none';
  if (!body.terrain) {
    // No solid surface (gas giant cloud tops, the star): reaching the datum radius is the end.
    if (altitudeAt(body, v.pos) > 0) return 'none';
    const speed = Math.hypot(v.vel.x, v.vel.y);
    events.push({ type: 'crashed', ut, vesselId: v.id, bodyId: body.id, speed });
    return 'crashed';
  }
  let mp = vesselMassProps(v.parts, catalogue);
  if (altitudeAt(body, v.pos) - boundingRadius(v, mp, catalogue) > body.terrain.maxHeight + CONTACT_SKIP_MARGIN) {
    delete v.touchdownSpeed;
    return 'none';
  }

  let contacts = findContacts(v, mp, body, catalogue, ut);
  if (contacts.length === 0) {
    if (v.touchdownSpeed !== undefined && findContacts(v, mp, body, catalogue, ut, TOUCHDOWN_RESET_HEIGHT).length === 0) {
      delete v.touchdownSpeed;
    }
    return 'none';
  }
  // The touchdown speed is the first contact's, not what is left after rocking or sliding. Only
  // a point pressing into the ground starts a touchdown (not one leaving it, as at lift-off).
  const contactSpeed = contacts.reduce((m, c) => Math.max(m, c.speed), 0);
  if (v.touchdownSpeed === undefined && contacts.some((c) => c.normalSpeed < 0)) v.touchdownSpeed = contactSpeed;
  const impactSpeed = v.touchdownSpeed ?? contactSpeed;

  // 1. Deployed legs take the touchdown first, if they can.
  const feet = contacts.filter((c) => c.foot && c.normalSpeed < 0);
  if (feet.length > 0 && feet.every((c) => c.speed <= pointTolerance(c.part, c.def, true))) {
    resolveImpulses(v, mp, body, feet);
    contacts = findContacts(v, mp, body, catalogue, ut);
    if (contacts.length === 0) return 'touching';
  }

  // 2. Damage.
  const broken = new Set<string>();
  let worst = 0;
  for (const c of contacts) {
    worst = Math.max(worst, c.speed);
    if (c.speed > pointTolerance(c.part, c.def, c.foot)) broken.add(c.part.id);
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

  // 3. Only points pressing into the ground hold the vessel up. One that is already leaving (a
  // lift-off from sloped ground, where a corner starts slightly buried) is left alone.
  contacts = contacts.filter((c) => c.normalSpeed < 0);
  if (contacts.length === 0) return 'touching';
  resolveImpulses(v, mp, body, contacts);

  // 4. At rest on a stable footing: landed, as it stands.
  const ground = surfaceVelocityAt(body, v.pos);
  const comSpeed = Math.hypot(v.vel.x - ground.x, v.vel.y - ground.y);
  if (
    !legsSwinging(v, catalogue) &&
    comSpeed < LAND_REST_SPEED &&
    Math.abs(v.angVel - bodyAngularVelocity(body)) < LAND_REST_SPIN &&
    supportIsStable(v, body, catalogue, ut, mp)
  ) {
    settle(v, body, ut, impactSpeed, events);
    return 'landed';
  }
  return 'touching';
}
