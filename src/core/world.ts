import type {
  Blueprint,
  BodyDef,
  ControlInput,
  PartCatalogue,
  SasMode,
  SimEvent,
  StarSystem,
  VesselId,
  VesselState,
  World,
  WorldState,
  ManeuverNode,
} from './types';
import { MAX_PHYSICS_WARP_INDEX, PHYSICS_DT, THROTTLE_RATE, WARP_RATES } from './types';
import { inAtmosphere } from './bodies/atmosphere';
import { altitudeAt } from './bodies/surface';
import { clamp, wrapAngle } from './math/vec2';
import { vesselFromBlueprint } from './vessel/fromBlueprint';
import { placeOnSurface } from './vessel/surfacePlacement';
import { fireNextStage } from './vessel/staging';
import { stepFlight, stepLanded, type StepContext } from './flight/integrate';
import {
  attitudeDemand,
  canEnterRails,
  changeSoi,
  enterRails,
  flightSoiChange,
  isThrusting,
  leaveRails,
  nextRailsEvent,
  propagateRails,
  railsFloorAltitude,
  type RailsEvent,
} from './flight/rails';
import { DEBRIS_RANGE, MAX_EVENTS_PER_STEP, WARP_ALTITUDE_RADII, WARP_LOOKAHEAD_TICKS } from './flight/constants';

/**
 * The World (S2 flight physics, S5 rails / warp / SOI).
 *
 * Vessel situations:
 *  - `landed` rides the rotating surface;
 *  - `flight` is force-integrated in steps of at most PHYSICS_DT;
 *  - `rails` follows its Kepler orbit analytically (`vessel.orbit` is the truth, pos/vel derived).
 *
 * One `step(dt, input)`:
 *  1. The player's controls on the active vessel (throttle, SAS, staging). Thrust, rotate input or
 *     staging takes it off rails. Split-off stages get their throttle cut.
 *  2. Time warp: the player's request, refused above MAX_PHYSICS_WARP_INDEX while anything is
 *     force-integrated (in atmosphere, under thrust, turning, or debris nearby); limited by the
 *     active vessel's altitude; eased down ahead of the active vessel's next event.
 *  3. Time advances in segments. While any vessel is in `flight` a segment is at most PHYSICS_DT;
 *     otherwise one segment can cover the whole step. Every segment ends early at the next rails
 *     event (SOI change, descent through the rails floor), which is handled exactly at its time.
 *     When warp drops because of an event, the step ends there (ut < start + dt): the caller
 *     sized dt for the old warp rate. A step never does more than 4 x PHYSICS_DT of physics.
 *  4. After each segment: force-integrated vessels change SOI if they crossed a boundary, go on
 *     rails when eligible, and debris that is neither near the active vessel nor able to go on
 *     rails is removed.
 *
 * Everything lives in `state` (plain JSON data): nothing derived is cached on the world, so a
 * state can be saved, loaded or swapped out between steps and give the same results.
 */

export { placeOnSurface };

export function emptyWorldState(): WorldState {
  return { ut: 0, vessels: [], activeVesselId: null, warpIndex: 0, nextVesselSeq: 1 };
}

const SAS_CYCLE: SasMode[] = ['off', 'hold', 'prograde', 'retrograde'];
const RAILS_WARP_MIN = MAX_PHYSICS_WARP_INDEX + 1;
const MAX_WARP_INDEX = WARP_RATES.length - 1;
/** Most physics time one step may integrate (s): the highest physics-warp tick. */
const PHYSICS_CAP = WARP_RATES[MAX_PHYSICS_WARP_INDEX] * PHYSICS_DT;
/** Prefix of `warpChanged.reason` when the player's request was refused (warp index unchanged). */
/** While the active vessel is in flight, switchVessel only reaches vessels this close (m). */
export const SWITCH_RANGE = 2000;

export const WARP_REFUSED_PREFIX = 'refused: ';

