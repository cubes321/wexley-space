import type { BodyDef, PartCatalogue, SimEvent, StarSystem, Vec2, VesselState } from '../types';
import { airPressure } from '../bodies/atmosphere';
import {
  altitudeAt,
  bodyAngularVelocity,
  bodyRotationAngle,
  surfaceAngleAt,
  surfaceVelocityAt,
} from '../bodies/surface';
import { noseDir, wrapAngle } from '../math/vec2';
import { vesselMassProps, type MassProps } from '../vessel/massProps';
import { shiftCentreOfMass, worldOffset } from '../vessel/frame';
import { destroyParts } from '../vessel/staging';
import { aeroForces, overspeedParachutes } from './aero';
import { onTheGround, resolveTerrainContact } from './contact';
import { controlCommand, wheelTorque } from './control';
import { burnEngines, peekThrust, type EngineBurn } from './propulsion';
import { advanceDeployment } from '../vessel/legs';
import { AERO_MAX_STIFFNESS_PER_SUBSTEP, MAX_SUBSTEPS, PARACHUTE_DEPLOY_TIME } from './constants';

/**
 * Integrating one vessel through one physics step (S2).
 *
 * Translation uses velocity Verlet (kick-drift-kick) with gravity re-evaluated at the new
 * position: symplectic for the point-mass gravity, so a coasting orbit keeps its energy over
 * many revolutions. Thrust and drag are evaluated once at the start of a (sub)step and held.
 * Rotation is semi-implicit Euler. Mass changes from burnt propellant are applied with the mean
 * mass of the step, and the centre-of-mass shift is folded back into `pos`/`vel` afterwards.
 *
 * Gravity is the parent body's point mass only (no SOI changes; S5 adds those).
 */

export type FlightOutcome = 'flight' | 'landed' | 'removed';

export interface StepContext {
  system: StarSystem;
  catalogue: PartCatalogue;
  events: SimEvent[];
}

export function gravityAt(body: BodyDef, pos: Vec2): Vec2 {
  const r2 = pos.x * pos.x + pos.y * pos.y;
  const r = Math.sqrt(r2);
  if (r === 0) return { x: 0, y: 0 };
  const k = -body.mu / (r2 * r);
  return { x: k * pos.x, y: k * pos.y };
}

/** Gimbal sense: +1 if a positive gimbal deflection turns the vessel CCW. */
function gimbalSense(burn: EngineBurn, com: Vec2): number {
  // In the vessel frame a thrust direction rotated CCW by d from +y, applied at local y offset
  // ry from the centre of mass, gives torque ~ T * ry * d.
  const ry = burn.part.pos.y - com.y;
  return ry > 1e-9 ? 1 : ry < -1e-9 ? -1 : 0;
}

/** Tear off over-speed parachutes. Returns false if that somehow destroyed the root. */
function checkParachutes(v: VesselState, mp: MassProps, body: BodyDef, ctx: StepContext, ut: number): boolean {
  const torn = overspeedParachutes(v, mp, body, ctx.catalogue);
  if (torn.length === 0) return true;
  if (destroyParts(v, torn, ctx.catalogue, ut, ctx.events)) {
    ctx.events.push({ type: 'vesselRemoved', ut, vesselId: v.id, reason: 'destroyed' });
    return false;
  }
  return true;
}

/** How many sub-steps `dt` needs for aerodynamics to stay stable. */
function substepCount(v: VesselState, body: BodyDef, ctx: StepContext, dt: number): number {
  const mp = vesselMassProps(v.parts, ctx.catalogue);
  const { stiffness } = aeroForces(v, mp, body, ctx.catalogue);
  const n = Math.ceil((stiffness * dt) / AERO_MAX_STIFFNESS_PER_SUBSTEP);
  return Math.min(Math.max(n, 1), MAX_SUBSTEPS);
}

