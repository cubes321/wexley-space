import type { ControlInput, StarSystem, VesselState, World } from '../types';
import { NEUTRAL_INPUT } from '../types';
import { PART_CATALOGUE } from '../../data/parts';
import { STARTER_ROCKET } from '../../data/starterRocket';
import { HALDEN_SYSTEM, LAUNCH_SITE_ANGLE } from '../../data/system';
import { surfaceVelocityAt } from '../bodies/surface';
import { normalize } from '../math/vec2';
import { vesselFromBlueprint } from '../vessel/fromBlueprint';
import { placeOnSurface } from '../vessel/surfacePlacement';
import { createWorld, emptyWorldState } from '../world';

/**
 * Shared set-ups for the flight-physics tests (S2). Not used by the game itself.
 */

export const brindle = HALDEN_SYSTEM.bodies.brindle;

/** Brindle with its gravity, air and ground taken away: for clean propulsion measurements. */
export const VOID_SYSTEM: StarSystem = {
  ...HALDEN_SYSTEM,
  bodies: { ...HALDEN_SYSTEM.bodies, void: { ...brindle, id: 'void', mu: 0, atmosphere: null, terrain: null } },
};

export const input = (over: Partial<ControlInput> = {}): ControlInput => ({ ...NEUTRAL_INPUT, ...over });

/** The second stage alone (pod, parachute, upper tank, upper engine), as after staging. */
export function upperStage(id = 'v1'): VesselState {
  const v = vesselFromBlueprint(STARTER_ROCKET, PART_CATALOGUE, id);
  const keep = new Set(['pod', 'chute', 'tank-u', 'engine-u']);
  v.parts = v.parts.filter((p) => keep.has(p.id));
  v.nextStage = 2;
  v.situation = 'flight';
  return v;
}

export function worldWith(system: StarSystem, v: VesselState, ut = 0): World {
  return createWorld(system, PART_CATALOGUE, {
    ...emptyWorldState(),
    ut,
    vessels: [v],
    activeVesselId: v.id,
    nextVesselSeq: 2,
  });
}

export function activeVessel(world: World): VesselState | undefined {
  return world.state.vessels.find((v) => v.id === world.state.activeVesselId);
}

/** Air-relative velocity of a vessel's centre of mass. */
export function airVelocity(v: VesselState) {
  const air = surfaceVelocityAt(HALDEN_SYSTEM.bodies[v.parentBodyId], v.pos);
  return { x: v.vel.x - air.x, y: v.vel.y - air.y };
}

/** Place a vessel `height` m above the launch site, upright, at rest relative to the air. */
export function dropAboveLaunchSite(v: VesselState, height: number): void {
  placeOnSurface(v, HALDEN_SYSTEM, PART_CATALOGUE, 'brindle', LAUNCH_SITE_ANGLE, 0);
  const up = normalize(v.pos);
  v.pos = { x: v.pos.x + up.x * height, y: v.pos.y + up.y * height };
  v.vel = surfaceVelocityAt(brindle, v.pos);
  v.situation = 'flight';
  v.landedSurfaceAngle = null;
}
