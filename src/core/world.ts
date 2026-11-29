import type {
  Blueprint,
  BodyDef,
  ControlInput,
  PartCatalogue,
  SasMode,
  SimEvent,
  StarSystem,
  StateVector,
  VesselId,
  VesselState,
  WarpToKind,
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
import { advanceDeployment } from './vessel/legs';
import { getPartDef } from './vessel/massProps';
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
  railsFloorRadius,
  type RailsEvent,
} from './flight/rails';
import {
  DEBRIS_RANGE,
  MAX_EVENTS_PER_STEP,
  PARACHUTE_DEPLOY_TIME,
  WARP_ALTITUDE_RADII,
  WARP_LOOKAHEAD_TICKS,
} from './flight/constants';
import { nodeAttitude } from './flight/control';
import {
  componentsIn,
  elementsToState,
  NODE_DONE_DV,
  NODE_EXEC_EARLY,
  NODE_MISSED_AFTER,
  NODE_WARP_LEAD,
  nodeBurnVector,
  nodeFrameOn,
  nodeTiming,
  apoapsisRadius,
  orbitPeriod,
  periapsisRadius,
  stateToElements,
  timeToApoapsis,
  timeToPeriapsis,
  vesselPropulsion,
} from './orbit';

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
 * Manoeuvre nodes (S7), `vessel.nodes`, earliest first:
 *  - SAS 'node' points along the first node's burn: each step the world writes that attitude into
 *    `sasTarget` (control.ts cannot, it is not given the time). `T` offers 'node' only when the
 *    vessel has a node. When a node is completed SAS switches to 'hold'.
 *  - Execution: while a vessel's engines push, from NODE_EXEC_EARLY before the first node's burn
 *    start, the delta-v actually applied (velocity change minus what coasting would have done)
 *    is projected on the burn direction and taken off the node; prograde and radial shrink by the
 *    same factor and are re-expressed so the burn keeps its direction in space as the orbit
 *    changes. Under NODE_DONE_DV left, the node is removed. A node NODE_MISSED_AFTER past its
 *    burn's end with the engines quiet is dropped as missed.
 *  - Warp: any warp above 1x eases down ahead of, and stops exactly at, NODE_WARP_LEAD seconds
 *    before the active vessel's first node's burn start (half the estimated burn time before the
 *    node), dropping to 1x; the step ends there. Warp asked for again after that stops once more
 *    exactly at the burn start. From the burn start on, warp is the player's business.
 *
 * Warp to (`ControlInput.warpTo`, kept as `state.warpTarget`): the request is resolved when it
 * arrives (resolveWarpTo) into a time WARP_TO_LEAD seconds before the active vessel's next
 * apoapsis or periapsis (the one after on an orbit that can go round, if the next is closer than
 * that) or its first node's burn start. Refused under thrust.
 * Each step the world then sets warp as high as it may (the same altitude, event and stop limits
 * as above; physics warp while rails warp is blocked) and stops at 1x exactly at that time. The
 * target ends there, at any other automatic stop (a node's, atmosphere entry, an SOI change while
 * warping), on an SOI change, landing or crash, when the active vessel changes, and when the
 * player warps, thrusts, turns or stages. While the vessel is force-integrated (coasting up
 * through the air at physics warp) an apsis target is resolved again every step, as drag moves it.
 *
 * Everything lives in `state` (plain JSON data): nothing derived is cached on the world, so a
 * state can be saved, loaded or swapped out between steps and give the same results.
 */

export { placeOnSurface };

export function emptyWorldState(): WorldState {
  return { ut: 0, vessels: [], activeVesselId: null, warpIndex: 0, nextVesselSeq: 1 };
}