/** Forces, propellant and motion for `h` seconds. Returns false if the vessel was destroyed. */
function integrate(v: VesselState, h: number, rotate: number, body: BodyDef, ctx: StepContext, ut: number): boolean {
  let mp0 = vesselMassProps(v.parts, ctx.catalogue);
  if (!checkParachutes(v, mp0, body, ctx, ut)) return false;
  mp0 = vesselMassProps(v.parts, ctx.catalogue);
  if (mp0.mass <= 0) return true;

  const pressure = airPressure(body, altitudeAt(body, v.pos));
  const burns = burnEngines(v, ctx.catalogue, pressure, h, ut, ctx.events);
  const mp1 = vesselMassProps(v.parts, ctx.catalogue);

  // Actuators. Gimbal authority only exists while an engine is actually pushing.
  const wheels = wheelTorque(v, ctx.catalogue);
  let gimbalAuthority = 0;
  for (const b of burns) {
    gimbalAuthority += b.thrust * Math.abs(b.part.pos.y - mp0.com.y) * Math.sin(b.spec.gimbal) * Math.abs(gimbalSense(b, mp0.com));
  }
  // Resting on the ground with no engine pushing and no hand on the stick, SAS lets go (S9):
  // otherwise "hold" can balance a lander on one foot on a slope indefinitely. Hold re-targets to
  // the attitude it rests at, so a later lift-off does not lurch back to the old heading.
  const grounded = burns.length === 0 && rotate === 0 && v.sasMode !== 'off' && onTheGround(v, body, ctx.catalogue, ut, mp0);
  if (grounded && v.sasMode === 'hold') v.sasTarget = v.angle;
  const u = grounded ? 0 : controlCommand(v, body, rotate, wheels + gimbalAuthority, mp0.inertia);

  let fx = 0;
  let fy = 0;
  let torque = u * wheels;
  for (const b of burns) {
    const deflection = u * b.spec.gimbal * gimbalSense(b, mp0.com);
    const dir = noseDir(v.angle + deflection);
    const f = { x: dir.x * b.thrust, y: dir.y * b.thrust };
    const r = worldOffset(v, mp0.com, b.part.pos);
    fx += f.x;
    fy += f.y;
    torque += r.x * f.y - r.y * f.x;
  }
  const aero = aeroForces(v, mp0, body, ctx.catalogue);
  fx += aero.force.x;
  fy += aero.force.y;
  torque += aero.torque;

  // Translation: velocity Verlet, non-gravitational acceleration held over the step.
  const mass = (mp0.mass + mp1.mass) / 2;
  const ax = fx / mass;
  const ay = fy / mass;
  const g0 = gravityAt(body, v.pos);
  let vx = v.vel.x + (g0.x + ax) * (h / 2);
  let vy = v.vel.y + (g0.y + ay) * (h / 2);
  v.pos = { x: v.pos.x + vx * h, y: v.pos.y + vy * h };
  const g1 = gravityAt(body, v.pos);
  vx += (g1.x + ax) * (h / 2);
  vy += (g1.y + ay) * (h / 2);
  v.vel = { x: vx, y: vy };

  // Rotation: semi-implicit Euler.
  if (mp0.inertia > 0) v.angVel += (torque / mp0.inertia) * h;
  v.angle = wrapAngle(v.angle + v.angVel * h);

  shiftCentreOfMass(v, mp0.com, mp1.com);
  return true;
}

/**
 * Advance a vessel in `flight` by `dt` (normally PHYSICS_DT), splitting the step if the
 * aerodynamics are stiff. `ut` is the time at the start of the step.
 */
export function stepFlight(v: VesselState, dt: number, rotate: number, ctx: StepContext, ut: number): FlightOutcome {
  const body = ctx.system.bodies[v.parentBodyId];
  if (!body) throw new Error(`Vessel ${v.id} orbits unknown body ${v.parentBodyId}`);
  advanceDeployment(v.parts, ctx.catalogue, dt, PARACHUTE_DEPLOY_TIME);
  const n = substepCount(v, body, ctx, dt);
  const h = dt / n;
  for (let i = 0; i < n; i++) {
    const t0 = ut + i * h;
    if (!integrate(v, h, rotate, body, ctx, t0)) return 'removed';
    const contact = resolveTerrainContact(v, ctx.system, ctx.catalogue, t0 + h, ctx.events, h);
    if (contact === 'crashed') {
      ctx.events.push({ type: 'vesselRemoved', ut: t0 + h, vesselId: v.id, reason: 'crashed' });
      return 'removed';
    }
    if (contact === 'landed') return 'landed';
  }
  return 'flight';
}

