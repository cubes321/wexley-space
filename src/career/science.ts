import type { SimEvent, VesselState, WorldState } from '../core/types';
import type { CareerContext, CareerNotice, CareerState } from './types';

/**
 * Science (minimal version by S12; **the Wave 4b "tech and science" session replaces the body of
 * this file**, keeping the exported signatures).
 *
 * Today: no science is gathered. `career.science` stays at 0.
 *
 * What the Wave 4b owner fills in:
 * - `observeScience`: called every frame the world runs (from `index.ts` `observe`) with the
 *   world state and that frame's sim events. Record new body/situation combinations reached by
 *   vessels carrying instruments into `career.scienceData.log`, as data held aboard (in this
 *   slice, keyed by vessel id), or transmitted at a discount.
 * - `recoverScience`: called when a vessel is recovered (before it leaves the world): pay out the
 *   data it carried, through `transact` in `economy.ts` (kind 'science', a `science` amount).
 * - `loseScience`: called when a vessel is lost: its unreturned data is gone.
 * - Instruments are parts; they need `src/data/parts` entries (owned by whoever owns `src/data`
 *   in Wave 4b) and prices in `src/career/data/prices.ts`.
 *
 * The slice this module owns: `career.scienceData`.
 */

export interface ScienceRecord {
  /** e.g. "pip:landed" or "brindle:upper-atmosphere"; Wave 4b defines the scheme. */
  key: string;
  ut: number;
  points: number;
  vesselId?: string;
}

export interface ScienceState {
  /** Results filed, oldest first. */
  log: ScienceRecord[];
}

export function newScienceState(): ScienceState {
  return { log: [] };
}

export function readScienceState(raw: unknown): ScienceState {
  const r = raw as { log?: unknown } | null;
  const log = Array.isArray(r?.log) ? (r.log as ScienceRecord[]) : [];
  return {
    log: log
      .filter((x) => x && typeof x.key === 'string' && Number.isFinite(x.ut) && Number.isFinite(x.points))
      .map((x) => ({ key: x.key, ut: x.ut, points: x.points, ...(typeof x.vesselId === 'string' ? { vesselId: x.vesselId } : {}) })),
  };
}

/** Gather science from the world this frame. Minimal version: nothing. */
export function observeScience(career: CareerState, state: WorldState, events: readonly SimEvent[], ctx: CareerContext): CareerNotice[] {
  void career;
  void state;
  void events;
  void ctx;
  return [];
}

/** Pay out the science a recovered vessel brought home. Minimal version: nothing. */
export function recoverScience(career: CareerState, vessel: VesselState, ut: number, ctx: CareerContext): CareerNotice[] {
  void career;
  void vessel;
  void ut;
  void ctx;
  return [];
}

/** A vessel was lost with whatever data it carried. Minimal version: nothing. */
export function loseScience(career: CareerState, vesselId: string, ut: number): CareerNotice[] {
  void career;
  void vesselId;
  void ut;
  return [];
}
