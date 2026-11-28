import type { BodyDef, BodyId, SimEvent, VesselId, VesselState, WorldState } from '../core/types';
import { altitudeAt, terrainClearanceAltitude } from '../core/bodies/surface';
import { apoapsisRadius, periapsisRadius, stateToElements } from '../core/orbit';
import { railsFloorRadius } from '../core/flight/rails';
import { isCrewed } from '../core/save/programme';
import { vesselMassProps } from '../core/vessel/massProps';
import { GEN_OFFER_CAP, GEN_PER_TICK, GEN_REFRESH_INTERVAL, pruneGenerated, topUpGenerated, type GenMeta } from './data/generatedContracts';
import { formatDays, formatKm, formatKmRange, formatTonnes } from './data/generatedText';
import { MILESTONES } from './data/milestones';
import { distanceFromLaunchSite, transact } from './economy';
import type { CareerContext, CareerEvent, CareerNotice, CareerResult, CareerState } from './types';

/**
 * Contracts (S12): the board's requests, their conditions, and their money.
 *
 * A contract is data (`ContractDef`): a title and memo, an advance paid on acceptance, a reward
 * paid on completion, and a list of conditions. Conditions are checked by pure functions over
 * the world state and the simulation events each frame (`observeContracts`), plus the career's
 * own events (a recovery) through `contractEvent`. Only crewed vessels count: a vessel whose
 * root part is a command part (pod or probe), never a spent stage.
 *
 * - Plain contracts: each condition is met independently, by any vessel, and stays met.
 * - `sequence: true`: the conditions must be met in order by one and the same vessel
 *   ("orbit Brindle, then come home and be recovered"). Each vessel's progress is tracked; a
 *   lost vessel loses its progress.
 *
 * Several contracts can be active at once. Each condition records which vessel met it, when.
 *
 * Wave 4b (generated contracts) adds contracts by putting more `ContractEntry` items in
 * `career.contracts.list` (with `kind: 'generated'`, ids minted from `counters.contractSeq`) and,
 * if needed, new condition kinds in `meets()`. Milestones are offered by `refreshOffers`.
 */

// --- Data -------------------------------------------------------------------------------------------

export type ContractCondition =
  /** Reach `min` metres above the datum ("sea level") of `body`, in flight. Brindle's pad is ~1,320 m up. */
  | { kind: 'altitude'; body: BodyId; min: number }
  /** Climb above `body`'s atmosphere (or its terrain-clearance height, if it has none). */
  | { kind: 'space'; body: BodyId }
  /** Be on a stable orbit of `body`: periapsis clear of atmosphere and terrain, apoapsis inside its sphere of influence. */
  | { kind: 'orbit'; body: BodyId }
  /** Be inside `body`'s sphere of influence. */
  | { kind: 'soi'; body: BodyId }
  /**
   * Touch down on `body` in one piece (on the home world: after flying, not standing on the pad).
   * With `minMass`: the landed vessel weighs at least that much (kg), propellant included.
   */
  | { kind: 'landed'; body: BodyId; minMass?: number }
  /** Be recovered on the home world; with `within`, no further than that from the launch site (m, along the surface). */
  | { kind: 'recovered'; within?: number }
  /**
   * Be on a stable orbit of `body` whose periapsis and apoapsis altitudes (m above the datum) each
   * lie inside their window, limits included. With `hold` (game seconds): stay inside the windows
   * that long without a break. (S16)
   */
  | { kind: 'orbitWindow'; body: BodyId; peMin: number; peMax: number; apMin: number; apMax: number; hold?: number }
  /**
   * Pass within `maxAlt` metres of `body`'s datum: be that low now, or be outbound on a path whose
   * periapsis was that low (so a pass at high time warp, between two looks, still counts). (S16)
   */
  | { kind: 'closeApproach'; body: BodyId; maxAlt: number };

