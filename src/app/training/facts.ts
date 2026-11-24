import { altitudeAt, surfaceVelocityAt } from '../../core/bodies/surface';
import { isThrusting } from '../../core/flight/rails';
import { wrapAngle } from '../../core/math/vec2';
import { apoapsisRadius, periapsisRadius, stateToElements, timeToApoapsis } from '../../core/orbit';
import type { PartCatalogue, StarSystem, VesselState, WorldState } from '../../core/types';
import { onStableOrbit, spaceAltitude } from '../../career/contracts';
import type { TrainingFacts } from './steps';

/** The nose angle from the local vertical (rad), positive towards the east (counter-clockwise). */
export function noseFromVertical(v: VesselState): number {
  return wrapAngle(v.angle - (Math.atan2(v.pos.y, v.pos.x) - Math.PI / 2));
}

/** Below this surface speed (m/s) the flight path angle is meaningless and reads as vertical. */
const SLOW = 5;

/**
 * Gather what Flight Training looks at (pure). `flown`: the flight record says the vessel has
 * moved off the pad since the launch or the last revert.
 */
export function trainingFacts(state: WorldState, system: StarSystem, catalogue: PartCatalogue, flown: boolean): TrainingFacts {
  const v = state.vessels.find((x) => x.id === state.activeVesselId);
  if (!v) return { ut: state.ut, vessel: null };
  const body = system.bodies[v.parentBodyId];
  const el = v.situation === 'rails' && v.orbit ? v.orbit : stateToElements({ pos: v.pos, vel: v.vel }, body.mu, state.ut);
  const bound = el.a > 0 && el.e < 1;
  const r = Math.hypot(v.pos.x, v.pos.y);
  const up = Math.atan2(v.pos.y, v.pos.x) - Math.PI / 2;
  const air = surfaceVelocityAt(body, v.pos);
  const ax = v.vel.x - air.x;
  const ay = v.vel.y - air.y;
  const airSpeed = Math.hypot(ax, ay);
  return {
    ut: state.ut,
    vessel: {
      situation: v.situation,
      flown: flown || v.situation !== 'landed',
      altitude: altitudeAt(body, v.pos),
      airSpeed,
      verticalSpeed: r > 0 ? (v.pos.x * v.vel.x + v.pos.y * v.vel.y) / r : 0,
      apoapsis: bound ? apoapsisRadius(el) - body.radius : null,
      periapsis: periapsisRadius(el) - body.radius,
      timeToApoapsis: bound ? timeToApoapsis(el, body.mu, state.ut) : null,
      throttle: v.throttle,
      sasMode: v.sasMode,
      thrusting: isThrusting(v, body, catalogue),
      engineToStage: v.parts.some((p) => !p.active && p.stage >= v.nextStage && !!catalogue[p.defId]?.engine),
      nose: noseFromVertical(v),
      flightPath: airSpeed < SLOW ? 0 : wrapAngle(Math.atan2(-ax, ay) - up),
      spin: v.angVel,
      inOrbit: onStableOrbit(v, body, state.ut),
      spaceAltitude: spaceAltitude(body),
      warpIndex: state.warpIndex,
    },
  };
}
