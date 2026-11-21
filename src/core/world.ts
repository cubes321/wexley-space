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
import { MAX_PHYSICS_WARP_INDEX, PHYSICS_DT, THROTTLE_RATE } from './types';
import { clamp } from './math/vec2';
import { vesselFromBlueprint } from './vessel/fromBlueprint';
import { placeOnSurface } from './vessel/surfacePlacement';
import { fireNextStage } from './vessel/staging';
import { stepFlight, stepLanded, type StepContext } from './flight/integrate';

/**
 * The World (S2: flight physics).
 *
 * Every vessel is force-integrated (`flight`) or rides the surface (`landed`). There are no
 * rails yet: a vessel that arrives with `situation === 'rails'` (fixtures) is switched to
 * `flight` on the next step, and warp is capped at the physics-warp limit. S5 adds rails, high
 * warp and SOI changes.
 *
 * One step:
 *  1. Warp index (clamped to MAX_PHYSICS_WARP_INDEX), rails -> flight.
 *  2. The player's controls on the active vessel: throttle, SAS, staging.
 *  3. Every vessel advances by PHYSICS_DT-sized sub-steps (a larger dt is split up).
 *  4. Crashed vessels are removed.
 *
 * Everything lives in `state` (plain data), so the world can be swapped out between steps and
 * the same state plus the same inputs always gives the same result.
 */

export { placeOnSurface };

export function emptyWorldState(): WorldState {
  return { ut: 0, vessels: [], activeVesselId: null, warpIndex: 0, nextVesselSeq: 1 };
}

const SAS_CYCLE: SasMode[] = ['off', 'hold', 'prograde', 'retrograde'];

class FlightWorld implements World {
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
    if (!(dt > 0)) return events;
    const s = this.state;

    this.applyWarp(input, events);
    for (const v of s.vessels) {
      if (v.situation === 'rails') {
        v.situation = 'flight';
        v.orbit = null;
        events.push({ type: 'situationChanged', ut: s.ut, vesselId: v.id, from: 'rails', to: 'flight' });
      }
    }

    const active = s.vessels.find((v) => v.id === s.activeVesselId);
    if (active) this.applyControls(active, input, dt, events);

    const n = Math.max(1, Math.ceil(dt / PHYSICS_DT - 1e-9));
    const h = dt / n;
    const start = s.ut;
    for (let i = 0; i < n; i++) {
      this.physicsStep(h, input.rotate, events);
      s.ut = start + (i + 1) * h;
    }
    return events;
  }

  private applyWarp(input: ControlInput, events: SimEvent[]): void {
    const s = this.state;
    if (s.warpIndex > MAX_PHYSICS_WARP_INDEX) {
      s.warpIndex = MAX_PHYSICS_WARP_INDEX;
      events.push({ type: 'warpChanged', ut: s.ut, warpIndex: s.warpIndex, reason: 'rails warp not available' });
    }
    if (input.warpStep !== 0) {
      const next = clamp(s.warpIndex + input.warpStep, 0, MAX_PHYSICS_WARP_INDEX);
      if (next !== s.warpIndex) {
        s.warpIndex = next;
        events.push({ type: 'warpChanged', ut: s.ut, warpIndex: next, reason: 'player' });
      }
    }
  }

  private applyControls(v: VesselState, input: ControlInput, dt: number, events: SimEvent[]): void {
    if (input.throttleSet !== null) v.throttle = clamp(input.throttleSet, 0, 1);
    v.throttle = clamp(v.throttle + clamp(input.throttleRate, -1, 1) * THROTTLE_RATE * dt, 0, 1);
    if (input.sasMode !== null) v.sasMode = input.sasMode;
    if (input.sasCycle) v.sasMode = SAS_CYCLE[(SAS_CYCLE.indexOf(v.sasMode) + 1) % SAS_CYCLE.length];
    if (v.sasMode === 'hold' && (input.sasCycle || input.sasMode === 'hold')) v.sasTarget = v.angle;
    if (input.stage) fireNextStage(this.state, v, this.catalogue, events);
  }

  private physicsStep(h: number, rotate: number, events: SimEvent[]): void {
    const s = this.state;
    const ctx: StepContext = { system: this.system, catalogue: this.catalogue, events };
    const removed = new Set<VesselId>();
    for (const v of [...s.vessels]) {
      const r = v.id === s.activeVesselId ? clamp(rotate, -1, 1) : 0;
      const outcome = v.situation === 'landed' ? stepLanded(v, h, r, ctx, s.ut) : stepFlight(v, h, r, ctx, s.ut);
      if (outcome === 'removed') removed.add(v.id);
    }
    if (removed.size > 0) {
      s.vessels = s.vessels.filter((v) => !removed.has(v.id));
      if (s.activeVesselId !== null && removed.has(s.activeVesselId)) s.activeVesselId = null;
    }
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
  return new FlightWorld(system, catalogue, state);
}