export interface ContractDef {
  id: string;
  kind: 'milestone' | 'generated';
  title: string;
  /** The board's request, in the house voice. */
  memo: string;
  /** The department that sent it. */
  from: string;
  /** Paid on acceptance (credits). */
  advance: number;
  /** Paid on completion (credits). */
  reward: number;
  /** Science points paid on completion. */
  science?: number;
  /** Charged if the contract fails (credits). */
  penalty?: number;
  /** Game seconds after acceptance by which it must be complete; absent = no deadline. */
  deadline?: number;
  conditions: ContractCondition[];
  /** Conditions must be met in order, by the same vessel. */
  sequence?: boolean;
  /** Contract ids that must be completed before this one is offered. */
  requires?: string[];
  /** Generated contracts: the generator's notes (template, body, what it proves). */
  gen?: GenMeta;
}

export type ContractStatus = 'offered' | 'active' | 'completed' | 'failed' | 'declined';

export interface ConditionProgress {
  done: boolean;
  vesselId?: VesselId;
  vesselName?: string;
  ut?: number;
}

/** One contract in a career: its terms (a copy, so saved contracts keep their terms) and where it stands. */
export interface ContractEntry {
  id: string;
  def: ContractDef;
  status: ContractStatus;
  offeredUt: number;
  acceptedUt?: number;
  /** When it was completed, failed or declined. */
  closedUt?: number;
  /** One per condition, for display. For a sequence, the progress of the vessel furthest along. */
  progress: ConditionProgress[];
  /** Sequence contracts only: how far each vessel has got. */
  vessels?: { vesselId: VesselId; name: string; step: number; uts: number[] }[];
  /** Generated offers: when the offer is withdrawn if not signed. */
  expiresUt?: number;
  /**
   * Generated contracts only count what happens after signing. On the first look after signing,
   * the vessels already meeting each condition are written down here (one list per condition);
   * such a vessel counts for that condition only once it has been seen not meeting it, or by a
   * fresh event (entering a sphere of influence, a touchdown, a recovery). Absent until that look.
   */
  baseline?: VesselId[][];
  /** Hold conditions: since when each vessel has been holding (`cond` is the condition index). */
  holds?: { vesselId: VesselId; cond: number; since: number }[];
}

export interface ContractsState {
  list: ContractEntry[];
  /** Game time of the next timed refresh of generated offers; absent = due now (older saves). */
  nextGenUt?: number;
}

/** Game seconds before a declined or failed milestone is offered again (one Brindle day). */
export const REOFFER_DELAY = 6 * 3600;

const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

function freshEntry(def: ContractDef, ut: number): ContractEntry {
  return {
    id: def.id,
    def: copy(def),
    status: 'offered',
    offeredUt: ut,
    progress: def.conditions.map(() => ({ done: false })),
    ...(def.sequence ? { vessels: [] } : {}),
  };
}

export function newContractsState(): ContractsState {
  return { list: [] };
}

const STATUSES: ContractStatus[] = ['offered', 'active', 'completed', 'failed', 'declined'];

/** Read the contracts slice of a saved career. Throws on malformed data. */
export function readContractsState(raw: unknown): ContractsState {
  const r = raw as { list?: unknown } | null;
  if (!r || !Array.isArray(r.list)) throw new Error('contracts are malformed');
  const list: ContractEntry[] = [];
  const seen = new Set<string>();
  for (const x of r.list as ContractEntry[]) {
    if (!x || typeof x.id !== 'string' || !x.def || !Array.isArray(x.def.conditions) || !STATUSES.includes(x.status)) {
      throw new Error('a contract is malformed');
    }
    if (seen.has(x.id)) throw new Error(`contract ${x.id} appears twice`);
    seen.add(x.id);
    const e = copy(x);
    if (!Array.isArray(e.progress) || e.progress.length !== e.def.conditions.length) e.progress = e.def.conditions.map(() => ({ done: false }));
    if (e.def.sequence && !Array.isArray(e.vessels)) e.vessels = [];
    list.push(e);
  }
  const next = (r as { nextGenUt?: unknown }).nextGenUt;
  return typeof next === 'number' && Number.isFinite(next) ? { list, nextGenUt: next } : { list };
}

