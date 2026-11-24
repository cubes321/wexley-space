import { inAtmosphere } from '../../core/bodies/atmosphere';
import { altitudeAt, heightAboveTerrain, surfaceVelocityAt } from '../../core/bodies/surface';
import { angleOfDirection, progradeReference } from '../../core/flight/control';
import { isThrusting } from '../../core/flight/rails';
import { wrapAngle } from '../../core/math/vec2';
import { apoapsisRadius, periapsisRadius, predictPatches, stateToElements, timeToApoapsis } from '../../core/orbit';
import type { BodyDef, PartCatalogue, StarSystem, VesselState, WorldState } from '../../core/types';
import { onStableOrbit, spaceAltitude } from '../../career/contracts';
import type { ControlFacts, TrainingFacts } from './steps';

/** The nose angle from the local vertical (rad), positive towards the east (counter-clockwise). */
export function noseFromVertical(v: VesselState): number {
  return wrapAngle(v.angle - (Math.atan2(v.pos.y, v.pos.x) - Math.PI / 2));
}

/** Below this surface speed (m/s) the flight path angle is meaningless and reads as vertical. */
const SLOW = 5;

/** Below this speed (m/s) along SAS's reference there is no meaningful retrograde to point at. */
const NO_RETROGRADE = 1;

/** How far the nose is from retrograde (rad, 0..pi), measured the way SAS measures it; null when too slow to tell. */
export function retrogradeError(v: VesselState, body: BodyDef): number | null {
  const ref = progradeReference(v, body);
  if (Math.hypot(ref.x, ref.y) < NO_RETROGRADE) return null;
  return Math.abs(wrapAngle(angleOfDirection({ x: -ref.x, y: -ref.y }) - v.angle));
}

/**
 * The vessel's parachutes: 'open' (one has fired and is still attached), 'stowed' (the next press
 * of [Space] fires one), or 'none' (torn off, never fitted, or not in the next stage). `safeSpeed`
 * is the lowest safe opening speed among the next stage's parachutes (Infinity when there are none).
 */
export function chuteState(v: VesselState, catalogue: PartCatalogue): { chute: 'stowed' | 'open' | 'none'; safeSpeed: number } {
  let open = false;
  let safeSpeed = Infinity;
  for (const p of v.parts) {
    const spec = catalogue[p.defId]?.parachute;
    if (!spec) continue;
    if (p.active) open = true;
    else if (p.stage === v.nextStage) safeSpeed = Math.min(safeSpeed, spec.maxSafeSpeed);
  }
  return { chute: open ? 'open' : Number.isFinite(safeSpeed) ? 'stowed' : 'none', safeSpeed };
}

/** Surface-relative speed (m/s): what the air and the parachute feel. */
export function airSpeedOf(v: VesselState, body: BodyDef): number {
  const air = surfaceVelocityAt(body, v.pos);
  return Math.hypot(v.vel.x - air.x, v.vel.y - air.y);
}

/** Seconds until the path enters the atmosphere, from the map's own one-patch prediction (null: not on the way, or already in). */
function timeToAtmosphere(system: StarSystem, body: BodyDef, v: VesselState, ut: number): number | null {
  if (!body.atmosphere || inAtmosphere(body, altitudeAt(body, v.pos))) return null;
  const patch = predictPatches(system, body.id, { pos: v.pos, vel: v.vel }, ut, 1)[0];
  return patch && patch.end === 'atmosphere' && Number.isFinite(patch.endUt) ? Math.max(0, patch.endUt - ut) : null;
}

/** What `trainingControls` needs, for every tick (lighter than `trainingFacts`: no orbit prediction). */
export function controlFacts(state: WorldState, system: StarSystem, catalogue: PartCatalogue): ControlFacts | null {
  const v = state.vessels.find((x) => x.id === state.activeVesselId);
  if (!v) return null;
  const body = system.bodies[v.parentBodyId];
  return { nose: noseFromVertical(v), sasMode: v.sasMode, warpIndex: state.warpIndex, airSpeed: airSpeedOf(v, body), chuteSafeSpeed: chuteState(v, catalogue).safeSpeed };
}

/**
 * Gather what Flight Training looks at (pure). `flown`: the flight record says the vessel has
 * moved off the pad since the launch or the last revert.
 */
export function trainingFacts(state: WorldState, system: StarSystem, catalogue: PartCatalogue, flown: boolean): TrainingFacts {
  const v = state.vessels.find((x) => x.id === state.activeVesselId);
  if (!v) return { ut: state.ut, vessel: null };
  const body = system.bodies[v.parentBodyId];
  const chute = chuteState(v, catalogue);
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
      heightAboveGround: heightAboveTerrain(body, v.pos, state.ut),
      retroError: retrogradeError(v, body),
      chute: chute.chute,
      chuteSafeSpeed: chute.safeSpeed,
      timeToAtmosphere: timeToAtmosphere(system, body, v, state.ut),
    },
  };
}
