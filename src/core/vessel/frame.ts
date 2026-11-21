import type { Vec2, VesselState } from '../types';

/**
 * Vessel-frame helpers (S2). A part-local point `p` sits at
 * `vessel.pos + rotate(p - com, vessel.angle)` in the parent body's frame.
 */

/** Offset from the centre of mass to a vessel-local point, rotated into the world frame. */
export function worldOffset(v: Pick<VesselState, 'angle'>, com: Vec2, local: Vec2): Vec2 {
  const dx = local.x - com.x;
  const dy = local.y - com.y;
  const c = Math.cos(v.angle);
  const s = Math.sin(v.angle);
  return { x: dx * c - dy * s, y: dx * s + dy * c };
}

/** World position (parent-body frame) of a vessel-local point. */
export function localToWorld(v: Pick<VesselState, 'angle' | 'pos'>, com: Vec2, local: Vec2): Vec2 {
  const r = worldOffset(v, com, local);
  return { x: v.pos.x + r.x, y: v.pos.y + r.y };
}

/** Velocity of a point rigidly attached to the vessel, at world offset `r` from the centre of mass. */
export function pointVelocity(v: Pick<VesselState, 'vel' | 'angVel'>, r: Vec2): Vec2 {
  return { x: v.vel.x - v.angVel * r.y, y: v.vel.y + v.angVel * r.x };
}

/**
 * The centre of mass moved inside the vessel (propellant burnt, parts lost) from `oldCom` to
 * `newCom` (both vessel-local) while the parts stayed put. Re-express `pos` and `vel` so that
 * they describe the new centre of mass of the same rigid body. Mutates `v`.
 */
export function shiftCentreOfMass(v: VesselState, oldCom: Vec2, newCom: Vec2): void {
  if (oldCom.x === newCom.x && oldCom.y === newCom.y) return;
  const r = worldOffset(v, oldCom, newCom);
  const vel = pointVelocity(v, r);
  v.pos = { x: v.pos.x + r.x, y: v.pos.y + r.y };
  v.vel = vel;
}
