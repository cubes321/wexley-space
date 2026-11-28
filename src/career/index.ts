import type { Blueprint, PartCatalogue, SimEvent, StarSystem, VesselId, VesselState, WorldState } from '../core/types';
import * as contracts from './contracts';
import * as crew from './crew';
import * as economy from './economy';
import * as science from './science';
import * as tech from './tech';
import { CAREER_VERSION, type CareerContext, type CareerNotice, type CareerResult, type CareerState } from './types';

/**
 * Career mode (S12, Wave 4a): the one entry point the app calls.
 *
 * The app holds a `CareerState` (null in sandbox) and calls:
 * - `observe` after every batch of world steps, with that batch's sim events;
 * - `checkLaunch` before a launch (the builder shows its answer) and `launched` after
 *   `spawnOnPad`;
 * - `recovered` just before a vessel is recovered (it is still in the world), `vesselLost` after
 *   one is destroyed or removed;
 * - `acceptContract` / `declineContract` / `abandonContract`, `buyTech`, `hireCrew` from the
 *   career scenes.
 *
 * Each returns `CareerNotice`s for toasts and the post-flight memo. This file only composes the
 * modules: `economy` and `contracts` (S12) and `tech`, `science` and `crew` (minimal versions,
 * replaced in Wave 4b behind the same signatures). New behaviour belongs in a module, not here.
 *
 * Everything is deterministic and DOM-free: time is the world's `ut`.
 */

export * from './types';
export { STARTING_FUNDS, formatFunds, partPrice, blueprintCost, recoveryEstimate, type RecoveryEstimate } from './economy';
export {
  describeCondition,
  contractsWithStatus,
  findContract,
  type ContractCondition,
  type ContractDef,
  type ContractEntry,
  type ContractStatus,
} from './contracts';
export { MILESTONES } from './data/milestones';
export { formatScience } from './memo';
export { crewAboard, seatsNeeded, type CrewMember } from './crew';
export { TECH_TREE, ownsTech, techForPart, type TechNode } from './tech';

export class CareerDataError extends Error {}

/**
 * A brand-new career: starting funds, the first milestones on offer, nothing else. `seed` drives
 * everything drawn by chance (the founding crew, hires, generated contracts); the app passes a
 * fresh one per programme. Without one it is the reference career (seed 1 and `FOUNDING_CREW`).
 */
export function newCareer(ut = 0, seed?: number): CareerState {
  const career: CareerState = {
    version: CAREER_VERSION,
    funds: 0,
    science: 0,
    economy: economy.newEconomyState(),
    contracts: contracts.newContractsState(),
    tech: tech.newTechState(),
    scienceData: science.newScienceState(),
    crew: crew.newCrewState(seed),
    ledger: [],
    counters: { ledgerSeq: 1, contractSeq: 1, allocations: 0, seed: (seed ?? 1) >>> 0 },
  };
  economy.transact(career, { ut, kind: 'allocation', funds: economy.STARTING_FUNDS, science: 0, text: 'Opening budget' });
  contracts.refreshOffers(career, ut);
  return career;
}

const finite = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

/**
 * Read a career from a save. Throws CareerDataError (with a readable message) if it is not one
 * or is damaged: a broken career is refused, never quietly turned into sandbox.
 */