/** Highest warp index the altitude allows (rails warp only above the rails floor). */
export function maxWarpForAltitude(body: BodyDef, altitude: number): number {
  const floor = railsFloorAltitude(body);
  let idx = MAX_PHYSICS_WARP_INDEX;
  for (let i = RAILS_WARP_MIN; i <= MAX_WARP_INDEX; i++) {
    if (altitude > floor + (WARP_ALTITUDE_RADII[i] ?? Infinity) * body.radius) idx = i;
    else break;
  }
  return idx;
}

function railsEventReason(system: StarSystem, v: VesselState, ev: RailsEvent): string {
  const body = system.bodies[v.parentBodyId];
  if (ev.kind === 'soi') {
    const to = system.bodies[ev.toBodyId];
    return ev.direction === 'enter' ? `approaching ${to.name}` : `leaving ${body.name}'s sphere of influence`;
  }
  return body.atmosphere ? `approaching ${body.name}'s atmosphere` : `approaching ${body.name}'s surface`;
}

class FlightWorld implements World {
  state: WorldState;

  constructor(
    readonly system: StarSystem,
    readonly catalogue: PartCatalogue,
    state: WorldState,
  ) {
    this.state = state;
  }

  private active(): VesselState | undefined {
    const s = this.state;
    return s.activeVesselId === null ? undefined : s.vessels.find((v) => v.id === s.activeVesselId);
  }

  private body(v: VesselState): BodyDef {
    const b = this.system.bodies[v.parentBodyId];
    if (!b) throw new Error(`Vessel ${v.id} is in the SOI of unknown body ${v.parentBodyId}`);
    return b;
  }

  step(dt: number, input: ControlInput): SimEvent[] {
    const events: SimEvent[] = [];
    if (!(dt > 0)) return events;
    const s = this.state;
    const startUt = s.ut;
    const endUt = startUt + dt;
    const rotate = clamp(input.rotate, -1, 1);

    const active = this.active();
    if (active) this.applyControls(active, input, rotate, dt, events);
    this.requestWarp(input.warpStep, events);
    this.limitWarp(events);

    let physicsTime = 0;
    let eventsHandled = 0;
    while (s.ut < endUt) {
      const physics = s.vessels.some((v) => v.situation === 'flight');
      if (physics && physicsTime >= PHYSICS_CAP * (1 - 1e-9)) break;
      let t1 = physics ? Math.min(endUt, s.ut + PHYSICS_DT) : endUt;
      if (endUt - t1 < 1e-9 * Math.max(1, Math.abs(endUt))) t1 = endUt;

      const hit = eventsHandled < MAX_EVENTS_PER_STEP ? this.earliestRailsEvent(s.ut, t1) : null;
      if (hit) t1 = hit.ev.ut;

      const h = t1 - s.ut;
      if (h > 0) this.advance(t1, rotate, events);
      s.ut = t1;
      if (physics) physicsTime += h;

      let stop = false;
      if (hit) {
        eventsHandled++;
        stop = this.handleRailsEvent(hit.vessel, hit.ev, events);
      }
      this.afterSegment(rotate, events);
      if (stop) break;
      if (!hit && h <= 0) break; // no progress possible (should not happen)
    }

    // The mission clock starts at lift-off: a vessel that has never left the ground keeps
    // launchUt equal to the current time.
    for (const v of s.vessels) {
      if (v.situation === 'landed' && v.launchUt === startUt) v.launchUt = s.ut;
    }
    return events;
  }

  // --- Controls ------------------------------------------------------------------------------------

