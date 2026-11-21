import type { BodyDef, OrbitElements, StarSystem, VesselId, VesselState, World, WorldState } from '../core/types';
import { altitudeAt } from '../core/bodies/surface';
import { wrapAngle } from '../core/math/vec2';
import { periapsisRadius, stateToElements } from '../core/orbit';
import { canEnterRails, railsFloorRadius } from '../core/flight/rails';
import { SWITCH_RANGE } from '../core/world';

/**
 * Programme-level operations on the world that the core has no method for yet (S11):
 * releasing the active vessel when the player returns to the hub, renaming and terminating
 * vessels from the tracking station, and the read-only questions the hub and flight scene ask
 * (what is on the pad, is it safe to leave, which vessels are close enough to switch to).
 *
 * These are the only places the app edits `world.state` field by field. They belong in
 * `src/core/world.ts` (see the S11 report's change requests); until then they live here, tested,
 * and nothing else in the UI writes to the state.
 */

/** Stop flying the active vessel: its throttle is cut and it stays in the world; warp back to 1x. */
export function releaseActiveVessel(world: World): void {
  const v = world.state.vessels.find((x) => x.id === world.state.activeVesselId);
  if (v) v.throttle = 0;
  world.state.activeVesselId = null;
  world.state.warpIndex = 0;
}

/** Give a vessel a new name (trimmed, at most 40 characters). False if no such vessel or empty. */
export function renameVessel(world: World, id: VesselId, name: string): boolean {
  const v = world.state.vessels.find((x) => x.id === id);
  const clean = name.trim().slice(0, 40);
  if (!v || !clean) return false;
  v.name = clean;
  return true;
}

/** Remove a vessel from the world for good. False if there is no such vessel. */
export function terminateVessel(world: World, id: VesselId): boolean {
  const s = world.state;
  if (!s.vessels.some((v) => v.id === id)) return false;
  s.vessels = s.vessels.filter((v) => v.id !== id);
  if (s.activeVesselId === id) {
    s.activeVesselId = null;
    s.warpIndex = 0;
  }
  return true;
}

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
