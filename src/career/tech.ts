import type { CareerContext, CareerResult, CareerState } from './types';

/**
 * Tech (minimal version by S12; **the Wave 4b "tech and science" session replaces the body of
 * this file**, keeping the exported signatures).
 *
 * Today: every part is unlocked, there is no tree, and nothing can be bought.
 *
 * What the Wave 4b owner fills in:
 * - `TECH_TREE` (data in `src/career/data/`): nodes with a science cost, prerequisites and the
 *   part ids they unlock. Career starts with a small set unlocked (`newTechState`).
 * - `isPartUnlocked` / `lockedReason`: the builder already hides nothing and shows a padlock on
 *   any part for which `isPartUnlocked` is false, with `lockedReason` as its tooltip; launch is
 *   refused for a rocket containing a locked part (`index.ts` `checkLaunch`).
 * - `buyTech`: spend `career.science` (through `transact` in `economy.ts`, kind 'tech').
 * - The Research scene (`src/career/scenes/research/`), registered as scene 'research' and
 *   reachable from the hub's Research door in career mode.
 *
 * The slice this module owns: `career.tech`.
 */

export interface TechNode {
  id: string;
  name: string;
  description: string;
  /** Science points to buy it. */
  cost: number;
  /** Node ids that must be bought first. */
  requires: string[];
  /** Part ids it unlocks. */
  parts: string[];
}

export interface TechState {
  /** Ids of tech nodes bought (or granted at the start). */
  unlocked: string[];
}

/** The tech tree. Empty until Wave 4b: everything is unlocked. */
export const TECH_TREE: TechNode[] = [];

export function newTechState(): TechState {
  return { unlocked: [] };
}

export function readTechState(raw: unknown): TechState {
  const r = raw as { unlocked?: unknown } | null;
  return { unlocked: Array.isArray(r?.unlocked) ? r.unlocked.filter((x): x is string => typeof x === 'string') : [] };
}

/** May this part be used in this career? Minimal version: always. */
export function isPartUnlocked(career: CareerState, defId: string): boolean {
  void career;
  void defId;
  return true;
}

/** Why a part is locked (for a tooltip), or null if it is not. */
export function lockedReason(career: CareerState, defId: string, ctx: CareerContext): string | null {
  void ctx;
  return isPartUnlocked(career, defId) ? null : 'Not yet approved by Research & Development.';
}

/** Tech nodes the player could buy now. Minimal version: none. */
export function availableTech(career: CareerState): TechNode[] {
  void career;
  return [];
}

/** Buy a tech node with science. Changes `career` on success. Minimal version: refused. */
export function buyTech(career: CareerState, techId: string, ut: number): CareerResult {
  void career;
  void ut;
  return { ok: false, message: `Research & Development has no proposal "${techId}" on file. Everything is already approved.` };
}