const SAS_CYCLE: SasMode[] = ['off', 'hold', 'prograde', 'retrograde'];
/** 'node' joins the T cycle only while the vessel has a node. */
const SAS_CYCLE_WITH_NODE: SasMode[] = [...SAS_CYCLE, 'node'];
/** warpChanged reason when warp stops ahead of a node's burn. */
export const NODE_WARP_REASON = `manoeuvre node: burn starts in ${NODE_WARP_LEAD} s`;
/** warpChanged reason when warp (re-requested after the first stop) reaches the burn start itself. */
export const NODE_BURN_REASON = 'manoeuvre node: start the burn';
const RAILS_WARP_MIN = MAX_PHYSICS_WARP_INDEX + 1;
const MAX_WARP_INDEX = WARP_RATES.length - 1;
/** Most physics time one step may integrate (s): the highest physics-warp tick. */
const PHYSICS_CAP = WARP_RATES[MAX_PHYSICS_WARP_INDEX] * PHYSICS_DT;
/** Prefix of `warpChanged.reason` when the player's request was refused (warp index unchanged). */
export const WARP_REFUSED_PREFIX = 'refused: ';
/** Warp to stops this long (s) before the apsis or burn start it was asked for. */
export const WARP_TO_LEAD = 30;
/** warpChanged reason when warp to changes the rate on its way (not worth a message). */
export const WARP_TO_ADJUST = 'warp to';
/** Prefix of the warpChanged reason when a warp to starts; the target's name follows. */
export const WARP_TO_START_PREFIX = 'warp to: ';
const WARP_TO_NAME: Record<WarpToKind, string> = {
  apoapsis: 'apoapsis',
  periapsis: 'periapsis',
  node: 'the manoeuvre node burn',
};
/** warpChanged reason when a warp to arrives (warp back to 1x). */
export function warpToArrivedReason(kind: WarpToKind): string {
  return kind === 'node' ? `manoeuvre node: burn starts in ${WARP_TO_LEAD} s` : `${kind} in ${WARP_TO_LEAD} s`;
}
/** While the active vessel is in flight, switchVessel only reaches vessels this close (m). */
export const SWITCH_RANGE = 2000;

/** Longest vessel name renameVessel keeps (characters). */
export const VESSEL_NAME_MAX = 40;

