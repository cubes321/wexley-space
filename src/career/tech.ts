import { STARTING_PARTS, TECH_NODES } from './data/techTree';
import { transact } from './economy';
import type { CareerContext, CareerResult, CareerState } from './types';

/**
 * Tech (S14, Wave 4b): Research & Development's tree. Nodes cost science points, need their
 * prerequisites, and each approves a few parts for use. The data is in `data/techTree.ts`.
 *
 * - A career starts with `STARTING_PARTS` approved (everything Intern One uses, and the
 *   thermometer). They are not stored in the save: `career.tech.unlocked` holds only the node
 *   ids bought. A Wave 4a career (before the tree, when every part was usable) is read with
 *   every node approved; `readCareer` tells it by its empty crew roster.
 * - The builder shows a padlock with `lockedReason` on any part for which `isPartUnlocked` is
 *   false, and `checkLaunch` refuses a rocket containing one.
 * - `buyTech` spends science through `transact` (kind 'tech').
 * - Sandbox has no career, so nothing is ever asked of this module there: everything is unlocked.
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
  /** Ids of tech nodes bought (the starting parts are not a node and are not listed). */
  unlocked: string[];
}

/** The tech tree, in display order. */
export const TECH_TREE: TechNode[] = TECH_NODES;

export { STARTING_PARTS };

const byId = new Map(TECH_TREE.map((n) => [n.id, n]));
/** The node that approves each part (parts in no node and not in the starting set: none). */
const nodeOfPart = new Map<string, TechNode>();
for (const n of TECH_TREE) for (const p of n.parts) nodeOfPart.set(p, n);

export const findTech = (id: string): TechNode | undefined => byId.get(id);

/** The node that approves a part, or undefined for a starting part (or one in no node). */
export const techForPart = (defId: string): TechNode | undefined => nodeOfPart.get(defId);

export function newTechState(): TechState {
  return { unlocked: [] };
}

/** Every node approved: a career from before the tech tree (Wave 4a), which flew with every part. */
export function allTechState(): TechState {
  return { unlocked: TECH_TREE.map((n) => n.id) };
}

export function readTechState(raw: unknown): TechState {
  const r = raw as { unlocked?: unknown } | null;
  const ids = Array.isArray(r?.unlocked) ? r.unlocked.filter((x): x is string => typeof x === 'string') : [];
  return { unlocked: [...new Set(ids)] };
}

export const ownsTech = (career: CareerState, id: string): boolean => career.tech.unlocked.includes(id);

/**
 * May this part be used in this career? Starting parts always; others once their node is bought.
 * A part in no node at all (a test forbids it in the catalogue) is not held back.
 */
export function isPartUnlocked(career: CareerState, defId: string): boolean {
  if (STARTING_PARTS.includes(defId)) return true;
  const node = nodeOfPart.get(defId);
  return !node || ownsTech(career, node.id);
}

/** Why a part is locked (for a tooltip), or null if it is not. */
export function lockedReason(career: CareerState, defId: string, ctx: CareerContext): string | null {
  void ctx;
  if (isPartUnlocked(career, defId)) return null;
  const node = nodeOfPart.get(defId)!;
  return `Awaiting approval: Research & Development's "${node.name}" proposal (${node.cost} science).`;
}

/** Are a node's prerequisites all bought? */
export const prerequisitesMet = (career: CareerState, node: TechNode): boolean => node.requires.every((r) => ownsTech(career, r));

/**
 * Nodes the player could buy now as far as prerequisites go (not yet owned, every prerequisite
 * owned), affordable or not. Compare `cost` with `career.science` for affordability.
 */
export function availableTech(career: CareerState): TechNode[] {
  return TECH_TREE.filter((n) => !ownsTech(career, n.id) && prerequisitesMet(career, n));
}

/** A node's state for the Research diagram. */
export type TechStatus = 'owned' | 'available' | 'unaffordable' | 'locked';

export function techStatus(career: CareerState, node: TechNode): TechStatus {
  if (ownsTech(career, node.id)) return 'owned';
  if (!prerequisitesMet(career, node)) return 'locked';
  return career.science >= node.cost ? 'available' : 'unaffordable';
}

/** Buy a tech node with science. Changes `career` on success. */
export function buyTech(career: CareerState, techId: string, ut: number): CareerResult {
  const node = byId.get(techId);
  if (!node) return { ok: false, message: `Research & Development has no proposal "${techId}" on file.` };
  if (ownsTech(career, node.id)) return { ok: false, message: `"${node.name}" has already been approved. Approving it again would need a committee.` };
  const missing = node.requires.filter((r) => !ownsTech(career, r)).map((r) => byId.get(r)?.name ?? r);
  if (missing.length > 0) return { ok: false, message: `"${node.name}" cannot be approved before ${missing.map((m) => `"${m}"`).join(' and ')}.` };
  if (career.science < node.cost) {
    return { ok: false, message: `"${node.name}" needs ${node.cost} science; the programme has ${career.science}. Research does not accept IOUs.` };
  }
  transact(career, { ut, kind: 'tech', funds: 0, science: -node.cost, text: `Research approved: ${node.name}` });
  career.tech.unlocked.push(node.id);
  const parts = node.parts.length;
  return {
    ok: true,
    message: `"${node.name}" approved. ${parts === 1 ? 'One part is' : `${parts} parts are`} now available in the builder.`,
    notices: [{ kind: 'science', text: `Research approved: ${node.name}. ${parts === 1 ? '1 new part' : `${parts} new parts`} cleared for use.`, science: -node.cost }],
  };
}