  private applyControls(v: VesselState, input: ControlInput, rotate: number, dt: number, events: SimEvent[]): void {
    const s = this.state;
    const body = this.body(v);
    if (input.throttleSet !== null) v.throttle = clamp(input.throttleSet, 0, 1);
    v.throttle = clamp(v.throttle + clamp(input.throttleRate, -1, 1) * THROTTLE_RATE * dt, 0, 1);
    if (input.sasMode !== null) v.sasMode = input.sasMode;
    if (input.sasCycle) v.sasMode = SAS_CYCLE[(SAS_CYCLE.indexOf(v.sasMode) + 1) % SAS_CYCLE.length];
    if (v.sasMode === 'hold' && (input.sasCycle || input.sasMode === 'hold')) v.sasTarget = v.angle;

    if (v.situation === 'rails') {
      const lastStage = v.parts.reduce((m, p) => Math.max(m, p.stage), -1);
      const staging = input.stage && v.nextStage <= lastStage;
      if (rotate !== 0 || staging || isThrusting(v, body, this.catalogue)) {
        leaveRails(v, s.ut, events);
        if (s.warpIndex > MAX_PHYSICS_WARP_INDEX) this.setWarp(0, 'manual control', events);
      } else if (s.warpIndex <= MAX_PHYSICS_WARP_INDEX && attitudeDemand(v, body)) {
        // Not warping: turn to a new SAS target physically rather than snapping.
        leaveRails(v, s.ut, events);
      }
    }

    if (input.stage) {
      const before = events.length;
      fireNextStage(s, v, this.catalogue, events);
      // Dropped stages do not keep burning on the throttle they inherited.
      for (let i = before; i < events.length; i++) {
        const e = events[i];
        if (e.type !== 'vesselSplit') continue;
        const spun = s.vessels.find((x) => x.id === e.newVesselId);
        if (spun) spun.throttle = 0;
      }
    }
  }

  // --- Time warp ----------------------------------------------------------------------------------

  private setWarp(index: number, reason: string, events: SimEvent[]): void {
    if (index === this.state.warpIndex) return;
    this.state.warpIndex = index;
    events.push({ type: 'warpChanged', ut: this.state.ut, warpIndex: index, reason });
  }

  /** Why rails warp (above MAX_PHYSICS_WARP_INDEX) is not possible right now, or null. */
  private railsWarpBlocker(): string | null {
    const s = this.state;
    for (const v of s.vessels) {
      if (v.id === s.activeVesselId) {
        const body = this.body(v);
        const alt = altitudeAt(body, v.pos);
        if (v.situation === 'landed') {
          if (isThrusting(v, body, this.catalogue)) return 'under thrust';
          continue;
        }
        if (v.situation !== 'flight') continue;
        if (isThrusting(v, body, this.catalogue)) return 'under thrust';
        if (inAtmosphere(body, alt)) return 'in the atmosphere';
        if (alt <= railsFloorAltitude(body)) return 'too close to the ground';
        return 'vessel in flight';
      }
      if (v.situation === 'flight') return 'debris in flight nearby';
    }
    return null;
  }

  private requestWarp(step: number, events: SimEvent[]): void {
    const s = this.state;
    if (step === 0) return;
    let want = clamp(s.warpIndex + step, 0, MAX_WARP_INDEX);
    let refused: string | null = null;
    if (want > MAX_PHYSICS_WARP_INDEX) {
      const active = this.active();
      if (active && active.situation === 'flight') {
        // Going to rails warp puts a coasting vessel on rails even if SAS is still settling.
        const body = this.body(active);
        if (canEnterRails(active, body, this.catalogue, { rotate: 0, checkAttitude: false })) {
          enterRails(active, body, s.ut, events);
        }
      }
      refused = this.railsWarpBlocker();
      if (refused) want = MAX_PHYSICS_WARP_INDEX;
      else if (active && active.situation === 'rails') {
        const body = this.body(active);
        const cap = maxWarpForAltitude(body, altitudeAt(body, active.pos));
        if (want > cap) {
          want = cap;
          refused = 'too low for faster warp';
        }
      }
    }
    if (want !== s.warpIndex && (step > 0 ? want > s.warpIndex : want < s.warpIndex)) {
      this.setWarp(want, 'player', events);
    } else if (refused) {
      events.push({ type: 'warpChanged', ut: s.ut, warpIndex: s.warpIndex, reason: WARP_REFUSED_PREFIX + refused });
    }
  }

