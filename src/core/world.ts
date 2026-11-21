import type {
  Blueprint,
  ControlInput,
  PartCatalogue,
  SasMode,
  SimEvent,
  StarSystem,
  VesselId,
  VesselState,
  World,
  WorldState,
} from './types';
import { THROTTLE_RATE, WARP_RATES } from './types';
import { clamp } from './math/vec2';
import { bodyRotationAngle, surfacePoint, terrainHeight } from './bodies/surface';
import { vesselFromBlueprint } from './vessel/fromBlueprint';
import { vesselBounds, vesselMassProps } from './vessel/massProps';

/**
 * The World.
 *
 * SESSION 0 PLACEHOLDER: time advances, controls register (throttle, SAS, staging counter,
 * warp index) and landed vessels ride the rotating surface, but there is NO physics: nothing
 * accelerates, burns fuel or orbits. S2 replaces step() with real flight physics; S5 adds rails,
 * time warp limits and SOI changes. `createWorld`, `emptyWorldState` and `placeOnSurface` keep
 * their signatures.
 */

export function emptyWorldState(): WorldState {
  return { ut: 0, vessels: [], activeVesselId: null, warpIndex: 0, nextVesselSeq: 1 };
}

const SAS_CYCLE: SasMode[] = ['off', 'hold', 'prograde', 'retrograde'];

/**
 * Stand a vessel upright on the terrain at a body-fixed surface angle: sets parent body,
 * position, velocity (co-rotating), attitude and the landed fields. Mutates `vessel`.
 */
export function placeOnSurface(
  vessel: VesselState,
  system: StarSystem,
  catalogue: PartCatalogue,
  bodyId: string,
  surfaceAngle: number,
  ut: number,
): void {
  const body = system.bodies[bodyId];
  if (!body) throw new Error(`Unknown body: ${bodyId}`);
  const { com } = vesselMassProps(vessel.parts, catalogue);
  const { minY } = vesselBounds(vessel.parts, catalogue);
  // The lowest point of the vessel rests on the terrain; the centre of mass sits above it.
  const comHeight = terrainHeight(body, surfaceAngle) + (com.y - minY);
  const sv = surfacePoint(body, surfaceAngle, ut, comHeight);
  vessel.parentBodyId = bodyId;
  vessel.situation = 'landed';
  vessel.pos = sv.pos;
  vessel.vel = sv.vel;
  vessel.angle = surfaceAngle + bodyRotationAngle(body, ut) - Math.PI / 2;
  vessel.angVel = 0;
  vessel.orbit = null;
  vessel.landedSurfaceAngle = surfaceAngle;
}

class PlaceholderWorld implements World {
  state: WorldState;

  constructor(
    readonly system: StarSystem,
    readonly catalogue: PartCatalogue,
    state: WorldState,
  ) {
    this.state = state;
  }

  step(dt: number, input: ControlInput): SimEvent[] {
    const events: SimEvent[] = [];
    const s = this.state;

    if (input.warpStep !== 0) {
      const next = clamp(s.warpIndex + input.warpStep, 0, WARP_RATES.length - 1);
      if (next !== s.warpIndex) {
        s.warpIndex = next;
        events.push({ type: 'warpChanged', ut: s.ut, warpIndex: next, reason: 'player' });
      }
    }

    const active = s.vessels.find((v) => v.id === s.activeVesselId);
    if (active) {
      if (input.throttleSet !== null) active.throttle = clamp(input.throttleSet, 0, 1);
      active.throttle = clamp(active.throttle + input.throttleRate * THROTTLE_RATE * dt, 0, 1);
      if (input.sasMode !== null) active.sasMode = input.sasMode;
      if (input.sasCycle) {
        active.sasMode = SAS_CYCLE[(SAS_CYCLE.indexOf(active.sasMode) + 1) % SAS_CYCLE.length];
      }
      if (active.sasMode === 'hold' && (input.sasCycle || input.sasMode === 'hold')) {
        active.sasTarget = active.angle;
      }
      if (input.stage) {
        const lastStage = active.parts.reduce((m, p) => Math.max(m, p.stage), -1);
        if (active.nextStage <= lastStage) {
          events.push({ type: 'staged', ut: s.ut, vesselId: active.id, stage: active.nextStage });
          for (const p of active.parts) if (p.stage === active.nextStage) p.active = true;
          active.nextStage += 1;
        }
      }
    }

    s.ut += dt;

    for (const v of s.vessels) {
      if (v.situation === 'landed' && v.landedSurfaceAngle !== null) {
        placeOnSurface(v, this.system, this.catalogue, v.parentBodyId, v.landedSurfaceAngle, s.ut);
      }
    }
    return events;
  }

  spawnOnPad(blueprint: Blueprint): VesselId {
    const s = this.state;
    const id: VesselId = `v${s.nextVesselSeq++}`;
    const vessel = vesselFromBlueprint(blueprint, this.catalogue, id);
    const site = this.system.launchSite;
    placeOnSurface(vessel, this.system, this.catalogue, site.bodyId, site.surfaceAngle, s.ut);
    vessel.launchUt = s.ut;
    s.vessels.push(vessel);
    s.activeVesselId = id;
    return id;
  }
}

/** Create a world. `state` defaults to an empty world at ut = 0. */
export function createWorld(
  system: StarSystem,
  catalogue: PartCatalogue,
  state: WorldState = emptyWorldState(),
): World {
  return new PlaceholderWorld(system, catalogue, state);
}
