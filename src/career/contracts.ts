import type { BodyDef, BodyId, SimEvent, VesselId, VesselState, WorldState } from '../core/types';
import { altitudeAt, terrainClearanceAltitude } from '../core/bodies/surface';
import { apoapsisRadius, periapsisRadius, stateToElements } from '../core/orbit';
import { railsFloorRadius } from '../core/flight/rails';
import { isCrewed } from '../core/save/programme';
import { MILESTONES } from './data/milestones';
import { formatFunds, transact } from './economy';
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
  /** Reach `min` metres above the datum of `body` (in flight, not standing on a mountain). */
  | { kind: 'altitude'; body: BodyId; min: number }
  /** Climb above `body`'s atmosphere (or its terrain-clearance height, if it has none). */
  | { kind: 'space'; body: BodyId }
  /** Be on a stable orbit of `body`: periapsis clear of atmosphere and terrain, apoapsis inside its sphere of influence. */
  | { kind: 'orbit'; body: BodyId }
  /** Be inside `body`'s sphere of influence. */
  | { kind: 'soi'; body: BodyId }
  /** Touch down on `body` in one piece (on the home world: after flying, not standing on the pad). */
  | { kind: 'landed'; body: BodyId }
  /** Be recovered on the home world. */
  | { kind: 'recovered' };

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
}

export interface ContractsState {
  list: ContractEntry[];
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
  return { list };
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
  return notices;
}

// --- Player actions ---------------------------------------------------------------------------------