  /** Automatic warp drops at the start of a step. */
  private limitWarp(events: SimEvent[]): void {
    const s = this.state;
    if (s.warpIndex <= MAX_PHYSICS_WARP_INDEX) return;
    const blocker = this.railsWarpBlocker();
    if (blocker) {
      this.setWarp(MAX_PHYSICS_WARP_INDEX, blocker, events);
      return;
    }
    const active = this.active();
    if (!active || active.situation !== 'rails') return;
    const body = this.body(active);
    let idx = Math.min(s.warpIndex, maxWarpForAltitude(body, altitudeAt(body, active.pos)));
    let reason = 'altitude';
    const window = (rate: number) => WARP_LOOKAHEAD_TICKS * rate * PHYSICS_DT;
    const ev = nextRailsEvent(this.system, active, s.ut, s.ut + window(WARP_RATES[idx]));
    if (ev) {
      while (idx > RAILS_WARP_MIN && ev.ut - s.ut < window(WARP_RATES[idx])) idx--;
      if (idx < s.warpIndex) reason = railsEventReason(this.system, active, ev);
    }
    this.setWarp(Math.max(idx, RAILS_WARP_MIN), reason, events);
  }

  // --- Advancing time -----------------------------------------------------------------------------

  private earliestRailsEvent(t0: number, t1: number): { vessel: VesselState; ev: RailsEvent } | null {
    let best: { vessel: VesselState; ev: RailsEvent } | null = null;
    for (const v of this.state.vessels) {
      if (v.situation !== 'rails') continue;
      const ev = nextRailsEvent(this.system, v, t0, best ? best.ev.ut : t1);
      if (ev && (!best || ev.ut < best.ev.ut)) best = { vessel: v, ev };
    }
    return best;
  }

  /** Move every vessel from state.ut to t1. */
  private advance(t1: number, rotate: number, events: SimEvent[]): void {
    const s = this.state;
    const h = t1 - s.ut;
    const ctx: StepContext = { system: this.system, catalogue: this.catalogue, events };
    const removed = new Set<VesselId>();
    for (const v of [...s.vessels]) {
      const r = v.id === s.activeVesselId ? rotate : 0;
      if (v.situation === 'rails') {
        propagateRails(v, this.body(v), t1, h);
        continue;
      }
      const outcome = v.situation === 'landed' ? stepLanded(v, h, r, ctx, s.ut) : stepFlight(v, h, r, ctx, s.ut);
      if (outcome === 'removed') removed.add(v.id);
    }
    this.removeVessels(removed);
  }

  private removeVessels(ids: Set<VesselId>): void {
    if (ids.size === 0) return;
    const s = this.state;
    s.vessels = s.vessels.filter((v) => !ids.has(v.id));
    if (s.activeVesselId !== null && ids.has(s.activeVesselId)) s.activeVesselId = null;
  }

  private removeDebris(v: VesselState, reason: string, events: SimEvent[]): void {
    events.push({ type: 'vesselRemoved', ut: this.state.ut, vesselId: v.id, reason });
    this.removeVessels(new Set([v.id]));
  }

  private nearActive(v: VesselState): boolean {
    const a = this.active();
    if (!a || a === v || a.parentBodyId !== v.parentBodyId) return false;
    return Math.hypot(a.pos.x - v.pos.x, a.pos.y - v.pos.y) < DEBRIS_RANGE;
  }

  /** Handle a rails event at state.ut. Returns true if the step should end here. */
  private handleRailsEvent(v: VesselState, ev: RailsEvent, events: SimEvent[]): boolean {
    const s = this.state;
    const isActive = v.id === s.activeVesselId;
    if (ev.kind === 'soi') {
      let stop = false;
      if (isActive && s.warpIndex > RAILS_WARP_MIN) {
        this.setWarp(RAILS_WARP_MIN, railsEventReason(this.system, v, ev), events);
        stop = true;
      }
      changeSoi(this.system, v, ev.toBodyId, s.ut, events);
      return stop;
    }
    // Descending through the rails floor.
    const body = this.body(v);
    if (isActive) {
      leaveRails(v, s.ut, events);
      if (s.warpIndex > MAX_PHYSICS_WARP_INDEX) {
        this.setWarp(0, body.atmosphere ? 'atmosphere entry' : 'low altitude', events);
        return true;
      }
      return false;
    }
    if (this.nearActive(v)) leaveRails(v, s.ut, events);
    else this.removeDebris(v, body.atmosphere ? 'debris re-entered unattended' : 'debris lost below terrain clearance', events);
    return false;
  }

