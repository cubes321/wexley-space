import type { BodyDef, PartCatalogue, PartState, Vec2, VesselState } from '../types';
import { airDensity } from '../bodies/atmosphere';
import { altitudeAt, surfaceVelocityAt } from '../bodies/surface';
import { deployFraction } from '../vessel/legs';
import { getPartDef, type MassProps } from '../vessel/massProps';
import { pointVelocity, worldOffset } from '../vessel/frame';
import { FIN_LATERAL_FACTOR } from './constants';

/**
 * Aerodynamics (S2). Each part feels drag `0.5 * rho * |v_air|^2 * cdA` opposite its own
 * air-relative velocity, applied at the part's centre, so drag also produces torque: fins at the
 * back stabilise, a parachute at the top hangs the vessel beneath it, and a spinning vessel is
 * damped. The air co-rotates with the body (`surfaceVelocityAt`). A deployed parachute uses
 * `deployedCdA`, reached gradually as it opens (S9, `partCdA`). Simplification: cdA does not
 * depend on the angle of attack, except that fins
 * also resist flow across the vessel (FIN_LATERAL_FACTOR), which is what makes them stabilise.
 */

export interface AeroResult {
  force: Vec2;
  /** About the centre of mass, CCW positive (N*m). */
  torque: number;
  /**
   * Fastest linearised aerodynamic rate on the vessel (1/s): translational damping, rotational
   * damping, or weathervane frequency, whichever is largest. rate * dt must stay small for the
   * explicit step to be stable; the integrator splits the step when it is not.
   */
  stiffness: number;
}

const NO_AERO: AeroResult = { force: { x: 0, y: 0 }, torque: 0, stiffness: 0 };

/**
 * Drag area a part presents right now. A parachute opening (S9) grows from its packed cdA to
 * `deployedCdA` with the square of its deployment fraction (canopy area ~ radius^2).
 */
export function partCdA(catalogue: PartCatalogue, part: Pick<PartState, 'defId' | 'active' | 'deploy'>): number {
  const def = getPartDef(catalogue, part.defId);
  if (!def.parachute || !part.active) return def.cdA;
  const d = deployFraction(part);
  return def.cdA + (def.parachute.deployedCdA - def.cdA) * d * d;
}

/** True if the vessel's centre is low enough that any part could be in air. */
export function mayFeelAir(body: BodyDef, v: VesselState): boolean {
  return !!body.atmosphere && altitudeAt(body, v.pos) < body.atmosphere.height + 200;
}

export function aeroForces(
  v: VesselState,
  mp: MassProps,
  body: BodyDef,
  catalogue: PartCatalogue,
): AeroResult {
  if (!mayFeelAir(body, v) || mp.mass <= 0) return NO_AERO;
  let fx = 0;
  let fy = 0;
  let torque = 0;
  let kTrans = 0;
  let kDamp = 0;
  let kStiff = 0;
  for (const p of v.parts) {
    const r = worldOffset(v, mp.com, p.pos);
    const wp = { x: v.pos.x + r.x, y: v.pos.y + r.y };
    const rho = airDensity(body, altitudeAt(body, wp));
    if (rho <= 0) continue;
    const vp = pointVelocity(v, r);
    const air = surfaceVelocityAt(body, wp);
    const ax = vp.x - air.x;
    const ay = vp.y - air.y;
    const speed = Math.hypot(ax, ay);
    if (speed === 0) continue;
    const c = 0.5 * rho * partCdA(catalogue, p);
    let px = -c * speed * ax;
    let py = -c * speed * ay;
    let k = c;
    if (getPartDef(catalogue, p.defId).category === 'aero') {
      // Fins push back against flow across the vessel (see FIN_LATERAL_FACTOR).
      const lat = { x: Math.cos(v.angle), y: Math.sin(v.angle) };
      const across = ax * lat.x + ay * lat.y;
      const cl = FIN_LATERAL_FACTOR * c;
      px -= cl * speed * across * lat.x;
      py -= cl * speed * across * lat.y;
      k += cl;
    }
    fx += px;
    fy += py;
    torque += r.x * py - r.y * px;
    const r2 = r.x * r.x + r.y * r.y;
    kTrans += 2 * k * speed;
    kDamp += 2 * k * speed * r2;
    kStiff += k * speed * speed * Math.sqrt(r2);
  }
  const inertia = mp.inertia > 0 ? mp.inertia : Infinity;
  const stiffness = Math.max(kTrans / mp.mass, kDamp / inertia, Math.sqrt(kStiff / inertia));
  return { force: { x: fx, y: fy }, torque, stiffness };
}

/**
 * Deployed parachutes moving through air faster than their `maxSafeSpeed`: these tear off.
 * Only where there is air, so a parachute opened in vacuum survives until it meets some.
 */
export function overspeedParachutes(
  v: VesselState,
  mp: MassProps,
  body: BodyDef,
  catalogue: PartCatalogue,
): string[] {
  if (!mayFeelAir(body, v)) return [];
  const out: string[] = [];
  for (const p of v.parts) {
    if (!p.active) continue;
    const chute = getPartDef(catalogue, p.defId).parachute;
    if (!chute) continue;
    const r = worldOffset(v, mp.com, p.pos);
    const wp = { x: v.pos.x + r.x, y: v.pos.y + r.y };
    if (airDensity(body, altitudeAt(body, wp)) <= 0) continue;
    const vp = pointVelocity(v, r);
    const air = surfaceVelocityAt(body, wp);
    if (Math.hypot(vp.x - air.x, vp.y - air.y) > chute.maxSafeSpeed) out.push(p.id);
  }
  return out;
}
