import type { BodyId, PartCatalogue, StarSystem, VesselId } from '../core/types';
import type { ContractsState } from './contracts';
import type { CrewState } from './crew';
import type { EconomyState } from './economy';
import type { ScienceState } from './science';
import type { TechState } from './tech';

/**
 * Career mode's shared types (S12, Wave 4a).
 *
 * The career is plain JSON data (`CareerState`) changed only by the functions in this folder.
 * Every function is deterministic: time comes in as `ut` (game seconds), never from a clock, and
 * nothing here imports from the DOM, Pixi, Preact or `src/app`. That keeps the whole career
 * testable in milliseconds, like the simulation core.
 *
 * The state is split into slices, one per module, so that each Wave 4b session owns one file
 * and one slice: `economy` (S12), `contracts` (S12), `tech`, `science` and `crew` (Wave 4b).
 * Each module exports its own `new…State()` and `read…State(raw)`; `state.ts` only composes them.
 */

export type { ProgrammeMode } from '../core/save/programme';

/** What every career function is given about the game: the star system and the parts. */
export interface CareerContext {
  system: StarSystem;
  catalogue: PartCatalogue;
}

export const CAREER_VERSION = 1 as const;

export interface CareerState {
  version: typeof CAREER_VERSION;
  /** Spendable money (whole credits). Never negative after a transaction the career allows. */
  funds: number;
  /** Science points (whole points). Spent on tech by the Wave 4b tech module. */
  science: number;
  economy: EconomyState;
  contracts: ContractsState;
  tech: TechState;
  /** Owned by the science module (Wave 4b): what has been measured where. */
  scienceData: ScienceState;
  crew: CrewState;
  /** Recent money and science movements, newest last (capped; see LEDGER_LIMIT). */
  ledger: LedgerEntry[];
  /** Counters for deterministic ids and generation. */
  counters: CareerCounters;
}

export interface CareerCounters {
  /** Next ledger entry sequence number. */
  ledgerSeq: number;
  /** Next contract instance number (generated contracts mint ids from it in Wave 4b). */
  contractSeq: number;
  /** Bridging allocations issued so far. */
  allocations: number;
  /** Seed for deterministic generation (Wave 4b's generated contracts, crew names). */
  seed: number;
}

export type LedgerKind = 'launch' | 'recovery' | 'advance' | 'reward' | 'penalty' | 'allocation' | 'tech' | 'crew' | 'science';

export interface LedgerEntry {
  seq: number;
  ut: number;
  kind: LedgerKind;
  /** Funds change (credits; negative = money out). */
  funds: number;
  /** Science change (points). */
  science: number;
  /** One line for the ledger, in the house voice. */
  text: string;
  /** The vessel the entry concerns, if any (for the post-flight memo). */
  vesselId?: VesselId;
}

/**
 * Something the player should be told: shown as a toast over any scene and, when it concerns a
 * flight, in the post-flight memo.
 */
export interface CareerNotice {
  kind: 'payment' | 'charge' | 'contract' | 'allocation' | 'science' | 'crew' | 'info';
  text: string;
  /** Funds change it reports (credits), if any. */
  funds?: number;
  science?: number;
  vesselId?: VesselId;
  /** The contract it concerns, if any. */
  contractId?: string;
}

/** The outcome of a player action on the career (accept, decline, buy, hire). */
export type CareerResult = { ok: true; message: string; notices: CareerNotice[] } | { ok: false; message: string };

/**
 * Things that happened to a vessel that state alone cannot show (the world has already removed
 * the vessel by the time anyone looks). The app reports them through the hooks in `index.ts`.
 */
export type CareerEvent =
  | { type: 'recovered'; ut: number; vesselId: VesselId; bodyId: BodyId }
  | { type: 'lost'; ut: number; vesselId: VesselId };