/** Does this vessel carry a command part (pod or probe core)? Such vessels are never debris. */
export function hasCommandPart(v: VesselState, catalogue: PartCatalogue): boolean {
  return v.parts.some((p) => getPartDef(catalogue, p.defId).category === 'command');
}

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
    this.updateNodeAttitudes();
    if (active) this.applyControls(active, input, rotate, dt, events);
    const freshTarget = this.handleWarpTo(input, rotate, events);
    this.refreshWarpTarget(events);
    this.requestWarp(input.warpStep, events);
    const stops = this.warpStops();
    const firstStop = stops.find((t) => t.ut > s.ut)?.ut ?? null;
    this.autoWarp(events, firstStop, freshTarget);
    this.limitWarp(events, firstStop);
    let ended = false;

    let physicsTime = 0;
    let eventsHandled = 0;
    while (s.ut < endUt) {
      const physics = s.vessels.some((v) => v.situation === 'flight');
      if (physics && physicsTime >= PHYSICS_CAP * (1 - 1e-9)) break;
      let t1 = physics ? Math.min(endUt, s.ut + PHYSICS_DT) : endUt;
      if (endUt - t1 < 1e-9 * Math.max(1, Math.abs(endUt))) t1 = endUt;

      let hit = eventsHandled < MAX_EVENTS_PER_STEP ? this.earliestRailsEvent(s.ut, t1) : null;
      if (hit) t1 = hit.ev.ut;
      // Never warp past the point ahead of a node's burn, the burn start, or a warp-to target:
      // stop there at 1x.
      const nodeStop = stops.find((t) => t.ut > s.ut) ?? null;
      const nodeHit =
        nodeStop !== null && s.warpIndex > 0 && nodeStop.ut <= t1 && (!hit || nodeStop.ut < hit.ev.ut);
      if (nodeHit) {
        t1 = nodeStop.ut;
        hit = null;
      }

      const h = t1 - s.ut;
      if (h > 0) this.advance(t1, rotate, events);
      s.ut = t1;
      if (physics) physicsTime += h;

      let stop = false;
      if (hit) {
        eventsHandled++;
        stop = this.handleRailsEvent(hit.vessel, hit.ev, events);
      }
      if (nodeHit) {
        this.setWarp(0, nodeStop.reason, events);
        stop = true;
      }
      this.afterSegment(rotate, events);
      if (stop) {
        ended = true;
        break;
      }
      if (!hit && !nodeHit && h <= 0) break; // no progress possible (should not happen)
    }
    this.dropMissedNodes();
    this.endWarpTarget(ended, events);
    // A vessel left in flight stops being one once it has landed or gone on rails.
    for (const v of s.vessels) if (v.leftInFlight && v.situation !== 'flight') delete v.leftInFlight;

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
    const modeBefore = v.sasMode;
    if (input.sasMode !== null) v.sasMode = input.sasMode;
    if (input.sasCycle) {
      const cycle = v.nodes && v.nodes.length > 0 ? SAS_CYCLE_WITH_NODE : SAS_CYCLE;
      v.sasMode = cycle[(cycle.indexOf(v.sasMode) + 1) % cycle.length];
    }
    if (v.sasMode === 'hold' && (input.sasCycle || input.sasMode === 'hold')) v.sasTarget = v.angle;
    if (v.sasMode === 'node' && modeBefore !== 'node') {
      // Point at the node; with none, hold the current attitude.
      v.sasTarget = nodeAttitude(v, body, s.ut, this.system) ?? v.angle;
    }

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
      if (v.situation === 'flight') return hasCommandPart(v, this.catalogue) ? 'another vessel in flight' : 'debris in flight nearby';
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

  /** Automatic warp drops at the start of a step. `stop`: the next time warp must stop at. */
  private limitWarp(events: SimEvent[], stop: number | null): void {
    const s = this.state;
    if (s.warpIndex <= MAX_PHYSICS_WARP_INDEX) return;
    const blocker = this.railsWarpBlocker();
    if (blocker) {
      this.setWarp(MAX_PHYSICS_WARP_INDEX, blocker, events);
      return;
    }
    const active = this.active();
    if (!active || active.situation !== 'rails') return;
    const cap = this.railsWarpCap(active, s.warpIndex, stop);
    this.setWarp(cap.index, cap.reason, events);
  }

  /**
   * The fastest rails warp index up to `want` that the active vessel's altitude, its next rails
   * event and the next stop allow (never below RAILS_WARP_MIN), and why it is lower than `want`.
   */
  private railsWarpCap(active: VesselState, want: number, stop: number | null): { index: number; reason: string } {
    const s = this.state;
    const body = this.body(active);
    let idx = Math.min(want, maxWarpForAltitude(body, altitudeAt(body, active.pos)));
    let reason = 'altitude';
    const window = (rate: number) => WARP_LOOKAHEAD_TICKS * rate * PHYSICS_DT;
    const ev = nextRailsEvent(this.system, active, s.ut, s.ut + window(WARP_RATES[idx]));
    if (ev) {
      while (idx > RAILS_WARP_MIN && ev.ut - s.ut < window(WARP_RATES[idx])) idx--;
      if (idx < want) reason = railsEventReason(this.system, active, ev);
    }
    if (stop !== null && stop > s.ut) {
      const before = idx;
      while (idx > RAILS_WARP_MIN && stop - s.ut < window(WARP_RATES[idx])) idx--;
      if (idx < before && idx < want) reason = 'manoeuvre node ahead';
    }
    return { index: Math.max(idx, RAILS_WARP_MIN), reason };
  }

  // --- Warp to -------------------------------------------------------------------------------------

  /**
   * Apply this step's warp-to request, and drop a target the player has taken over from (warp
   * step, thrust, turn, staging) or that belongs to a vessel no longer active. Returns true when
   * a new target was set this step.
   */
  private handleWarpTo(input: ControlInput, rotate: number, events: SimEvent[]): boolean {
    const s = this.state;
    const t = s.warpTarget;
    const tookOver =
      input.warpStep !== 0 || input.stage || rotate !== 0 || (input.throttleSet ?? 0) > 0 || input.throttleRate > 0;
    if (t && (tookOver || t.vesselId !== s.activeVesselId)) delete s.warpTarget;
    if (input.warpTo === undefined) return false;
    if (input.warpTo === null) {
      delete s.warpTarget;
      this.setWarp(0, 'player', events);
      return false;
    }
    const kind = input.warpTo;
    const active = this.active();
    const at = active ? resolveWarpTo(active, this.body(active), this.catalogue, s.ut, kind) : 'no active vessel';
    if (!active || typeof at === 'string') {
      events.push({ type: 'warpChanged', ut: s.ut, warpIndex: s.warpIndex, reason: WARP_REFUSED_PREFIX + at });
      return false;
    }
    s.warpTarget = { kind, vesselId: active.id, ut: at };
    return true;
  }

  /**
   * While the target's vessel is force-integrated (coasting up through the air), drag moves its
   * apsides: resolve an apsis target again each step, never rolling over to the next lap. One
   * that is now under WARP_TO_LEAD away (or gone) arrives here and now.
   */
  private refreshWarpTarget(events: SimEvent[]): void {
    const s = this.state;
    const t = s.warpTarget;
    const v = this.active();
    if (!t || !v || t.kind === 'node' || v.situation !== 'flight') return;
    const at = resolveWarpTo(v, this.body(v), this.catalogue, s.ut, t.kind, false);
    if (typeof at === 'number') {
      t.ut = at;
      return;
    }
    delete s.warpTarget;
    this.setWarp(0, at === 'under thrust' ? at : warpToArrivedReason(t.kind), events);
  }

  /**
   * With a warp-to target, set warp as high as it may go this step (the limits limitWarp
   * applies, so the two never disagree). A new target announces itself even at an unchanged rate.
   */
  private autoWarp(events: SimEvent[], stop: number | null, fresh: boolean): void {
    const s = this.state;
    const t = s.warpTarget;
    const active = this.active();
    if (!t || !active) return;
    if (active.situation === 'flight') {
      const body = this.body(active);
      if (canEnterRails(active, body, this.catalogue, { rotate: 0, checkAttitude: false })) {
        enterRails(active, body, s.ut, events);
      }
    }
    let want = MAX_WARP_INDEX;
    if (this.railsWarpBlocker()) want = MAX_PHYSICS_WARP_INDEX;
    else if (active.situation === 'rails') want = this.railsWarpCap(active, want, stop).index;
    if (fresh) {
      s.warpIndex = want;
      events.push({ type: 'warpChanged', ut: s.ut, warpIndex: want, reason: WARP_TO_START_PREFIX + WARP_TO_NAME[t.kind] });
    } else {
      this.setWarp(want, WARP_TO_ADJUST, events);
    }
  }

  /** Where warp must stop this step, earliest first: the node's stops and the warp-to target. */
  private warpStops(): { ut: number; reason: string }[] {
    const stops = this.nodeWarpStops().map((ut, i) => ({ ut, reason: i === 0 ? NODE_WARP_REASON : NODE_BURN_REASON }));
    const t = this.state.warpTarget;
    if (t) stops.push({ ut: t.ut, reason: warpToArrivedReason(t.kind) });
    return stops.sort((a, b) => a.ut - b.ut);
  }

  /** End the warp-to target after a stop, or when its vessel changed SOI, landed, crashed or went. */
  private endWarpTarget(stopped: boolean, events: SimEvent[]): void {
    const s = this.state;
    const t = s.warpTarget;
    if (!t) return;
    const lapsed = events.some(
      (e) =>
        (e.type === 'soiChanged' || e.type === 'landed' || e.type === 'crashed' || e.type === 'vesselRemoved') &&
        e.vesselId === t.vesselId,
    );
    if (stopped || lapsed || t.ut <= s.ut || s.activeVesselId !== t.vesselId) delete s.warpTarget;
  }

  // --- Manoeuvre nodes ------------------------------------------------------------------------------

  /**
   * Where warp must stop for the active vessel's first node: NODE_WARP_LEAD before its burn
   * start, and the burn start itself (in case the player warps again after the first stop or
   * plans the node inside that window). Empty without a node.
   */
  private nodeWarpStops(): number[] {
    const v = this.active();
    const node = v?.nodes?.[0];
    if (!v || !node) return [];
    const start = nodeTiming(node, vesselPropulsion(v, this.catalogue)).burnStartUt;
    return [start - NODE_WARP_LEAD, start];
  }

  /** SAS 'node': aim every such vessel at its first node (kept as `sasTarget`, see control.ts). */
  private updateNodeAttitudes(): void {
    for (const v of this.state.vessels) {
      if (v.sasMode !== 'node' || !v.nodes || v.nodes.length === 0) continue;
      const a = nodeAttitude(v, this.body(v), this.state.ut, this.system);
      if (a !== null) v.sasTarget = a;
    }
  }

  /** Is this vessel's thrust (now) a burn for its first node? */
  private burningForNode(v: VesselState, body: BodyDef): boolean {
    const node = v.nodes?.[0];
    if (!node || v.situation !== 'flight') return false;
    if (!isThrusting(v, body, this.catalogue)) return false;
    const start = nodeTiming(node, vesselPropulsion(v, this.catalogue)).burnStartUt;
    return this.state.ut >= start - NODE_EXEC_EARLY;
  }

  /**
   * Take the delta-v a vessel just got from its engines (state `before` at `t0`, now at `t1`) off
   * its first node: see the header.
   */
  private executeNode(v: VesselState, before: StateVector, t0: number, t1: number): void {
    const node = v.nodes?.[0];
    if (!node) return;
    const mu = this.body(v).mu;
    // What coasting would have done over the segment; the rest is the engines (and any drag).
    const coast = elementsToState(stateToElements(before, mu, t0), mu, t1);
    const applied = { x: v.vel.x - coast.vel.x, y: v.vel.y - coast.vel.y };
    const burn = nodeBurnVector(before, mu, t0, node);
    const left = Math.hypot(burn.x, burn.y);
    if (!(left > 0)) return;
    const remaining = left - (applied.x * burn.x + applied.y * burn.y) / left;
    if (remaining < NODE_DONE_DV) {
      v.nodes = v.nodes!.slice(1);
      if (v.sasMode === 'node') {
        v.sasMode = 'hold';
        v.sasTarget = v.angle;
      }
      return;
    }
    // Same direction in space, shorter; expressed in the node frame of the orbit as it is now.
    const k = remaining / left;
    const frame = nodeFrameOn(stateToElements({ pos: v.pos, vel: v.vel }, mu, t1), mu, node.ut);
    const c = componentsIn(frame, { x: burn.x * k, y: burn.y * k });
    v.nodes = [{ ...node, prograde: c.prograde, radial: c.radial }, ...v.nodes!.slice(1)];
  }

  /** Drop first nodes whose burn ended NODE_MISSED_AFTER ago while the engines are quiet. */
  private dropMissedNodes(): void {
    const s = this.state;
    for (const v of s.vessels) {
      while (v.nodes && v.nodes.length > 0) {
        const node = v.nodes[0];
        if (s.ut <= node.ut + NODE_MISSED_AFTER) break; // cheap test first
        const t = nodeTiming(node, vesselPropulsion(v, this.catalogue));
        if (s.ut <= node.ut + (t.burnTime ?? 0) / 2 + NODE_MISSED_AFTER) break;
        if (v.situation !== 'rails' && isThrusting(v, this.body(v), this.catalogue)) break;
        v.nodes = v.nodes.slice(1);
      }
    }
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
        // Legs and parachutes keep unfolding while coasting (flight and landed steps do it in
        // stepFlight / stepLanded).
        advanceDeployment(v.parts, this.catalogue, h, PARACHUTE_DEPLOY_TIME);
        continue;
      }
      const body = this.body(v);
      const forNode = v.situation === 'flight' && this.burningForNode(v, body);
      const before = forNode ? { pos: { ...v.pos }, vel: { ...v.vel } } : null;
      const outcome = v.situation === 'landed' ? stepLanded(v, h, r, ctx, s.ut) : stepFlight(v, h, r, ctx, s.ut);
      if (outcome === 'removed') removed.add(v.id);
      else if (before && v.parentBodyId === body.id && v.situation === 'flight') this.executeNode(v, before, s.ut, t1);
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

  /**
   * Is this unattended vessel in flight kept although it is out of range of the active vessel?
   * Only one with a command part, while the player flies another vessel (a dropped stage, say)
   * or after the player switched away from it in flight (so it survives that stage crashing).
   * Released to the hub in the air with nobody flying, it is lost as before.
   */
  private keepsFlying(v: VesselState): boolean {
    if (!hasCommandPart(v, this.catalogue)) return false;
    return !!this.active() || v.leftInFlight === true;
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
      } else if (!this.nearActive(v) && !this.keepsFlying(v)) {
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
      current.leftInFlight = true;
    }
    delete target.leftInFlight;
    s.activeVesselId = vesselId;
    s.warpIndex = 0;
    delete s.warpTarget;
    return true;
  }

  renameVessel(vesselId: VesselId, name: string): boolean {
    const v = this.state.vessels.find((x) => x.id === vesselId);
    const clean = name.trim().slice(0, VESSEL_NAME_MAX);
    if (!v || !clean) return false;
    v.name = clean;
    return true;
  }

  removeVessel(vesselId: VesselId, reason: string): SimEvent | null {
    const s = this.state;
    if (!s.vessels.some((v) => v.id === vesselId)) return null;
    const wasActive = s.activeVesselId === vesselId;
    this.removeVessels(new Set([vesselId]));
    if (wasActive) {
      s.warpIndex = 0;
      delete s.warpTarget;
    }
    return { type: 'vesselRemoved', ut: s.ut, vesselId, reason };
  }

  releaseActiveVessel(): void {
    const s = this.state;
    const v = this.active();
    if (v) v.throttle = 0;
    s.activeVesselId = null;
    s.warpIndex = 0;
    delete s.warpTarget;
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
    delete s.warpTarget;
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

/**
 * When a warp to `kind` would stop (UT, s) for this vessel at `ut`, or why it cannot (the refusal
 * reason, without WARP_REFUSED_PREFIX). The world uses it for ControlInput.warpTo and the HUD for
 * its buttons, so the two agree:
 * - not under thrust (the apsis would move), not landed (apsides only);
 * - 'node': WARP_TO_LEAD before the first node's burn start, which must be further off than that;
 * - an apsis closer than WARP_TO_LEAD means the one after it, but only on an orbit that can go
 *   round once more (periapsis above the rails floor, apoapsis inside the sphere of influence);
 *   otherwise (or without `nextLap`) it is refused.
 */
export function resolveWarpTo(
  v: VesselState,
  body: BodyDef,
  catalogue: PartCatalogue,
  ut: number,
  kind: WarpToKind,
  nextLap = true,
): number | string {
  if (isThrusting(v, body, catalogue)) return 'under thrust';
  if (kind === 'node') {
    const node = v.nodes?.[0];
    if (!node) return 'no manoeuvre node';
    const at = nodeTiming(node, vesselPropulsion(v, catalogue)).burnStartUt - WARP_TO_LEAD;
    return at > ut ? at : `burn starts in under ${WARP_TO_LEAD} s`;
  }
  if (v.situation === 'landed') return 'landed';
  const el = v.situation === 'rails' && v.orbit ? v.orbit : stateToElements({ pos: v.pos, vel: v.vel }, body.mu, ut);
  const bound = el.a > 0 && el.e < 1;
  if (kind === 'apoapsis' && !bound) return 'no apoapsis on an escape trajectory';
  let t = kind === 'apoapsis' ? timeToApoapsis(el, body.mu, ut) : timeToPeriapsis(el, body.mu, ut);
  if (!Number.isFinite(t) || t < 0) return `${kind} already passed`;
  if (t <= WARP_TO_LEAD) {
    const lap = bound && periapsisRadius(el) > railsFloorRadius(body) && apoapsisRadius(el) < body.soiRadius;
    if (!lap || !nextLap) return `${kind} in under ${WARP_TO_LEAD} s`;
    t += orbitPeriod(el, body.mu);
  }
  return ut + t - WARP_TO_LEAD;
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
  delete s.warpTarget;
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