export function findContract(career: CareerState, id: string): ContractEntry | undefined {
  return career.contracts.list.find((c) => c.id === id);
}

export function contractsWithStatus(career: CareerState, status: ContractStatus): ContractEntry[] {
  return career.contracts.list.filter((c) => c.status === status);
}

// --- Offers -----------------------------------------------------------------------------------------

/**
 * Offer every milestone whose prerequisites are complete and that is not yet on the books, and
 * re-offer declined or failed ones after `REOFFER_DELAY`. Changes `career`. Returns notices for
 * new offers (none on the first call of a new career).
 */
export function refreshOffers(career: CareerState, ut: number, milestones: ContractDef[] = MILESTONES): CareerNotice[] {
  const notices: CareerNotice[] = [];
  const completed = new Set(career.contracts.list.filter((c) => c.status === 'completed').map((c) => c.id));
  const quiet = career.contracts.list.length === 0;
  for (const def of milestones) {
    if (!(def.requires ?? []).every((r) => completed.has(r))) continue;
    const existing = findContract(career, def.id);
    if (existing) {
      const closed = existing.status === 'declined' || existing.status === 'failed';
      if (!closed || ut < (existing.closedUt ?? 0) + REOFFER_DELAY) continue;
      Object.assign(existing, freshEntry(def, ut));
      delete existing.acceptedUt;
      delete existing.closedUt;
    } else {
      career.contracts.list.push(freshEntry(def, ut));
    }
    if (!quiet) notices.push({ kind: 'contract', text: `New contract on offer: ${def.title}.`, contractId: def.id });
  }
  // Generated contracts (S16): tidy the board and fill it up to the cap.
  pruneGenerated(career, ut);
  const made = topUpGenerated(career, ut);
  if (!quiet && made.length > 0) {
    notices.push({
      kind: 'contract',
      text: made.length === 1 ? `New contract on offer: ${made[0].def.title}.` : `Mission Control has ${made.length} new contracts on offer.`,
      contractId: made.length === 1 ? made[0].id : undefined,
    });
  }
  return notices;
}

/** Is the timed refresh of generated offers due? */
export function generatorDue(career: CareerState, ut: number): boolean {
  return ut >= (career.contracts.nextGenUt ?? -Infinity);
}

/**
 * The timed refresh of generated offers (every `GEN_REFRESH_INTERVAL` of game time): withdraw
 * expired offers and add a few new ones. Quiet on purpose: at high warp it runs often, and the
 * board is there to be read. Changes `career`. Returns true if the board changed.
 */
export function refreshGenerated(career: CareerState, ut: number): boolean {
  const ids = career.contracts.list.map((c) => c.id).join();
  pruneGenerated(career, ut);
  // An empty board (an older save, or everything declined) is filled at once; otherwise a few a day.
  const empty = !career.contracts.list.some((c) => c.def.kind === 'generated' && c.status === 'offered');
  topUpGenerated(career, ut, empty ? GEN_OFFER_CAP : GEN_PER_TICK);
  career.contracts.nextGenUt = ut + GEN_REFRESH_INTERVAL;
  return career.contracts.list.map((c) => c.id).join() !== ids;
}

// --- Player actions ---------------------------------------------------------------------------------