  /** SOI changes for force-integrated vessels, flight -> rails, and debris clean-up. */
  private afterSegment(rotate: number, events: SimEvent[]): void {
    const s = this.state;
    for (const v of [...s.vessels]) {
      if (v.situation !== 'flight') continue;
      const to = flightSoiChange(this.system, v, s.ut);
      if (to) changeSoi(this.system, v, to, s.ut, events);
      const body = this.body(v);
      if (v.id === s.activeVesselId) {
        if (canEnterRails(v, body, this.catalogue, { rotate, checkAttitude: true })) enterRails(v, body, s.ut, events);
      } else if (canEnterRails(v, body, this.catalogue, { rotate: 0, checkAttitude: false })) {
        enterRails(v, body, s.ut, events);
      } else if (!this.nearActive(v)) {
        this.removeDebris(v, 'debris out of range', events);
      }
    }
  }

  setManeuverNodes(vesselId: VesselId, nodes: ManeuverNode[]): void {
    const v = this.state.vessels.find((x) => x.id === vesselId);
    if (!v) return;
    v.nodes = nodes.map((n) => ({ ...n })).sort((a, b) => a.ut - b.ut);
  }

  switchVessel(vesselId: VesselId): boolean {
    const s = this.state;
    if (vesselId === s.activeVesselId) return true;
    if (!s.vessels.some((v) => v.id === vesselId)) return false;
    const target = s.vessels.find((v) => v.id === vesselId)!;
    const current = this.active();
    if (current && current.situation === 'flight') {
      // Mid-flight you may only hop to something close by (a dropped stage), which the world
      // keeps simulating; the vessel left behind has its engines cut.
      const near =
        target.parentBodyId === current.parentBodyId &&
        Math.hypot(target.pos.x - current.pos.x, target.pos.y - current.pos.y) <= SWITCH_RANGE;
      if (!near) return false;
      current.throttle = 0;
    }
    s.activeVesselId = vesselId;
    s.warpIndex = 0;
    return true;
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
    s.warpIndex = 0;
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

/** Can this vessel be recovered: landed on the home world (the launch site's body)? */
export function canRecover(system: StarSystem, v: VesselState | undefined | null): boolean {
  return !!v && v.situation === 'landed' && v.parentBodyId === system.launchSite.bodyId;
}

/**
 * Recover a vessel landed on the home world: remove it from the world (the active vessel
 * becomes null if it was active). Returns false, changing nothing, if it cannot be recovered.
 */
export function recoverVessel(world: World, vesselId: VesselId): boolean {
  const s = world.state;
  const v = s.vessels.find((x) => x.id === vesselId);
  if (!canRecover(world.system, v)) return false;
  s.vessels = s.vessels.filter((x) => x.id !== vesselId);
  if (s.activeVesselId === vesselId) s.activeVesselId = null;
  if (s.warpIndex > 0) s.warpIndex = 0;
  return true;
}

/**
 * Clear the launch pad before a new launch: remove vessels landed within `radius` metres of the
 * launch site (left there by an earlier flight). Returns the ids removed.
 */
export function clearLaunchSite(world: World, radius = 100): VesselId[] {
  const s = world.state;
  const site = world.system.launchSite;
  const body = world.system.bodies[site.bodyId];
  const removed: VesselId[] = [];
  s.vessels = s.vessels.filter((v) => {
    if (v.situation !== 'landed' || v.parentBodyId !== site.bodyId || v.landedSurfaceAngle === null) return true;
    const along = Math.abs(wrapAngle(v.landedSurfaceAngle - site.surfaceAngle)) * body.radius;
    if (along > radius) return true;
    removed.push(v.id);
    return false;
  });
  if (s.activeVesselId !== null && removed.includes(s.activeVesselId)) s.activeVesselId = null;
  return removed;
}