/** Accept an offered contract: it becomes active and the advance is paid. Changes `career`. */
export function acceptContract(career: CareerState, id: string, ut: number): CareerResult {
  const c = findContract(career, id);
  if (!c || c.status !== 'offered') return { ok: false, message: 'That contract is not on offer.' };
  c.status = 'active';
  c.acceptedUt = ut;
  const notices: CareerNotice[] = [{ kind: 'contract', text: `Contract accepted: ${c.def.title}.`, contractId: id }];
  if (c.def.advance > 0) {
    transact(career, { ut, kind: 'advance', funds: c.def.advance, science: 0, text: `Advance: ${c.def.title}` });
    notices.push({ kind: 'payment', text: `Advance received for ${c.def.title}: ${formatFunds(c.def.advance)}.`, funds: c.def.advance, contractId: id });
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
    notices.push({ kind: 'charge', text: `Advance for ${c.def.title} returned: ${formatFunds(-c.def.advance)}.`, funds: -c.def.advance, contractId: id });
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

/** Is the vessel on a stable orbit of its parent body right now? */
export function onStableOrbit(v: VesselState, body: BodyDef, ut: number): boolean {
  if (v.situation === 'landed') return false;
  const el = v.situation === 'rails' && v.orbit ? v.orbit : stateToElements({ pos: v.pos, vel: v.vel }, body.mu, ut);
  if (!(el.a > 0) || el.e >= 1) return false;
  return periapsisRadius(el) > railsFloorRadius(body) && apoapsisRadius(el) < body.soiRadius;
}

/**
 * Does this condition hold for this vessel now? `v` is the vessel as it stands (absent if it has
 * just left the world); `facts` are what happened to it this frame.
 */
export function meets(cond: ContractCondition, v: VesselState | undefined, facts: Fact[], ctx: CareerContext, ut: number): boolean {
  const has = (kind: Fact['kind'], body?: BodyId) => facts.some((f) => f.kind === kind && (body === undefined || f.body === body));
  switch (cond.kind) {
    case 'recovered':
      return has('recovered');
    case 'soi':
      return has('soi', cond.body) || (!!v && v.parentBodyId === cond.body);
    case 'landed': {
      if (has('landed', cond.body)) return true;
      // State alone is enough away from home; on the home world it must be a touchdown (the
      // pad does not count), which only the 'landed' event shows.
      return !!v && v.situation === 'landed' && v.parentBodyId === cond.body && cond.body !== ctx.system.launchSite.bodyId;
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
      return `Reach ${cond.min >= 10_000 ? `${(cond.min / 1000).toLocaleString('en-GB')} km` : `${cond.min.toLocaleString('en-GB')} m`} above ${name(cond.body)}`;
    case 'space':
      return `Climb above ${name(cond.body)}'s atmosphere`;
    case 'orbit':
      return `Enter a stable orbit of ${name(cond.body)}`;
    case 'soi':
      return cond.body === ctx.system.rootId ? `Escape into ${name(cond.body)}'s sphere of influence` : `Enter ${name(cond.body)}'s sphere of influence`;
    case 'landed':
      return `Land on ${name(cond.body)}`;
    case 'recovered':
      return `Recover the vessel on ${name(ctx.system.launchSite.bodyId)}`;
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

/** Advance one active contract with what the candidates show. Returns true if it changed. */
function advance(c: ContractEntry, cands: Candidate[], ctx: CareerContext, ut: number, notices: CareerNotice[]): boolean {
  const conds = c.def.conditions;
  let changed = false;
  if (!c.def.sequence) {
    conds.forEach((cond, i) => {
      if (c.progress[i].done) return;
      const hit = cands.find((k) => meets(cond, k.v, k.facts, ctx, ut));
      if (!hit) return;
      c.progress[i] = { done: true, vesselId: hit.id, vesselName: hit.name, ut };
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
    while (step < conds.length && meets(conds[step], k.v, k.facts, ctx, ut)) step++;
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
  transact(career, { ut, kind: 'reward', funds: c.def.reward, science, text: `Completed: ${c.def.title}` });
  notices.push({
    kind: 'contract',
    text: `Contract complete: ${c.def.title}. ${formatFunds(c.def.reward)} received${science ? `, ${science} science` : ''}.`,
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
    text: `Contract failed: ${c.def.title}.${penalty > 0 ? ` Penalty ${formatFunds(-penalty)}.` : ''} The board is "not angry, just disappointed".`,
    funds: penalty > 0 ? -penalty : undefined,
    contractId: c.id,
  });
}

/** Run every active contract against these candidates; complete and fail as due; refresh offers. */
function runContracts(career: CareerState, cands: Candidate[], ctx: CareerContext, ut: number): CareerNotice[] {
  const notices: CareerNotice[] = [];
  let completedAny = false;
  for (const c of career.contracts.list) {
    if (c.status !== 'active') continue;
    advance(c, cands, ctx, ut, notices);
    if (c.progress.every((p) => p.done)) {
      complete(career, c, ut, notices);
      completedAny = true;
    } else if (c.def.deadline !== undefined && c.acceptedUt !== undefined && ut > c.acceptedUt + c.def.deadline) {
      fail(career, c, ut, notices);
    }
  }
  if (completedAny || career.contracts.list.some((c) => (c.status === 'declined' || c.status === 'failed') && ut >= (c.closedUt ?? 0) + REOFFER_DELAY)) {
    notices.push(...refreshOffers(career, ut));
  }
  return notices;
}

/**
 * Check every active contract against the world as it stands and this frame's sim events.
 * Changes `career` (progress, payments). Returns what to tell the player.
 */
export function observeContracts(career: CareerState, state: WorldState, events: readonly SimEvent[], ctx: CareerContext): CareerNotice[] {
  if (!career.contracts.list.some((c) => c.status === 'active' || c.status === 'declined' || c.status === 'failed')) return [];
  return runContracts(career, candidates(state, factsFrom(events), ctx), ctx, state.ut);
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
    notices = runContracts(career, cand, ctx, event.ut);
  }
  // The vessel is gone either way: its progress through any sequence goes with it.
  for (const c of career.contracts.list) {
    if (c.status !== 'active' || !c.vessels?.some((x) => x.vesselId === event.vesselId)) continue;
    c.vessels = c.vessels.filter((x) => x.vesselId !== event.vesselId);
    syncSequenceProgress(c);
  }
  return notices;
}
