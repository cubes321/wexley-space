import type { PartCatalogue, StarSystem, WorldState } from '../../core/types';
import { altitudeAt } from '../../core/bodies/surface';
import { apoapsisRadius, periapsisRadius, stateToElements } from '../../core/orbit';
import { wrapAngle } from '../../core/math/vec2';
import { onStableOrbit, spaceAltitude } from '../contracts';
import type { CareerState } from '../types';
import type { HintFacts, VesselFacts } from './hints';

/** Within this distance (m, along the surface) of the launch site counts as "on the pad". */
export const PAD_RADIUS = 200;

/**
 * Gather what the onboarding hints look at (S15). Pure: the world as it stands, the career, the
 * scene on screen, and whether the vessel has flown (the app's flight record knows: its top
 * speed off the ground). The vessel is the one being flown, in the flight and map scenes only.
 */
export function tutorialFacts(args: {
  state: WorldState;
  system: StarSystem;
  catalogue: PartCatalogue;
  career: CareerState;
  scene: string | null;
  flightsLaunched: number;
  /** Has the active vessel been off the ground (flight record)? */
  flown: boolean;
}): HintFacts {
  const { state, system, catalogue, career, scene } = args;
  const completed = career.contracts.list.filter((c) => c.status === 'completed').map((c) => c.id);
  const contractsSigned = career.contracts.list.filter((c) => c.status === 'active' || c.status === 'completed').length;
  const v = scene === 'flight' || scene === 'map' ? state.vessels.find((x) => x.id === state.activeVesselId) : undefined;
  let vessel: VesselFacts | null = null;
  if (v) {
    const body = system.bodies[v.parentBodyId];
    const home = v.parentBodyId === system.launchSite.bodyId;
    const el = v.situation === 'rails' && v.orbit ? v.orbit : stateToElements({ pos: v.pos, vel: v.vel }, body.mu, state.ut);
    const r = Math.hypot(v.pos.x, v.pos.y);
    const ap = el.a > 0 && el.e < 1 ? apoapsisRadius(el) - body.radius : null;
    const pe = periapsisRadius(el) - body.radius;
    let onPad = false;
    if (home && v.situation === 'landed' && v.landedSurfaceAngle !== null) {
      onPad = Math.abs(wrapAngle(v.landedSurfaceAngle - system.launchSite.surfaceAngle)) * body.radius <= PAD_RADIUS && !args.flown;
    }
    const chutes = v.parts.filter((p) => !!catalogue[p.defId]?.parachute);
    vessel = {
      home,
      situation: v.situation,
      onPad,
      flown: args.flown,
      staged: v.nextStage > 0,
      altitude: altitudeAt(body, v.pos),
      apoapsis: ap,
      periapsis: pe,
      verticalSpeed: r > 0 ? (v.pos.x * v.vel.x + v.pos.y * v.vel.y) / r : 0,
      throttle: v.throttle,
      inOrbit: onStableOrbit(v, body, state.ut),
      spaceAltitude: spaceAltitude(body),
      chuteStowed: chutes.some((p) => !p.active),
      chuteOpen: chutes.some((p) => p.active),
    };
  }
  return { scene, contractsSigned, flightsLaunched: args.flightsLaunched, completed, vessel };
}