export function readCareer(raw: unknown): CareerState {
  const r = raw as Partial<CareerState> | null;
  if (!r || typeof r !== 'object' || Array.isArray(r)) throw new CareerDataError('The career records are missing.');
  if (typeof r.version !== 'number') throw new CareerDataError('The career records have no version.');
  if (r.version > CAREER_VERSION) throw new CareerDataError(`The career records are version ${r.version}, from a newer edition (this one reads up to ${CAREER_VERSION}).`);
  if (!finite(r.funds) || !finite(r.science)) throw new CareerDataError('The career accounts are damaged (funds or science).');
  // A Wave 4a career (before the tech tree and the named crew) flew with every part approved, and
  // its crew slice holds an empty roster (the anonymous volunteers). Its tech slice is empty too,
  // which cannot be told from a new career's, so the roster is the sign: it keeps every part.
  // (A 4a career already re-saved by a later edition has its founders by now and cannot be told.)
  const rawRoster = (r.crew as { roster?: unknown } | undefined)?.roster;
  const wave4a = !Array.isArray(rawRoster) || rawRoster.length === 0;
  try {
    const c = r.counters as Partial<CareerState['counters']> | undefined;
    const ledger = Array.isArray(r.ledger) ? r.ledger.filter((e) => e && finite(e.seq) && finite(e.ut) && finite(e.funds) && typeof e.text === 'string') : [];
    return {
      version: CAREER_VERSION,
      funds: Math.round(r.funds),
      science: Math.round(r.science),
      economy: economy.readEconomyState(r.economy),
      contracts: contracts.readContractsState(r.contracts),
      tech: wave4a ? tech.allTechState() : tech.readTechState(r.tech),
      scienceData: science.readScienceState(r.scienceData),
      crew: crew.readCrewState(r.crew),
      ledger: JSON.parse(JSON.stringify(ledger)),
      counters: {
        ledgerSeq: finite(c?.ledgerSeq) ? c.ledgerSeq : ledger.reduce((m, e) => Math.max(m, e.seq + 1), 1),
        contractSeq: finite(c?.contractSeq) ? c.contractSeq : 1,
        allocations: finite(c?.allocations) ? c.allocations : 0,
        seed: finite(c?.seed) ? c.seed >>> 0 : 1,
      },
    };
  } catch (e) {
    throw new CareerDataError(`The career records are damaged: ${(e as Error).message}.`);
  }
}

export const copyCareer = (c: CareerState): CareerState => JSON.parse(JSON.stringify(c)) as CareerState;

const unlocked = (career: CareerState) => (defId: string) => tech.isPartUnlocked(career, defId);

// --- Every frame ---------------------------------------------------------------------------------

/**
 * Fold the world into the career: contract progress, science, crew; and, when nothing is being
 * flown, the bridging allocation if the programme is broke (counting what could be recovered
 * from the home world's surface; vessels in orbit do not hold it back). Changes `career`.
 */
export function observe(career: CareerState, state: WorldState, events: readonly SimEvent[], system: StarSystem, catalogue: PartCatalogue): CareerNotice[] {
  const ctx: CareerContext = { system, catalogue };
  const notices = [...contracts.observeContracts(career, state, events, ctx), ...science.observeScience(career, state, events, ctx)];
  crew.observeCrew(career, state, events, ctx);
  if (state.activeVesselId === null) notices.push(...economy.bridgeIfBroke(career, ctx, state.ut, unlocked(career), economy.recoverableValue(state, ctx)));
  return notices;
}

// --- Launch --------------------------------------------------------------------------------------

export type LaunchCheck = { ok: true; cost: number } | { ok: false; cost: number; reason: string };

/** Can this rocket be launched? Does not change anything. */
export function checkLaunch(career: CareerState, bp: Blueprint, ctx: CareerContext): LaunchCheck {
  const cost = economy.blueprintCost(bp, ctx.catalogue);
  const locked = bp.parts.find((p) => !tech.isPartUnlocked(career, p.defId));
  if (locked) {
    const name = ctx.catalogue[locked.defId]?.name ?? locked.defId;
    return { ok: false, cost, reason: `${name} is not approved for use yet. ${tech.lockedReason(career, locked.defId, ctx) ?? ''}`.trim() };
  }
  const noCrew = crew.crewForLaunch(career, bp, ctx);
  if (noCrew) return { ok: false, cost, reason: noCrew };
  if (cost > career.funds) {
    return {
      ok: false,
      cost,
      reason: `Over budget: this rocket costs ${economy.formatFunds(cost)} and the programme has ${economy.formatFunds(career.funds)}. Finance has declined to "find the difference".`,
    };
  }
  return { ok: true, cost };
}