/** Accept an offered contract: it becomes active and the advance is paid. Changes `career`. */
export function acceptContract(career: CareerState, id: string, ut: number): CareerResult {
  const c = findContract(career, id);
  if (!c || c.status !== 'offered') return { ok: false, message: 'That contract is not on offer.' };
  if (c.expiresUt !== undefined && ut >= c.expiresUt) return { ok: false, message: 'That offer has been withdrawn. The board moved on; it often does.' };
  c.status = 'active';
  c.acceptedUt = ut;
  const notices: CareerNotice[] = [];
  if (c.def.advance > 0) {
    transact(career, { ut, kind: 'advance', funds: c.def.advance, science: 0, text: `Advance: ${c.def.title}` });
    notices.push({ kind: 'payment', text: `Signed: ${c.def.title}. Advance received.`, funds: c.def.advance, contractId: id });
  } else {
    notices.push({ kind: 'contract', text: `Signed: ${c.def.title}.`, contractId: id });
  }
  return { ok: true, message: `Signed. ${c.def.from} has been informed and is cautiously optimistic.`, notices };
}

/** Decline an offered contract. It comes back after `REOFFER_DELAY`. Changes `career`. */
export function declineContract(career: CareerState, id: string, ut: number): CareerResult {
  const c = findContract(career, id);
  if (!c || c.status !== 'offered') return { ok: false, message: 'That contract is not on offer.' };
  c.status = 'declined';
  c.closedUt = ut;
  return { ok: true, message: 'Declined. It has been filed under "later", which is also where it will come back from.', notices: [] };
}

/**
 * Walk away from an active contract: the advance is paid back and it comes back on offer after
 * `REOFFER_DELAY`. Changes `career`.
 */
export function abandonContract(career: CareerState, id: string, ut: number): CareerResult {
  const c = findContract(career, id);
  if (!c || c.status !== 'active') return { ok: false, message: 'That contract is not active.' };
  c.status = 'declined';
  c.closedUt = ut;
  const notices: CareerNotice[] = [];
  if (c.def.advance > 0) {
    transact(career, { ut, kind: 'penalty', funds: -c.def.advance, science: 0, text: `Advance returned: ${c.def.title}` });
    notices.push({ kind: 'charge', text: `Abandoned: ${c.def.title}. Advance returned.`, funds: -c.def.advance, contractId: id });
  }
  return { ok: true, message: 'Contract abandoned. The advance has been returned with an apology.', notices };
}

// --- Conditions -------------------------------------------------------------------------------------

/** Something that happened to a vessel, read from sim events or career events. */
export interface Fact {
  vesselId: VesselId;
  kind: 'soi' | 'landed' | 'recovered';
  body: BodyId;
}

function factsFrom(events: readonly (SimEvent | CareerEvent)[]): Fact[] {
  const out: Fact[] = [];
  for (const e of events) {
    if (e.type === 'soiChanged') out.push({ vesselId: e.vesselId, kind: 'soi', body: e.to });
    else if (e.type === 'landed') out.push({ vesselId: e.vesselId, kind: 'landed', body: e.bodyId });
    else if (e.type === 'recovered') out.push({ vesselId: e.vesselId, kind: 'recovered', body: e.bodyId });
  }
  return out;
}

/** The altitude counted as "space" above a body. */
export function spaceAltitude(body: BodyDef): number {
  return body.atmosphere ? body.atmosphere.height : terrainClearanceAltitude(body);
}

const elementsOf = (v: VesselState, body: BodyDef, ut: number) => (v.situation === 'rails' && v.orbit ? v.orbit : stateToElements({ pos: v.pos, vel: v.vel }, body.mu, ut));

/** Is the vessel on a stable orbit of its parent body right now? */
export function onStableOrbit(v: VesselState, body: BodyDef, ut: number): boolean {
  if (v.situation === 'landed') return false;
  const el = elementsOf(v, body, ut);
  if (!(el.a > 0) || el.e >= 1) return false;
  return periapsisRadius(el) > railsFloorRadius(body) && apoapsisRadius(el) < body.soiRadius;
}

