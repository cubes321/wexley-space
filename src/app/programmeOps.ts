import type { BodyDef, OrbitElements, StarSystem, VesselState, World, WorldState } from '../core/types';
import { altitudeAt } from '../core/bodies/surface';
import { wrapAngle } from '../core/math/vec2';
import { periapsisRadius, stateToElements } from '../core/orbit';
import { canEnterRails, railsFloorRadius } from '../core/flight/rails';
import { SWITCH_RANGE } from '../core/world';

/**
 * Read-only questions about the programme's fleet that the hub, the tracking station and the
 * flight scene ask (S11): what is on the pad, is it safe to leave, which vessels are close
 * enough to switch to. Releasing, renaming and removing vessels are `World` methods.
 */

/** Vessels standing on the launch pad (the same test `clearLaunchSite` uses). */
export function padOccupants(state: WorldState, system: StarSystem, radius = 100): VesselState[] {
  const site = system.launchSite;
  const body = system.bodies[site.bodyId];
  return state.vessels.filter((v) => {
    if (v.situation !== 'landed' || v.parentBodyId !== site.bodyId || v.landedSurfaceAngle === null) return false;
    return Math.abs(wrapAngle(v.landedSurfaceAngle - site.surfaceAngle)) * body.radius <= radius;
  });
}

/** The vessel's orbit now: the rails elements, or fitted to its state vector. */
export function vesselElements(v: VesselState, body: BodyDef, ut: number): OrbitElements {
  return v.situation === 'rails' && v.orbit ? v.orbit : stateToElements({ pos: v.pos, vel: v.vel }, body.mu, ut);
}

/** Will this orbit keep clear of the atmosphere and terrain for ever (or escape)? */
export function orbitClearsFloor(el: OrbitElements, body: BodyDef): boolean {
  return periapsisRadius(el) > railsFloorRadius(body);
}

export type Departure =
  | { kind: 'none' }
  | { kind: 'safe'; how: 'landed' | 'orbit' | 'escape'; vessel: VesselState }
  | { kind: 'doomed'; reason: string; vessel: VesselState };

/**
 * What happens to the active vessel if the player stops flying it now. The world keeps
 * unattended vessels only when they are landed or on rails with a periapsis above the rails
 * floor; anything else is removed as debris on the next step or when it comes down.
 */
export function assessDeparture(world: World): Departure {
  const s = world.state;
  const v = s.vessels.find((x) => x.id === s.activeVesselId);
  if (!v) return { kind: 'none' };
  const body = world.system.bodies[v.parentBodyId];
  if (v.situation === 'landed') return { kind: 'safe', how: 'landed', vessel: v };
  if (v.situation === 'flight') {
    if (altitudeAt(body, v.pos) < (body.atmosphere?.height ?? 0)) {
      return { kind: 'doomed', reason: `it is still in ${body.name}'s atmosphere`, vessel: v };
    }
    // Judged with the throttle cut, as releaseActiveVessel leaves it (solid motors still burn).
    if (!canEnterRails({ ...v, throttle: 0 }, body, world.catalogue, { rotate: 0, checkAttitude: false })) {
      return { kind: 'doomed', reason: 'it is still under power or too close to the ground', vessel: v };
    }
  }
  const el = vesselElements(v, body, s.ut);
  if (!orbitClearsFloor(el, body)) {
    return { kind: 'doomed', reason: `its periapsis is below ${body.atmosphere ? 'the atmosphere' : 'the terrain'}, so it will come down unattended`, vessel: v };
  }
  return { kind: 'safe', how: el.a < 0 ? 'escape' : 'orbit', vessel: v };
}

/** Other vessels in the active vessel's sphere of influence within `range` metres, nearest first. */
export function nearbyVessels(state: WorldState, range = SWITCH_RANGE): VesselState[] {
  const a = state.vessels.find((x) => x.id === state.activeVesselId);
  if (!a) return [];
  const d = (v: VesselState) => Math.hypot(v.pos.x - a.pos.x, v.pos.y - a.pos.y);
  return state.vessels
    .filter((v) => v !== a && v.parentBodyId === a.parentBodyId && d(v) <= range)
    .sort((x, y) => d(x) - d(y));
}

/**
 * The vessel `[` (dir -1) or `]` (dir +1) switches to: the vessels within range, plus the
 * active one, in launch order (vessel id sequence), stepping one place round the cycle.
 * Returns null when nothing is in range.
 */
export function cycleTarget(state: WorldState, dir: 1 | -1, range = SWITCH_RANGE): VesselState | null {
  const a = state.vessels.find((x) => x.id === state.activeVesselId);
  const near = nearbyVessels(state, range);
  if (!a || near.length === 0) return null;
  const seq = (v: VesselState) => Number(v.id.replace(/\D/g, '')) || 0;
  const ring = [a, ...near].sort((x, y) => seq(x) - seq(y) || (x.id < y.id ? -1 : 1));
  const i = ring.indexOf(a);
  return ring[(i + dir + ring.length) % ring.length];
}