/**
 * Net outward acceleration (m/s^2) a landed vessel's engines would give it, counting gravity
 * and the centrifugal effect of riding the rotating surface. Positive means lift-off.
 */
function liftoffMargin(v: VesselState, mp: MassProps, body: BodyDef, burns: EngineBurn[]): number {
  if (burns.length === 0 || mp.mass <= 0) return -Infinity;
  const r = Math.hypot(v.pos.x, v.pos.y);
  const up = { x: v.pos.x / r, y: v.pos.y / r };
  const nose = noseDir(v.angle);
  let thrust = 0;
  for (const b of burns) thrust += b.thrust;
  const w = bodyAngularVelocity(body);
  return (thrust * (nose.x * up.x + nose.y * up.y)) / mp.mass - body.mu / (r * r) + w * w * r;
}

/**
 * Advance a `landed` vessel by `dt`. It rides the rotating surface rigidly (keeping its
 * height and tilt); engines burn propellant; if their thrust beats weight it lifts off, turns
 * into `flight` and is integrated for this step instead. `ut` is the start of the step.
 */
export function stepLanded(v: VesselState, dt: number, rotate: number, ctx: StepContext, ut: number): FlightOutcome {
  const body = ctx.system.bodies[v.parentBodyId];
  if (!body) throw new Error(`Vessel ${v.id} is landed on unknown body ${v.parentBodyId}`);
  const mp0 = vesselMassProps(v.parts, ctx.catalogue);
  const pressure = airPressure(body, altitudeAt(body, v.pos));

  if (liftoffMargin(v, mp0, body, peekThrust(v, ctx.catalogue, pressure)) > 0) {
    v.situation = 'flight';
    v.landedSurfaceAngle = null;
    v.angVel = bodyAngularVelocity(body);
    v.vel = surfaceVelocityAt(body, v.pos);
    ctx.events.push({ type: 'situationChanged', ut, vesselId: v.id, from: 'landed', to: 'flight' });
    return stepFlight(v, dt, rotate, ctx, ut);
  }

  // Engines too weak to lift off still burn; a parachute opened on the ground still unfurls.
  advanceDeployment(v.parts, ctx.catalogue, dt, PARACHUTE_DEPLOY_TIME);
  burnEngines(v, ctx.catalogue, pressure, dt, ut, ctx.events);
  const mp1 = vesselMassProps(v.parts, ctx.catalogue);
  let surfaceAngle = v.landedSurfaceAngle;
  if (surfaceAngle === null || mp1.com.x !== mp0.com.x || mp1.com.y !== mp0.com.y) {
    v.angVel = 0;
    shiftCentreOfMass(v, mp0.com, mp1.com);
    surfaceAngle = surfaceAngleAt(body, v.pos, ut);
  }

  // Rigid co-rotation with the body: same radius, same tilt from local vertical.
  const radius = Math.hypot(v.pos.x, v.pos.y);
  const polar = Math.atan2(v.pos.y, v.pos.x);
  const tilt = v.angle - (polar - Math.PI / 2);
  const newPolar = surfaceAngle + bodyRotationAngle(body, ut + dt);
  v.pos = { x: radius * Math.cos(newPolar), y: radius * Math.sin(newPolar) };
  v.vel = surfaceVelocityAt(body, v.pos);
  v.angle = newPolar - Math.PI / 2 + wrapAngle(tilt);
  v.angVel = 0;
  v.landedSurfaceAngle = surfaceAngle;
  return 'landed';
}