/** Are these apsis altitudes (m above the datum) inside an orbit window? Limits included. */
export function inOrbitWindow(peAlt: number, apAlt: number, w: { peMin: number; peMax: number; apMin: number; apMax: number }): boolean {
  return peAlt >= w.peMin && peAlt <= w.peMax && apAlt >= w.apMin && apAlt <= w.apMax;
}

/** The vessel's whole mass (kg), propellant included. */
export function vesselMass(v: VesselState, ctx: CareerContext): number {
  return vesselMassProps(v.parts, ctx.catalogue).mass;
}

/**
 * Does this condition hold for this vessel now? `v` is the vessel as it stands (absent if it has
 * just left the world); `facts` are what happened to it this frame.
 */
export function meets(cond: ContractCondition, v: VesselState | undefined, facts: Fact[], ctx: CareerContext, ut: number): boolean {
  const has = (kind: Fact['kind'], body?: BodyId) => facts.some((f) => f.kind === kind && (body === undefined || f.body === body));
  switch (cond.kind) {
    case 'recovered':
      return has('recovered') && (cond.within === undefined || (!!v && distanceFromLaunchSite(v, ctx, ut) <= cond.within));
    case 'soi':
      return has('soi', cond.body) || (!!v && v.parentBodyId === cond.body);
    case 'landed': {
      if (cond.minMass !== undefined && (!v || vesselMass(v, ctx) < cond.minMass)) return false;
      if (has('landed', cond.body)) return true;
      // State alone is enough away from home; on the home world it must be a touchdown (the
      // pad does not count), which only the 'landed' event shows.
      return !!v && v.situation === 'landed' && v.parentBodyId === cond.body && cond.body !== ctx.system.launchSite.bodyId;
    }
    case 'orbitWindow': {
      const body = ctx.system.bodies[cond.body];
      if (!v || !body || v.parentBodyId !== cond.body || !onStableOrbit(v, body, ut)) return false;
      const el = elementsOf(v, body, ut);
      return inOrbitWindow(periapsisRadius(el) - body.radius, apoapsisRadius(el) - body.radius, cond);
    }
    case 'closeApproach': {
      const body = ctx.system.bodies[cond.body];
      if (!v || !body || v.parentBodyId !== cond.body || v.situation === 'landed') return false;
      if (altitudeAt(body, v.pos) <= cond.maxAlt) return true;
      // Between two looks (high warp) the closest point may have been passed: count a vessel
      // heading out again whose periapsis was low enough.
      const outbound = v.pos.x * v.vel.x + v.pos.y * v.vel.y > 0;
      return outbound && periapsisRadius(elementsOf(v, body, ut)) - body.radius <= cond.maxAlt;
    }
    default: {
      if (!v || v.parentBodyId !== cond.body || v.situation === 'landed') return false;
      const body = ctx.system.bodies[cond.body];
      if (!body) return false;
      if (cond.kind === 'orbit') return onStableOrbit(v, body, ut);
      const min = cond.kind === 'altitude' ? cond.min : spaceAltitude(body);
      return altitudeAt(body, v.pos) >= min;
    }
  }
}

/** A short description of a condition, e.g. "Orbit Brindle". */
export function describeCondition(cond: ContractCondition, ctx: CareerContext): string {
  const name = (id: BodyId) => ctx.system.bodies[id]?.name ?? id;
  switch (cond.kind) {
    case 'altitude':
      return `Reach ${cond.min >= 10_000 ? `${(cond.min / 1000).toLocaleString('en-GB')} km` : `${cond.min.toLocaleString('en-GB')} m`} above ${name(cond.body)}'s sea level`;
    case 'space':
      return `Climb above ${name(cond.body)}'s atmosphere`;
    case 'orbit':
      return `Enter a stable orbit of ${name(cond.body)}`;
    case 'soi':
      return cond.body === ctx.system.rootId ? `Escape into ${name(cond.body)}'s sphere of influence` : `Enter ${name(cond.body)}'s sphere of influence`;
    case 'landed':
      return cond.minMass !== undefined ? `Land a vessel of at least ${formatTonnes(cond.minMass)} on ${name(cond.body)}` : `Land on ${name(cond.body)}`;
    case 'recovered':
      return cond.within !== undefined
        ? `Be recovered within ${formatKm(cond.within)} of the launch site`
        : `Recover the vessel on ${name(ctx.system.launchSite.bodyId)}`;
    case 'orbitWindow': {
      const w = `periapsis ${formatKmRange(cond.peMin, cond.peMax)}, apoapsis ${formatKmRange(cond.apMin, cond.apMax)}`;
      return cond.hold ? `Hold an orbit of ${name(cond.body)} (${w}) for ${formatDays(cond.hold)}` : `Orbit ${name(cond.body)}: ${w}`;
    }
    case 'closeApproach':
      return `Pass within ${formatKm(cond.maxAlt)} of ${name(cond.body)}`;
  }
}

