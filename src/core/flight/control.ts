import type { BodyDef, PartCatalogue, StarSystem, Vec2, VesselState } from '../types';
import { inAtmosphere } from '../bodies/atmosphere';
import { altitudeAt, surfaceVelocityAt } from '../bodies/surface';
import { clamp, wrapAngle } from '../math/vec2';
import { getPartDef } from '../vessel/massProps';
import { nodeBurnVector, nodeBurnVectorAhead } from '../orbit';
import {
  SAS_ATTITUDE_GAIN,
  SAS_BRAKE_FRACTION,
  SAS_MIN_PROGRADE_SPEED,
  SAS_RATE_TIME,
} from './constants';

/**
 * Attitude control (S2). One command `u` in -1..1 (+1 = counter-clockwise) drives every
 * actuator: reaction wheels give `u * torque`, gimballing engines deflect by `u * gimbal` in
 * whichever sense turns the vessel the commanded way. The player's rotate input is `u` directly;
 * otherwise SAS computes it.
 *
 * SAS is a two-loop damped controller. The outer loop turns the attitude error into a desired
 * turn rate, capped so the vessel can always brake in time with SAS_BRAKE_FRACTION of its
 * available angular acceleration. The inner loop drives the turn rate to that value.
 */

/** Attitude angle whose nose points along `dir` (see noseDir). */
export function angleOfDirection(dir: Vec2): number {
  return Math.atan2(-dir.x, dir.y);
}

/** Total reaction-wheel torque (N*m). */
export function wheelTorque(v: VesselState, catalogue: PartCatalogue): number {
  let t = 0;
  for (const p of v.parts) t += getPartDef(catalogue, p.defId).reactionWheel?.torque ?? 0;
  return t;
}

/**
 * Velocity SAS calls "prograde": surface-relative inside the atmosphere, orbital above it.
 */
export function progradeReference(v: VesselState, body: BodyDef): Vec2 {
  if (inAtmosphere(body, altitudeAt(body, v.pos))) {
    const air = surfaceVelocityAt(body, v.pos);
    return { x: v.vel.x - air.x, y: v.vel.y - air.y };
  }
  return v.vel;
}

/**
 * Attitude SAS wants right now, or null for "just stop turning" (SAS off is handled by the
 * caller; prograde with no meaningful velocity returns null).
 *
 * 'node' (S7) points along the next manoeuvre node's burn direction. Working that out needs the
 * time, which this function is not given, so the world writes the node's attitude into
 * `sasTarget` every step (`World.step`, see `nodeAttitude`); with no node left it holds whatever
 * `sasTarget` was last set to, i.e. it falls back to hold.
 */
export function sasTargetAngle(v: VesselState, body: BodyDef): number | null {
  switch (v.sasMode) {
    case 'hold':
    case 'node':
      return v.sasTarget;
    case 'prograde':
    case 'retrograde': {
      const ref = progradeReference(v, body);
      if (Math.hypot(ref.x, ref.y) < SAS_MIN_PROGRADE_SPEED) return null;
      const sign = v.sasMode === 'prograde' ? 1 : -1;
      return angleOfDirection({ x: sign * ref.x, y: sign * ref.y });
    }
    default:
      return null;
  }
}

/**
 * Attitude that points the nose along the vessel's next manoeuvre node's burn (S7), or null
 * when it has no node (or the node has no delta-v left to point along). Given the `system`, a
 * node beyond a sphere-of-influence change is aimed using the patched prediction (Wave 4, S13);
 * without it, by propagating the current conic (right only within the current SOI).
 */
export function nodeAttitude(v: VesselState, body: BodyDef, ut: number, system?: StarSystem): number | null {
  const node = v.nodes?.[0];
  if (!node) return null;
  const sv = { pos: v.pos, vel: v.vel };
  const b = system ? nodeBurnVectorAhead(system, body.id, sv, ut, node) : nodeBurnVector(sv, body.mu, ut, node);
  if (!(Math.hypot(b.x, b.y) > 1e-9)) return null;
  return angleOfDirection(b);
}

/**
 * The control command for this step.
 * @param rotate  player input (-1..1); non-zero overrides SAS.
 * @param maxTorque  torque available at |u| = 1 (N*m).
 * @param inertia  moment of inertia (kg*m^2).
 */
export function controlCommand(
  v: VesselState,
  body: BodyDef,
  rotate: number,
  maxTorque: number,
  inertia: number,
): number {
  if (rotate !== 0) {
    // Turning by hand: hold re-targets to wherever the player leaves the nose.
    if (v.sasMode === 'hold') v.sasTarget = v.angle;
    return clamp(rotate, -1, 1);
  }
  if (v.sasMode === 'off' || maxTorque <= 0 || inertia <= 0) return 0;
  const alphaMax = maxTorque / inertia;
  const target = sasTargetAngle(v, body);
  let wantRate = 0;
  if (target !== null) {
    const err = wrapAngle(target - v.angle);
    const a = Math.abs(err);
    const rate = Math.min(SAS_ATTITUDE_GAIN * a, Math.sqrt(2 * SAS_BRAKE_FRACTION * alphaMax * a));
    wantRate = Math.sign(err) * rate;
  }
  return clamp((wantRate - v.angVel) / (SAS_RATE_TIME * alphaMax), -1, 1);
}
