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
  LEG_DAMPING_RATIO,
  LEG_EXTENSION_DAMPING_RATIO,
  LEG_FOOT_FRICTION,
  LEG_SPRING_HZ,
  LEG_SPRING_MAX_TILT,
  LEG_REST_LOAD,
  LEG_REST_SPEED,
  LEG_STROKE,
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
 *     `maxTouchdownSpeed`, their impulses are applied before anything else is judged. That is
 *     how legs absorb a touchdown that would break the engine bell above them. A fully deployed
 *     foot is sprung (LEG_SPRING_HZ, LEG_STROKE in constants.ts): it may sink into the ground by
 *     up to the stroke while its spring and damper slow the vessel; only past that is it rigid.
 *     A part the stroke lets reach the ground (the bell) is the legs' end stop, and its pads
 *     skid more readily than other parts (LEG_FOOT_FRICTION) rather than trip the vessel.
 *  2. Damage: any other point touching faster (relative to the ground) than its part's
 *     `crashTolerance` destroys that part and its subtree; losing the root destroys the vessel.
 *  3. Inelastic impulses with Coulomb friction at every point pressing into the ground, then the
 *     vessel is pushed out of the terrain. Nothing snaps upright: a vessel touching down tilted
 *     rocks onto its other foot, slides, or topples, as its geometry says.
 *  4. It becomes `landed` where it is, keeping its attitude (so it stands at the slope's angle),
 *     once it is nearly at rest relative to the ground AND its centre of mass lies between the
 *     outermost points supporting it (seen along gravity). A vessel balanced on one corner never
 *     settles; it falls. Settling lifts it out of its leg springs' sag.
 */

export type ContactResult = 'none' | 'touching' | 'landed' | 'crashed';

interface Contact {
  part: PartState;
  def: PartDef;
  /** One of a deployed landing leg's foot points. */
  foot: boolean;
  /** A FULLY deployed leg's foot point: sprung (see LEG_STROKE), not rigid. */
  sprung: boolean;
  /** Height of the point in the vessel's own frame (m, along the nose). */
  localY: number;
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

/**
 * Is the vessel standing up to the ground at this normal, so its legs are loaded along their
 * struts? Lying on its side, a leg's foot is just another hard point.
 */
function upright(v: VesselState, normal: Vec2): boolean {
  const noseX = -Math.sin(v.angle);
  const noseY = Math.cos(v.angle);
  return noseX * normal.x + noseY * normal.y > Math.cos(LEG_SPRING_MAX_TILT);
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
        sprung: isFootPoint(def, i) && deployFraction(p) >= 0.999 && upright(v, normal),
        localY: points[i].y,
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

/** Is a sprung foot point within its stroke (still on its spring, not bottomed out)? */
function onSpring(c: Contact): boolean {
  return c.sprung && c.depth <= LEG_STROKE;
}

/** How far a contact point is inside the ground beyond what its leg can take up (m). */
function rigidDepth(c: Contact): number {
  return c.sprung ? Math.max(c.depth - LEG_STROKE, 0) : c.depth;
}

interface Suspension {
  /**
   * Fully deployed foot points that carry the vessel standing: those within LEG_STROKE of its
   * lowest foot (a spare pair of legs higher up does not). Each carries an equal share of it.
   */
  footPoints: number;
  /** Vessel-frame height of its lowest such foot point (m; Infinity without any). */
  footY: number;
}

function suspension(v: VesselState, catalogue: PartCatalogue): Suspension {
  const ys: number[] = [];
  for (const p of v.parts) {
    const def = getPartDef(catalogue, p.defId);
    if (!def.landingLeg || deployFraction(p) < 0.999) continue;
    partContactPoints(p, def).forEach((q, i) => {
      if (isFootPoint(def, i)) ys.push(q.y);
    });
  }
  const footY = Math.min(...ys);
  return { footPoints: ys.filter((y) => y <= footY + LEG_STROKE).length, footY };
}

/**
 * A point the struts' travel can bring to the ground (an engine bell a little above the feet):
 * it is the legs' end stop. Parts higher up (a pod meeting the ground as a lander topples) are not.
 */
function endStop(c: Contact, legs: Suspension): boolean {
  return legs.footPoints > 0 && !c.foot && c.localY <= legs.footY + LEG_STROKE;
}

/**
 * Impulses with Coulomb friction at the contact points (each against its own terrain normal),
 * then push the vessel out of the ground.
 *
 * Rigid points are inelastic: their speed into the ground is stopped. A foot on its spring
 * (onSpring) is a soft constraint instead (Catto's spring-damper form for a sequential-impulse
 * solver, stable at any stiffness): its impulse is what a spring of stiffness k and damper c
 * would give over `dt` for its depth and speed, worked out implicitly. k and c come from an equal
 * share of the vessel's mass per foot point (see LEG_SPRING_HZ).
 *
 * Projected Gauss-Seidel with ACCUMULATED impulses: each point's total normal impulse stays
 * >= 0 and its friction stays within GROUND_FRICTION times that total, but a later pass may take
 * back some of what an earlier one gave. Without that, a level two-footed touchdown comes out
 * spinning, because the first point served gets all the friction.
 */
function resolveImpulses(
  v: VesselState,
  mp: MassProps,
  body: BodyDef,
  contacts: Contact[],
  dt: number,
  footPoints: number,
  endStopped = false,
): void {
  const invM = 1 / mp.mass;
  const invI = mp.inertia > 0 ? 1 / mp.inertia : 0;
  const accN = contacts.map(() => 0);
  const accT = contacts.map(() => 0);
  // Spring-damper per foot point: gamma is its compliance (an inverse mass added to the point's
  // own), bias the speed out of the ground its spring asks for at this depth.
  const share = mp.mass / Math.max(footPoints, 1);
  const omega = 2 * Math.PI * LEG_SPRING_HZ;
  const k = share * omega * omega;
  const spring = contacts.map((p) => {
    if (!onSpring(p) || dt <= 0) return null;
    // A strut that is extending (the foot leaving the ground) is damped harder than one that is
    // compressing, so a touchdown's energy goes into the leg rather than back into a bounce.
    const ratio = p.normalSpeed > 0 ? LEG_EXTENSION_DAMPING_RATIO : LEG_DAMPING_RATIO;
    const damp = 2 * ratio * share * omega;
    return { gamma: 1 / (dt * (damp + dt * k)), biasRate: k / (damp + dt * k) };
  });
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
      const invMass = invM + rn * rn * invI;
      const sp = spring[i];
      const rigidN = Math.max(accN[i] - vn / invMass, 0);
      const softN = sp ? Math.max(accN[i] - (vn - sp.biasRate * c.depth + sp.gamma * accN[i]) / (invMass + sp.gamma), 0) : 0;
      // On its end stop a strut gives no further, but its spring still pushes.
      const newN = !sp ? rigidN : endStopped ? Math.max(softN, rigidN) : softN;
      const dn = newN - accN[i];
      accN[i] = newN;
      apply(c.r, n.x * dn, n.y * dn);
      // Friction: stop it sliding, within the cone of the total normal impulse.
      rel = relVel(c);
      const rt = c.r.x * t.y - c.r.y * t.x;
      const vt = rel.x * t.x + rel.y * t.y;
      const limit = (spring[i] ? LEG_FOOT_FRICTION : GROUND_FRICTION) * accN[i];
      const newT = clamp(accT[i] - vt / (invM + rt * rt * invI), -limit, limit);
      const dt = newT - accT[i];
      accT[i] = newT;
      apply(c.r, t.x * dt, t.y * dt);
    });
  }
  const up = normalize(v.pos);
  const depth = contacts.reduce((m, c) => Math.max(m, rigidDepth(c)), 0);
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

/**
 * Have the leg springs come to rest? A strut still extending (slowly: extension is heavily
 * damped) or compressing means the vessel is not standing yet, however slowly its centre of mass
 * moves; nor is one at the bottom of its stroke, where it is momentarily still but its springs
 * push far harder than its weight. Settling then would freeze it squashed, or leaning on one
 * squashed leg. (Each foot's depth alone cannot say: how far it sinks at rest depends on how the
 * weight is shared between the feet touching. Their springs' total push can.)
 */
function legsAtRest(
  v: VesselState,
  mp: MassProps,
  body: BodyDef,
  catalogue: PartCatalogue,
  ut: number,
  dt: number,
  legs: Suspension,
): boolean {
  // The integrator is velocity Verlet: between steps a vessel resting on its springs carries the
  // first half of the next step's gravity kick, g*dt/2 upwards. One also pinned by a rigid point
  // (a strut on its end stop) has had its speed into the ground stopped outright: 0.
  const r = Math.hypot(v.pos.x, v.pos.y);
  const g = body.mu / (r * r);
  const halfKick = g * (dt / 2);
  const still = (vn: number) => Math.min(Math.abs(vn), Math.abs(vn - halfKick)) < LEG_REST_SPEED;
  const omega = 2 * Math.PI * LEG_SPRING_HZ;
  const k = (mp.mass / Math.max(legs.footPoints, 1)) * omega * omega;
  let push = 0;
  for (const c of findContacts(v, mp, body, catalogue, ut)) {
    if (!onSpring(c)) continue;
    if (!still(c.normalSpeed)) return false;
    push += k * c.depth;
  }
  return push <= LEG_REST_LOAD * mp.mass * g;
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
  dt: number,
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
  // Is anything pushing into the ground this step? A vessel only settles if so: at lift-off every
  // point is leaving, though a sprung foot may still be compressed.
  const pressed = contacts.some((c) => c.normalSpeed < 0);
  const legs = suspension(v, catalogue);

  // 1. Deployed legs take the touchdown first, if they can: their springs slow the vessel before
  // anything else is judged. Anything their travel lets reach the ground (an engine bell just
  // above the feet) is their end stop: once it touches, it and the feet are stopped rigidly in
  // the same pass, so it is not broken by a touchdown the legs are rated for.
  const feet = contacts.filter((c) => c.foot && (c.normalSpeed < 0 || onSpring(c)));
  // A leg is rated by the touchdown speed. The second foot of a touchdown arrives faster than the
  // first by the swing the first gave it; that is still the same touchdown.
  const footSpeed = (c: Contact) => (c.sprung ? Math.min(c.speed, impactSpeed) : c.speed);
  const legsFirst = feet.length > 0 && feet.every((c) => footSpeed(c) <= pointTolerance(c.part, c.def, true));
  if (legsFirst) {
    const stops = contacts.filter((c) => endStop(c, legs) && c.normalSpeed < 0);
    resolveImpulses(v, mp, body, [...feet, ...stops], dt, legs.footPoints, stops.length > 0);
    contacts = findContacts(v, mp, body, catalogue, ut);
    if (contacts.length === 0) return 'touching';
  }

  // 2. Damage.
  const broken = new Set<string>();
  let worst = 0;
  for (const c of contacts) {
    worst = Math.max(worst, c.speed);
    if (footSpeed(c) > pointTolerance(c.part, c.def, c.foot)) broken.add(c.part.id);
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

  // 3. Only points pressing into the ground hold the vessel up, and feet on their springs. One
  // that is already leaving (a lift-off from sloped ground, where a corner starts slightly
  // buried) is left alone. Feet the legs-first pass has served are not served twice.
  const holding = contacts.filter(
    (c) => !(legsFirst && (c.foot || endStop(c, legs))) && (c.normalSpeed < 0 || onSpring(c)),
  );
  if (holding.length > 0) resolveImpulses(v, mp, body, holding, dt, legs.footPoints);
  if (!pressed) return 'touching';

  // 4. At rest on a stable footing: landed, as it stands.
  const ground = surfaceVelocityAt(body, v.pos);
  const comSpeed = Math.hypot(v.vel.x - ground.x, v.vel.y - ground.y);
  if (
    !legsSwinging(v, catalogue) &&
    legsAtRest(v, mp, body, catalogue, ut, dt, legs) &&
    comSpeed < LAND_REST_SPEED &&
    Math.abs(v.angVel - bodyAngularVelocity(body)) < LAND_REST_SPIN &&
    supportIsStable(v, body, catalogue, ut, mp)
  ) {
    // Standing, the legs carry it without the sag of their springs: feet on the ground, as a
    // vessel placed on the surface stands (the least sunk foot on it, the rest within a few cm).
    const sunk = findContacts(v, mp, body, catalogue, ut).filter(onSpring);
    const sag = sunk.length > 0 ? Math.min(...sunk.map((c) => c.depth)) : 0;
    const up = normalize(v.pos);
    v.pos = { x: v.pos.x + up.x * sag, y: v.pos.y + up.y * sag };
    settle(v, body, ut, impactSpeed, events);
    return 'landed';
  }
  return 'touching';
}