// --- Progress ---------------------------------------------------------------------------------------

type Candidate = { v: VesselState | undefined; id: VesselId; name: string; facts: Fact[] };

function candidates(state: WorldState, facts: Fact[], ctx: CareerContext, extra?: VesselState): Candidate[] {
  const out: Candidate[] = [];
  const seen = new Set<VesselId>();
  const add = (v: VesselState) => {
    if (seen.has(v.id) || !isCrewed(v, ctx.catalogue)) return;
    seen.add(v.id);
    out.push({ v, id: v.id, name: v.name, facts: facts.filter((f) => f.vesselId === v.id) });
  };
  if (extra) add(extra);
  for (const v of state.vessels) add(v);
  return out;
}

/**
 * Generated contracts only: take the after-signing baseline on the first look at the whole world
 * after signing (a recovery seen before that waits for it). Then let go of vessels in the
 * baseline that no longer meet their condition. Returns false while there is no baseline yet.
 */
function baselineTaken(c: ContractEntry, cands: Candidate[], ctx: CareerContext, ut: number, wholeWorld: boolean): boolean {
  const conds = c.def.conditions;
  if (!c.baseline) {
    if (!wholeWorld) return false;
    c.baseline = conds.map((cond) => cands.filter((k) => meets(cond, k.v, [], ctx, ut)).map((k) => k.id));
    return true;
  }
  c.baseline = c.baseline.map((ids, i) =>
    ids.filter((id) => {
      const k = cands.find((x) => x.id === id);
      return !k || meets(conds[i], k.v, [], ctx, ut);
    }),
  );
  return true;
}

/** A fresh event that satisfies the condition this frame (it happened after signing, whatever the baseline). */
function freshEvent(cond: ContractCondition, facts: Fact[]): boolean {
  switch (cond.kind) {
    case 'soi':
      return facts.some((f) => f.kind === 'soi' && f.body === cond.body);
    case 'landed':
      return facts.some((f) => f.kind === 'landed' && f.body === cond.body);
    case 'recovered':
      return facts.some((f) => f.kind === 'recovered');
    default:
      return false;
  }
}

/**
 * Does this candidate count for condition `i` of this contract now (meets it, and not held back
 * by the baseline)? In a sequence only the first step is held back: a vessel past it has already
 * done something after signing, so what it does next is new too.
 */
function counts(c: ContractEntry, i: number, k: Candidate, ctx: CareerContext, ut: number): boolean {
  const cond = c.def.conditions[i];
  if (!meets(cond, k.v, k.facts, ctx, ut)) return false;
  if (c.def.sequence && i > 0) return true;
  return !c.baseline?.[i]?.includes(k.id) || freshEvent(cond, k.facts);
}

