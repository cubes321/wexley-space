import type { BodyDef, BodyId, OrbitElements, PartCatalogue, SimEvent, StarSystem, VesselState } from '../types';
import { airPressure } from '../bodies/atmosphere';
import { altitudeAt, terrainClearanceAltitude } from '../bodies/surface';
import { wrapAngle } from '../math/vec2';
import { bodyStateAt, childBodies, convertFrame, descentTime, elementsToState, nextSoiTransition, stateToElements } from '../orbit';
import { sasTargetAngle } from './control';
import { peekThrust } from './propulsion';
import { RAILS_ATTITUDE_TOL, RAILS_ENTRY_MARGIN, RAILS_SPIN_TOL } from './constants';

/**
 * Rails (S5): a coasting vessel is moved along a Kepler orbit analytically instead of being
 * force-integrated. That is what allows time warp of 10x and more.
 *
 * While on rails `vessel.orbit` is the source of truth and is never re-fitted; `pos`/`vel` are
 * recomputed from it (`elementsToState`) for renderers and the HUD. Attitude on rails: with SAS
 * off the vessel keeps turning at `angVel`; with SAS on it holds the SAS target.
 */

/**
 * Altitude (m above the datum) below which nothing may be on rails: the top of the atmosphere
 * or the terrain-clearance altitude, whichever is higher.
 */
export function railsFloorAltitude(body: BodyDef): number {
  return Math.max(body.atmosphere?.height ?? 0, terrainClearanceAltitude(body));
}

/** Radius (m from the body's centre) of the rails floor. */
export function railsFloorRadius(body: BodyDef): number {
  return body.radius + railsFloorAltitude(body);
}

/** Is any engine on the vessel pushing (solid motors ignore the throttle)? */
export function isThrusting(v: VesselState, body: BodyDef, catalogue: PartCatalogue): boolean {
  return peekThrust(v, catalogue, airPressure(body, altitudeAt(body, v.pos))).length > 0;
}

/**
 * Would SAS still be turning this vessel? True while the nose is off the SAS target or the
 * vessel is still spinning with SAS on. With SAS off nothing is demanded (it keeps its spin).
 */
export function attitudeDemand(v: VesselState, body: BodyDef): boolean {
  if (v.sasMode === 'off') return false;
  const target = sasTargetAngle(v, body);
  if (target === null) return Math.abs(v.angVel) > RAILS_SPIN_TOL;
  return Math.abs(wrapAngle(target - v.angle)) > RAILS_ATTITUDE_TOL || Math.abs(v.angVel) > RAILS_SPIN_TOL;
}

/**
 * May this `flight` vessel go on rails now? No thrust, above the rails floor (plus a margin), and
 * (for the vessel being flown) no rotate input and SAS settled.
 */
export function canEnterRails(
  v: VesselState,
  body: BodyDef,
  catalogue: PartCatalogue,
  opts: { rotate: number; checkAttitude: boolean },
): boolean {
  if (v.situation !== 'flight') return false;
  if (altitudeAt(body, v.pos) <= railsFloorAltitude(body) + RAILS_ENTRY_MARGIN) return false;
  if (opts.rotate !== 0) return false;
  if (isThrusting(v, body, catalogue)) return false;
  if (opts.checkAttitude && attitudeDemand(v, body)) return false;
  return true;
}

/** Hold the SAS target on rails (SAS on), or keep spinning at angVel for `dt` seconds (SAS off). */
function railsAttitude(v: VesselState, body: BodyDef, dt: number): void {
  if (v.sasMode === 'off') {
    if (v.angVel !== 0 && dt > 0) v.angle = wrapAngle(v.angle + v.angVel * dt);
    return;
  }
  const target = sasTargetAngle(v, body);
  if (target !== null) v.angle = wrapAngle(target);
  v.angVel = 0;
}