/** A rocket has been put on the pad (after `checkLaunch` said yes): charge it, crew it. Changes `career`. */
export function launched(career: CareerState, vessel: VesselState, bp: Blueprint, ut: number, ctx: CareerContext): CareerNotice[] {
  const cost = economy.blueprintCost(bp, ctx.catalogue);
  return [...economy.chargeLaunch(career, vessel.id, vessel.name, cost, ut), ...crew.assignCrew(career, vessel, ut, ctx)];
}

// --- Recovery and loss ---------------------------------------------------------------------------

/**
 * A vessel is being recovered on the home world. Call it while the vessel is still in the
 * world (`vessel` as it stands). Pays the refund, completes "recover" conditions, returns data
 * and crew. Changes `career`.
 */
export function recovered(career: CareerState, vessel: VesselState, ut: number, ctx: CareerContext): CareerNotice[] {
  return [
    ...economy.payRecovery(career, vessel, ctx, ut),
    ...contracts.contractEvent(career, { type: 'recovered', ut, vesselId: vessel.id, bodyId: vessel.parentBodyId }, ctx, vessel),
    ...science.recoverScience(career, vessel, ut, ctx),
    ...crew.crewRecovered(career, vessel, ut),
  ];
}

/**
 * A vessel came apart at staging (the world's `vesselSplit` event). Call it for each such event in
 * order, before handling any loss in the same batch, with the world state after the batch: a pod
 * staged away takes its own crew, and data moves with the command part. Changes `career`.
 */
export function vesselSplit(career: CareerState, vesselId: VesselId, newVesselId: VesselId, state: WorldState, ctx: CareerContext): CareerNotice[] {
  science.splitScience(career, vesselId, newVesselId, state, ctx);
  return crew.splitCrew(career, vesselId, newVesselId, state, ctx);
}

/**
 * A vessel is being scrapped where it stands on the home world (the pad prompt's "scrap", the
 * launch site cleared for a new rocket, terminate from the tracking station): its crew walk back
 * to their desks instead of being lost with it. Call it before `vesselLost`. Changes `career`.
 */
export function standDown(career: CareerState, vesselId: VesselId): CareerNotice[] {
  return crew.standDownCrew(career, vesselId);
}

/** A vessel was destroyed or removed (it is already gone from the world). Changes `career`. */
export function vesselLost(career: CareerState, vesselId: VesselId, ut: number, ctx: CareerContext): CareerNotice[] {
  economy.writeOffFlight(career, vesselId);
  return [
    ...contracts.contractEvent(career, { type: 'lost', ut, vesselId }, ctx),
    ...science.loseScience(career, vesselId, ut),
    ...crew.crewLost(career, vesselId, ut),
  ];
}

// --- Player actions ------------------------------------------------------------------------------

export function acceptContract(career: CareerState, id: string, ut: number): CareerResult {
  return contracts.acceptContract(career, id, ut);
}

export function declineContract(career: CareerState, id: string, ut: number): CareerResult {
  return contracts.declineContract(career, id, ut);
}

export function abandonContract(career: CareerState, id: string, ut: number): CareerResult {
  return contracts.abandonContract(career, id, ut);
}

export function buyTech(career: CareerState, techId: string, ut: number): CareerResult {
  return tech.buyTech(career, techId, ut);
}

export function hireCrew(career: CareerState, ut: number): CareerResult {
  return crew.hireCrew(career, ut);
}

// --- Questions the UI asks -----------------------------------------------------------------------

export function isPartUnlocked(career: CareerState, defId: string): boolean {
  return tech.isPartUnlocked(career, defId);
}

export function lockedReason(career: CareerState, defId: string, ctx: CareerContext): string | null {
  return tech.lockedReason(career, defId, ctx);
}

export function crewSummary(career: CareerState): string {
  return crew.crewSummary(career);
}

/** Ledger entries about one vessel since a ledger sequence number (for the post-flight memo). */
export function ledgerSince(career: CareerState, seq: number): CareerState['ledger'] {
  return career.ledger.filter((e) => e.seq >= seq);
}
