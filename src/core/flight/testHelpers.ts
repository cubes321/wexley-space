import type { Attachment, Blueprint, BlueprintPart, ControlInput, StarSystem, VesselState, World } from '../types';
import { NEUTRAL_INPUT } from '../types';
import { PART_CATALOGUE } from '../../data/parts';
import { STARTER_ROCKET } from '../../data/starterRocket';
import { HALDEN_SYSTEM, LAUNCH_SITE_ANGLE } from '../../data/system';
import { surfaceVelocityAt, terrainHeight } from '../bodies/surface';
import { normalize } from '../math/vec2';
import { vesselFromBlueprint } from '../vessel/fromBlueprint';
import { attachedPosition } from '../vessel/layout';
import { contactMinY } from '../vessel/legs';
import { vesselMassProps } from '../vessel/massProps';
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

/**
 * A small Pip lander from catalogue parts (S9): probe core, Petty Cash tank, lander engine
 * (stage 0) and, optionally, a pair of Soft Landing Assurance Legs on the tank (stage 1).
 * With `deployed` the legs are already out.
 */
export function landerBlueprint(opts: { legs?: boolean; deployed?: boolean; legDef?: string } = {}): Blueprint {
  const c = PART_CATALOGUE;
  const parts: BlueprintPart[] = [];
  const add = (id: string, defId: string, parentId: string | null, attach: Attachment | null, stage: number) => {
    const parent = parts.find((p) => p.id === parentId);
    const pos = parent && attach ? attachedPosition(c[parent.defId], parent.pos, c[defId], attach) : { x: 0, y: 0 };
    parts.push({ id, defId, parentId, attach, pos, flip: attach?.kind === 'radial' && attach.side === 'right', stage });
  };
  const stack: Attachment = { kind: 'stack', parentNode: 'bottom', childNode: 'top' };
  add('probe', 'probe-s', null, null, -1);
  add('tank', 'tank-s-400', 'probe', stack, -1);
  add('engine', 'engine-s-lander', 'tank', stack, 0);
  if (opts.legs ?? true) {
    const legDef = opts.legDef ?? 'legs-s';
    add('leg-l', legDef, 'tank', { kind: 'radial', side: 'left', offsetY: 0 }, 1);
    add('leg-r', legDef, 'tank', { kind: 'radial', side: 'right', offsetY: 0 }, 1);
  }
  return { version: 1, name: 'Test Lander', rootId: 'probe', parts };
}

/** A live lander vessel; with `deployed` its legs are out (active, deploy 1). */
export function lander(opts: { legs?: boolean; deployed?: boolean; legDef?: string } = {}, id = 'v1'): VesselState {
  const v = vesselFromBlueprint(landerBlueprint(opts), PART_CATALOGUE, id);
  if (opts.deployed) {
    for (const p of v.parts) {
      if (PART_CATALOGUE[p.defId].landingLeg) {
        p.active = true;
        p.deploy = 1;
      }
    }
    v.nextStage = 2;
  }
  return v;
}

/**
 * Hold a vessel upright (along the local vertical) above body-fixed surface angle `theta`, its
 * lowest contact point `clearance` m above the terrain there, moving with the ground plus
 * `down` m/s straight down.
 */
export function holdAbove(
  v: VesselState,
  system: StarSystem,
  bodyId: string,
  theta: number,
  clearance: number,
  down = 0,
  ut = 0,
): void {
  placeOnSurface(v, system, PART_CATALOGUE, bodyId, theta, ut);
  const body = system.bodies[bodyId];
  const { com } = vesselMassProps(v.parts, PART_CATALOGUE);
  const bottom = com.y - contactMinY(v.parts, PART_CATALOGUE);
  const r = body.radius + terrainHeight(body, theta) + bottom + clearance;
  const up = normalize(v.pos);
  v.pos = { x: up.x * r, y: up.y * r };
  const ground = surfaceVelocityAt(body, v.pos);
  v.vel = { x: ground.x - up.x * down, y: ground.y - up.y * down };
  v.situation = 'flight';
  v.landedSurfaceAngle = null;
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