/** Put a vessel on rails at `ut`: fit its orbit to its current state. */
export function enterRails(v: VesselState, body: BodyDef, ut: number, events: SimEvent[]): void {
  const from = v.situation;
  // Nothing thrusts on rails, and engines are not stepped there, so the flags cannot go stale.
  for (const p of v.parts) if (p.burning) p.burning = false;
  v.orbit = stateToElements({ pos: v.pos, vel: v.vel }, body.mu, ut);
  v.situation = 'rails';
  v.landedSurfaceAngle = null;
  railsAttitude(v, body, 0);
  events.push({ type: 'situationChanged', ut, vesselId: v.id, from, to: 'rails' });
}

/** Take a vessel off rails at `ut` (its pos/vel must already be current). */
export function leaveRails(v: VesselState, ut: number, events: SimEvent[]): void {
  if (v.situation !== 'rails') return;
  v.situation = 'flight';
  v.orbit = null;
  events.push({ type: 'situationChanged', ut, vesselId: v.id, from: 'rails', to: 'flight' });
}

/** Move a rails vessel to `ut` along its orbit. `dt` is the time since its last update. */
export function propagateRails(v: VesselState, body: BodyDef, ut: number, dt: number): void {
  if (v.situation !== 'rails' || !v.orbit) return;
  const sv = elementsToState(v.orbit, body.mu, ut);
  v.pos = sv.pos;
  v.vel = sv.vel;
  railsAttitude(v, body, dt);
}

export type RailsEvent =
  | { ut: number; kind: 'soi'; toBodyId: BodyId; direction: 'enter' | 'exit' }
  | { ut: number; kind: 'floor' };

/**
 * The next thing that happens to a rails vessel in [fromUt, toUt]: an SOI change, or descent
 * through the rails floor (atmosphere entry / terrain clearance). null if nothing does.
 */
export function nextRailsEvent(system: StarSystem, v: VesselState, fromUt: number, toUt: number): RailsEvent | null {
  const el: OrbitElements | null = v.orbit;
  if (v.situation !== 'rails' || !el || !(toUt >= fromUt)) return null;
  const body = system.bodies[v.parentBodyId];
  const tFloor = descentTime(el, body.mu, railsFloorRadius(body), fromUt);
  const soi = nextSoiTransition(system, body.id, el, fromUt, Math.min(toUt, tFloor));
  if (soi && soi.ut <= tFloor) return { ut: soi.ut, kind: 'soi', toBodyId: soi.bodyId, direction: soi.kind };
  if (tFloor <= toUt) return { ut: tFloor, kind: 'floor' };
  return null;
}

/**
 * Re-express a vessel in another body's frame at `ut` and emit `soiChanged`. A rails vessel
 * gets its orbit re-fitted around the new body.
 */
export function changeSoi(system: StarSystem, v: VesselState, toBodyId: BodyId, ut: number, events: SimEvent[]): void {
  const from = v.parentBodyId;
  const sv = convertFrame(system, { pos: v.pos, vel: v.vel }, from, toBodyId, ut);
  v.parentBodyId = toBodyId;
  v.pos = sv.pos;
  v.vel = sv.vel;
  if (v.situation === 'rails') v.orbit = stateToElements(sv, system.bodies[toBodyId].mu, ut);
  events.push({ type: 'soiChanged', ut, vesselId: v.id, from, to: toBodyId });
}

/**
 * For a force-integrated vessel: the body whose SOI it has just moved into (its parent's parent,
 * or one of its parent's children), or null if it is still in its parent's SOI.
 */
export function flightSoiChange(system: StarSystem, v: VesselState, ut: number): BodyId | null {
  const body = system.bodies[v.parentBodyId];
  const r = Math.hypot(v.pos.x, v.pos.y);
  if (body.parent !== null && r > body.soiRadius) {
    const rv = v.pos.x * v.vel.x + v.pos.y * v.vel.y;
    if (rv > 0) return body.parent;
  }
  for (const child of childBodies(system, body.id)) {
    const c = bodyStateAt(system, child.id, ut);
    const dx = v.pos.x - c.pos.x;
    const dy = v.pos.y - c.pos.y;
    if (Math.hypot(dx, dy) < child.soiRadius) return child.id;
  }
  return null;
}