/** Track holds for a condition with `hold`; returns the hold that has lasted long enough, if any. */
function advanceHold(c: ContractEntry, i: number, hold: number, cands: Candidate[], ctx: CareerContext, ut: number): { vesselId: VesselId; since: number } | undefined {
  const holds = (c.holds ??= []);
  for (const k of cands) {
    const at = holds.findIndex((h) => h.vesselId === k.id && h.cond === i);
    if (counts(c, i, k, ctx, ut)) {
      if (at < 0) holds.push({ vesselId: k.id, cond: i, since: ut });
    } else if (at >= 0) {
      holds.splice(at, 1);
    }
  }
  // A long warp may jump past the deadline: only time held before it counts.
  const end = c.def.deadline !== undefined && c.acceptedUt !== undefined ? Math.min(ut, c.acceptedUt + c.def.deadline) : ut;
  return holds.find((h) => h.cond === i && end - h.since >= hold);
}

/** Advance one active contract with what the candidates show. Returns true if it changed. */
function advance(c: ContractEntry, cands: Candidate[], ctx: CareerContext, ut: number, notices: CareerNotice[]): boolean {
  const conds = c.def.conditions;
  let changed = false;
  if (!c.def.sequence) {
    conds.forEach((cond, i) => {
      if (c.progress[i].done) return;
      let hit: { id: VesselId; name: string } | undefined;
      let when = ut;
      if (cond.kind === 'orbitWindow' && cond.hold) {
        const h = advanceHold(c, i, cond.hold, cands, ctx, ut);
        if (h) {
          hit = { id: h.vesselId, name: cands.find((k) => k.id === h.vesselId)?.name ?? h.vesselId };
          when = h.since + cond.hold;
        }
      } else {
        hit = cands.find((k) => counts(c, i, k, ctx, ut));
      }
      if (!hit) return;
      c.progress[i] = { done: true, vesselId: hit.id, vesselName: hit.name, ut: when };
      changed = true;
      if (conds.length > 1) notices.push({ kind: 'contract', text: `${c.def.title}: ${describeCondition(cond, ctx).toLowerCase()} (${hit.name}).`, contractId: c.id, vesselId: hit.id });
    });
    return changed;
  }
  const vessels = (c.vessels ??= []);
  for (const k of cands) {
    let rec = vessels.find((x) => x.vesselId === k.id);
    const step0 = rec?.step ?? 0;
    let step = step0;
    while (step < conds.length && counts(c, step, k, ctx, ut)) step++;
    if (step === step0) continue;
    if (!rec) {
      rec = { vesselId: k.id, name: k.name, step: 0, uts: [] };
      vessels.push(rec);
    }
    for (let i = step0; i < step; i++) {
      rec.uts.push(ut);
      if (step < conds.length || i < step - 1) notices.push({ kind: 'contract', text: `${c.def.title}: ${describeCondition(conds[i], ctx).toLowerCase()} (${k.name}).`, contractId: c.id, vesselId: k.id });
    }
    rec.step = step;
    rec.name = k.name;
    changed = true;
  }
  if (changed) syncSequenceProgress(c);
  return changed;
}

/** For display: the progress of the vessel furthest along a sequence. */
function syncSequenceProgress(c: ContractEntry): void {
  const lead = (c.vessels ?? []).reduce<NonNullable<ContractEntry['vessels']>[number] | null>((best, x) => (!best || x.step > best.step ? x : best), null);
  c.progress = c.def.conditions.map((_, i) =>
    lead && i < lead.step ? { done: true, vesselId: lead.vesselId, vesselName: lead.name, ut: lead.uts[i] } : { done: false },
  );
}

function complete(career: CareerState, c: ContractEntry, ut: number, notices: CareerNotice[]): void {
  c.status = 'completed';
  c.closedUt = ut;
  const science = c.def.science ?? 0;
  // The vessel that met the last condition, so the post-flight memo can count the reward.
  const by = [...c.progress].reverse().find((p) => p.done && p.vesselId)?.vesselId;
  transact(career, { ut, kind: 'reward', funds: c.def.reward, science, text: `Completed: ${c.def.title}`, ...(by ? { vesselId: by } : {}) });
  notices.push({
    kind: 'contract',
    text: `Contract complete: ${c.def.title}.${science ? ` ${science} science.` : ''}`,
    funds: c.def.reward,
    science: science || undefined,
    contractId: c.id,
  });
}

function fail(career: CareerState, c: ContractEntry, ut: number, notices: CareerNotice[]): void {
  c.status = 'failed';
  c.closedUt = ut;
  const penalty = c.def.penalty ?? 0;
  if (penalty > 0) transact(career, { ut, kind: 'penalty', funds: -penalty, science: 0, text: `Failed: ${c.def.title}` });
  notices.push({
    kind: 'contract',
    text: `Contract failed: ${c.def.title}. The board is "not angry, just disappointed".`,
    funds: penalty > 0 ? -penalty : undefined,
    contractId: c.id,
  });
}

/** Run every active contract against these candidates; complete and fail as due; refresh offers. */
function runContracts(career: CareerState, cands: Candidate[], ctx: CareerContext, ut: number, wholeWorld: boolean): CareerNotice[] {
  const notices: CareerNotice[] = [];
  let completedAny = false;
  for (const c of career.contracts.list) {
    if (c.status !== 'active') continue;
    if (c.def.kind === 'generated' && !baselineTaken(c, cands, ctx, ut, wholeWorld)) continue;
    advance(c, cands, ctx, ut, notices);
    if (c.progress.every((p) => p.done)) {
      complete(career, c, ut, notices);
      completedAny = true;
    } else if (c.def.deadline !== undefined && c.acceptedUt !== undefined && ut > c.acceptedUt + c.def.deadline) {
      fail(career, c, ut, notices);
    }
  }
  if (completedAny || career.contracts.list.some((c) => c.def.kind === 'milestone' && (c.status === 'declined' || c.status === 'failed') && ut >= (c.closedUt ?? 0) + REOFFER_DELAY)) {
    notices.push(...refreshOffers(career, ut));
  }
  return notices;
}

/**
 * Check every active contract against the world as it stands and this frame's sim events.
 * Changes `career` (progress, payments). Returns what to tell the player.
 */
export function observeContracts(career: CareerState, state: WorldState, events: readonly SimEvent[], ctx: CareerContext): CareerNotice[] {
  if (generatorDue(career, state.ut)) refreshGenerated(career, state.ut);
  if (!career.contracts.list.some((c) => c.status === 'active' || (c.def.kind === 'milestone' && (c.status === 'declined' || c.status === 'failed')))) return [];
  return runContracts(career, candidates(state, factsFrom(events), ctx), ctx, state.ut, true);
}

/**
 * A career event (recovery or loss). For a recovery, `vessel` is the vessel just before it left
 * the world. Changes `career`. Returns what to tell the player.
 */
export function contractEvent(career: CareerState, event: CareerEvent, ctx: CareerContext, vessel?: VesselState): CareerNotice[] {
  let notices: CareerNotice[] = [];
  if (event.type === 'recovered' && vessel) {
    const facts = factsFrom([event]);
    const cand: Candidate[] = isCrewed(vessel, ctx.catalogue) ? [{ v: vessel, id: vessel.id, name: vessel.name, facts }] : [];
    notices = runContracts(career, cand, ctx, event.ut, false);
  }
  // The vessel is gone either way: its progress through any sequence goes with it.
  for (const c of career.contracts.list) {
    if (c.status !== 'active') continue;
    if (c.holds) c.holds = c.holds.filter((h) => h.vesselId !== event.vesselId);
    if (c.baseline) c.baseline = c.baseline.map((ids) => ids.filter((x) => x !== event.vesselId));
    if (!c.vessels?.some((x) => x.vesselId === event.vesselId)) continue;
    c.vessels = c.vessels.filter((x) => x.vesselId !== event.vesselId);
    syncSequenceProgress(c);
  }
  return notices;
}
