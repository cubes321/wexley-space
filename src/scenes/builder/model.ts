import type {
  Attachment,
  AttachNode,
  Blueprint,
  BlueprintPart,
  PartCatalogue,
  PartDef,
  Vec2,
} from '../../core/types';
import { attachedPosition } from '../../core/vessel/layout';
import { getPartDef, subtreeIds } from '../../core/vessel/massProps';

/**
 * The rocket builder's state logic, in plain TypeScript (no Pixi, no Preact, no DOM) so that it
 * can be unit-tested. Every function is pure: it takes a Design and returns a new one.
 *
 * Invariants of a Design:
 *  - `parts` is ordered parent-first (every part comes after its parent).
 *  - Every position is derived with `attachedPosition()` from the root at (0,0): positions are
 *    never taken from the pointer.
 *  - Stage numbers in use are contiguous from 0 (no empty stage between two used ones).
 */

export interface Design {
  name: string;
  /** Parent-first. */
  parts: BlueprintPart[];
  /** null while the design is empty. */
  rootId: string | null;
  /** Counter for fresh part ids (`p1`, `p2`, ...). */
  nextSeq: number;
  /** While true, every edit recomputes the staging from scratch (autoStages). */
  autoStaging: boolean;
  /** Stage slots shown in the editor (>= highest used stage + 1; may include empty ones on top). */
  stageCount: number;
}

/**
 * Parts held on the pointer: a freshly picked palette part or a picked-up subtree. `parts[0]` is
 * the assembly's root (parentId null, attach null, at 0,0); positions are relative to it.
 */
export interface Assembly {
  parts: BlueprintPart[];
  /** True for parts straight from the palette (they get default stages when placed). */
  fresh: boolean;
}

export interface SnapTarget {
  parentId: string;
  attach: Attachment;
  /** Where the assembly root's centre lands. */
  pos: Vec2;
  /**
   * Insertion into a joint already in use: the part now on that node (`childId`) is re-attached
   * onto the assembly's root, at the root's node `rootNode`, and everything beyond it moves out.
   */
  insert?: { childId: string; rootNode: string };
}

export interface Snap extends SnapTarget {
  /** The mirror copy placed by symmetry, if any. */
  mirror: SnapTarget | null;
}

export const DEFAULT_DESIGN_NAME = 'Untitled Initiative';
/** Radial offsets snap to this grid (m). */
export const RADIAL_GRID = 0.05;
/** A radial part must overlap its parent's side by at least this much (m) vertically. */
export const RADIAL_MIN_OVERLAP = 0.3;
/** Boxes may overlap by this much (m) before a placement is refused. */
const OVERLAP_TOLERANCE = 0.02;

export function emptyDesign(name = DEFAULT_DESIGN_NAME): Design {
  return { name, parts: [], rootId: null, nextSeq: 1, autoStaging: true, stageCount: 0 };
}

// --- Tree helpers ----------------------------------------------------------------------------------

/** Order parts parent-first, starting at the root. Parts not connected to the root are dropped. */
export function orderParentFirst(parts: readonly BlueprintPart[], rootId: string): BlueprintPart[] {
  const children = new Map<string, BlueprintPart[]>();
  for (const p of parts) {
    if (p.parentId === null) continue;
    const list = children.get(p.parentId);
    if (list) list.push(p);
    else children.set(p.parentId, [p]);
  }
  const root = parts.find((p) => p.id === rootId);
  if (!root) return [];
  const out: BlueprintPart[] = [];
  const queue = [root];
  while (queue.length) {
    const p = queue.shift()!;
    out.push(p);
    for (const c of children.get(p.id) ?? []) queue.push(c);
  }
  return out;
}

/** Recompute every position from the attachment rule. `parts` must be parent-first; parts[0] is at (0,0). */
export function relayout(parts: readonly BlueprintPart[], catalogue: PartCatalogue): BlueprintPart[] {
  const out: BlueprintPart[] = [];
  const byId = new Map<string, BlueprintPart>();
  for (const p of parts) {
    let pos: Vec2 = { x: 0, y: 0 };
    if (p.parentId !== null && p.attach) {
      const parent = byId.get(p.parentId);
      if (!parent) throw new Error(`Part ${p.id} comes before its parent ${p.parentId}`);
      pos = attachedPosition(
        getPartDef(catalogue, parent.defId),
        parent.pos,
        getPartDef(catalogue, p.defId),
        p.attach,
      );
    }
    const q = { ...p, pos, attach: p.attach ? { ...p.attach } : null };
    out.push(q);
    byId.set(q.id, q);
  }
  return out;
}

/** Stack node ids of `partId` already in use (by its own attachment or by a child's). */
export function usedNodes(parts: readonly BlueprintPart[], partId: string): Set<string> {
  const used = new Set<string>();
  for (const p of parts) {
    if (p.id === partId && p.attach?.kind === 'stack') used.add(p.attach.childNode);
    if (p.parentId === partId && p.attach?.kind === 'stack') used.add(p.attach.parentNode);
  }
  return used;
}

/** Stack diameter class of a node (absent = 'S'). */
export function nodeSize(n: AttachNode): 'S' | 'M' {
  return n.size ?? 'S';
}

/** Do the two nodes face each other? Upward-facing nodes meet downward ones. */
function nodesFace(parent: AttachNode, child: AttachNode): boolean {
  return (parent.pos.y > 0 && child.pos.y < 0) || (parent.pos.y < 0 && child.pos.y > 0);
}

/** Can a child's node `child` join a parent's node `parent`? Facing, and the same size (S9). */
function nodesMate(parent: AttachNode, child: AttachNode): boolean {
  return nodesFace(parent, child) && nodeSize(parent) === nodeSize(child);
}

/**
 * The mirror partner of a part under symmetry, derived from the tree (so loaded designs work):
 *  - radial on a part with no partner: the part of the same kind on the other side, same offset;
 *  - radial or stack on a part that has a partner: the matching part on that partner.
 */
export function mirrorOf(parts: readonly BlueprintPart[], id: string): string | null {
  const p = parts.find((q) => q.id === id);
  if (!p || p.parentId === null || !p.attach) return null;
  const parentMirror = mirrorOf(parts, p.parentId);
  const a = p.attach;
  if (a.kind === 'radial') {
    const parentId = parentMirror ?? p.parentId;
    const q = parts.find(
      (q) =>
        q.id !== p.id &&
        q.parentId === parentId &&
        q.defId === p.defId &&
        q.attach?.kind === 'radial' &&
        q.attach.side !== a.side &&
        Math.abs(q.attach.offsetY - a.offsetY) < 1e-9,
    );
    return q?.id ?? null;
  }
  if (!parentMirror) return null;
  const q = parts.find(
    (q) =>
      q.parentId === parentMirror &&
      q.defId === p.defId &&
      q.attach?.kind === 'stack' &&
      q.attach.parentNode === a.parentNode &&
      q.attach.childNode === a.childNode,
  );
  return q?.id ?? null;
}

// --- Geometry ---------------------------------------------------------------------------------------

interface Box {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

function boxOf(def: PartDef, pos: Vec2): Box {
  return {
    minX: pos.x - def.size.w / 2,
    maxX: pos.x + def.size.w / 2,
    minY: pos.y - def.size.h / 2,
    maxY: pos.y + def.size.h / 2,
  };
}

function overlaps(a: Box, b: Box): boolean {
  return (
    Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX) > OVERLAP_TOLERANCE &&
    Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY) > OVERLAP_TOLERANCE
  );
}

/** The part under a point (topmost, i.e. last drawn), or null. */
export function partAt(design: Design, catalogue: PartCatalogue, point: Vec2): string | null {
  for (let i = design.parts.length - 1; i >= 0; i--) {
    const p = design.parts[i];
    const b = boxOf(getPartDef(catalogue, p.defId), p.pos);
    if (point.x >= b.minX && point.x <= b.maxX && point.y >= b.minY && point.y <= b.maxY) return p.id;
  }
  return null;
}

// --- Assemblies -----------------------------------------------------------------------------------

/** A single new part from the palette. */
export function newAssembly(defId: string, catalogue: PartCatalogue): Assembly {
  getPartDef(catalogue, defId);
  return {
    fresh: true,
    parts: [{ id: 'held', defId, parentId: null, attach: null, pos: { x: 0, y: 0 }, flip: false, stage: -1 }],
  };
}

/** The same assembly mirrored left-right: flips toggled, radial sides swapped. */
export function mirrorAssembly(asm: Assembly): Assembly {
  return {
    fresh: asm.fresh,
    parts: asm.parts.map((p) => ({
      ...p,
      pos: { x: -p.pos.x, y: p.pos.y },
      flip: !p.flip,
      attach:
        p.attach?.kind === 'radial'
          ? { ...p.attach, side: p.attach.side === 'left' ? 'right' : 'left' }
          : p.attach
            ? { ...p.attach }
            : null,
    })),
  };
}

/** Root of the assembly facing the right way for a radial side (radial parts are drawn for the left). */
export function orientFor(asm: Assembly, attach: Attachment): Assembly {
  if (attach.kind !== 'radial') return asm;
  const wantFlip = attach.side === 'right';
  return asm.parts[0].flip === wantFlip ? asm : mirrorAssembly(asm);
}

function assemblyBoxes(asm: Assembly, catalogue: PartCatalogue, at: Vec2): Box[] {
  return asm.parts.map((p) =>
    boxOf(getPartDef(catalogue, p.defId), { x: at.x + p.pos.x, y: at.y + p.pos.y }),
  );
}

// --- Snapping ---------------------------------------------------------------------------------------

/** Every stack placement on offer for this assembly: one per free parent node x free root node pair. */
export function stackTargets(design: Design, catalogue: PartCatalogue, asm: Assembly): SnapTarget[] {
  const rootDef = getPartDef(catalogue, asm.parts[0].defId);
  const rootUsed = usedNodes(asm.parts, asm.parts[0].id);
  const freeRootNodes = rootDef.attachNodes.filter((n) => !rootUsed.has(n.id));
  const out: SnapTarget[] = [];
  for (const parent of design.parts) {
    const pdef = getPartDef(catalogue, parent.defId);
    const used = usedNodes(design.parts, parent.id);
    for (const pn of pdef.attachNodes) {
      if (used.has(pn.id)) continue;
      for (const cn of freeRootNodes) {
        if (!nodesMate(pn, cn)) continue;
        const attach: Attachment = { kind: 'stack', parentNode: pn.id, childNode: cn.id };
        out.push({ parentId: parent.id, attach, pos: attachedPosition(pdef, parent.pos, rootDef, attach) });
      }
    }
  }
  return out;
}

/**
 * Every insertion on offer: between a stacked part and its parent, when the assembly's root has
 * one free node that mates with the parent's and another that the displaced part can join.
 */
export function insertTargets(design: Design, catalogue: PartCatalogue, asm: Assembly): SnapTarget[] {
  const rootDef = getPartDef(catalogue, asm.parts[0].defId);
  const rootUsed = usedNodes(asm.parts, asm.parts[0].id);
  const freeRootNodes = rootDef.attachNodes.filter((n) => !rootUsed.has(n.id));
  if (freeRootNodes.length < 2) return [];
  const out: SnapTarget[] = [];
  for (const child of design.parts) {
    const ca = child.attach;
    if (child.parentId === null || ca?.kind !== 'stack') continue;
    const parent = design.parts.find((p) => p.id === child.parentId);
    if (!parent) continue;
    const pdef = getPartDef(catalogue, parent.defId);
    const pn = pdef.attachNodes.find((n) => n.id === ca.parentNode);
    const cn = getPartDef(catalogue, child.defId).attachNodes.find((n) => n.id === ca.childNode);
    if (!pn || !cn) continue;
    for (const up of freeRootNodes) {
      if (!nodesMate(pn, up)) continue;
      for (const down of freeRootNodes) {
        if (down.id === up.id || !nodesMate(down, cn)) continue;
        const attach: Attachment = { kind: 'stack', parentNode: pn.id, childNode: up.id };
        out.push({
          parentId: parent.id,
          attach,
          pos: attachedPosition(pdef, parent.pos, rootDef, attach),
          insert: { childId: child.id, rootNode: down.id },
        });
      }
    }
  }
  return out;
}

/** A stack placement refused only because the two nodes are different sizes. */
export interface SizeMismatch {
  parentId: string;
  /** Where the assembly root's centre would have gone. */
  pos: Vec2;
  /** Size of the free node on the rocket. */
  nodeSize: 'S' | 'M';
  /** Size of the held part's node. */
  partSize: 'S' | 'M';
}

/**
 * The nearest stack placement within `maxDist` of `point` that is refused only for size (S9),
 * for the ghost's "wrong size" hint. Null if there is none, or if a valid placement is closer.
 */
export function sizeMismatchNear(
  design: Design,
  catalogue: PartCatalogue,
  asm: Assembly,
  point: Vec2,
  maxDist: number,
  symmetry = false,
): SizeMismatch | null {
  if (design.parts.length === 0) return null;
  const rootDef = getPartDef(catalogue, asm.parts[0].defId);
  const rootUsed = usedNodes(asm.parts, asm.parts[0].id);
  const freeRootNodes = rootDef.attachNodes.filter((n) => !rootUsed.has(n.id));
  let best: SizeMismatch | null = null;
  let bestD = maxDist;
  for (const parent of design.parts) {
    const pdef = getPartDef(catalogue, parent.defId);
    const used = usedNodes(design.parts, parent.id);
    for (const pn of pdef.attachNodes) {
      if (used.has(pn.id)) continue;
      for (const cn of freeRootNodes) {
        if (!nodesFace(pn, cn) || nodeSize(pn) === nodeSize(cn)) continue;
        const attach: Attachment = { kind: 'stack', parentNode: pn.id, childNode: cn.id };
        const pos = attachedPosition(pdef, parent.pos, rootDef, attach);
        const d = Math.hypot(pos.x - point.x, pos.y - point.y);
        if (d > bestD) continue;
        bestD = d;
        best = { parentId: parent.id, pos, nodeSize: nodeSize(pn), partSize: nodeSize(cn) };
      }
    }
  }
  if (!best) return null;
  const valid = findSnap(design, catalogue, asm, point, maxDist, symmetry);
  if (valid && Math.hypot(valid.pos.x - point.x, valid.pos.y - point.y) <= bestD) return null;
  return best;
}

/** Free stack nodes on the rocket that the held part could only reach with an adapter. */
export function mismatchedNodes(design: Design, catalogue: PartCatalogue, asm: Assembly): Vec2[] {
  const rootDef = getPartDef(catalogue, asm.parts[0].defId);
  const rootUsed = usedNodes(asm.parts, asm.parts[0].id);
  const freeRootNodes = rootDef.attachNodes.filter((n) => !rootUsed.has(n.id));
  const out: Vec2[] = [];
  for (const parent of design.parts) {
    const pdef = getPartDef(catalogue, parent.defId);
    const used = usedNodes(design.parts, parent.id);
    for (const pn of pdef.attachNodes) {
      if (used.has(pn.id)) continue;
      const faces = freeRootNodes.filter((cn) => nodesFace(pn, cn));
      if (faces.length > 0 && faces.every((cn) => nodeSize(cn) !== nodeSize(pn))) {
        out.push({ x: parent.pos.x + pn.pos.x, y: parent.pos.y + pn.pos.y });
      }
    }
  }
  return out;
}

/** Stack joins in a design whose two nodes differ in size (allowed only in old saved designs). */
export function mismatchedJoins(parts: readonly BlueprintPart[], catalogue: PartCatalogue): string[] {
  const byId = new Map(parts.map((p) => [p.id, p]));
  const out: string[] = [];
  for (const p of parts) {
    if (p.attach?.kind !== 'stack' || p.parentId === null) continue;
    const parent = byId.get(p.parentId);
    if (!parent) continue;
    const a = p.attach;
    const pn = getPartDef(catalogue, parent.defId).attachNodes.find((n) => n.id === a.parentNode);
    const cn = getPartDef(catalogue, p.defId).attachNodes.find((n) => n.id === a.childNode);
    if (pn && cn && nodeSize(pn) !== nodeSize(cn)) out.push(p.id);
  }
  return out;
}

/** Radial placement on `parent` nearest to `point`, or null if this part cannot go there. */
export function radialTarget(
  design: Design,
  catalogue: PartCatalogue,
  asm: Assembly,
  parentId: string,
  point: Vec2,
): SnapTarget | null {
  const rootDef = getPartDef(catalogue, asm.parts[0].defId);
  const parent = design.parts.find((p) => p.id === parentId);
  if (!parent || !rootDef.radialAttachable) return null;
  const pdef = getPartDef(catalogue, parent.defId);
  if (!pdef.acceptsRadial) return null;
  // On a part that is itself stuck to a side, only its outward side is free.
  const side: 'left' | 'right' =
    parent.attach?.kind === 'radial' ? parent.attach.side : point.x < parent.pos.x ? 'left' : 'right';
  // The child may hang past the parent's ends as long as RADIAL_MIN_OVERLAP of it stays alongside.
  const half = Math.max(pdef.size.h / 2, (pdef.size.h + rootDef.size.h) / 2 - RADIAL_MIN_OVERLAP);
  const raw = Math.max(-half, Math.min(half, point.y - parent.pos.y));
  const offsetY = Math.round(raw / RADIAL_GRID) * RADIAL_GRID + 0; // +0 turns -0 into 0
  const attach: Attachment = { kind: 'radial', side, offsetY: Number(offsetY.toFixed(6)) };
  return { parentId, attach, pos: attachedPosition(pdef, parent.pos, rootDef, attach) };
}

/** Where symmetry puts the copy of a placement, or null if it has no mirror. */
export function mirrorTarget(design: Design, catalogue: PartCatalogue, asm: Assembly, t: SnapTarget): SnapTarget | null {
  const partner = mirrorOf(design.parts, t.parentId);
  const rootDef = getPartDef(catalogue, asm.parts[0].defId);
  if (t.insert) {
    // The same joint on the mirror partner's stack, if it has one.
    const childPartner = mirrorOf(design.parts, t.insert.childId);
    if (!partner || !childPartner) return null;
    const parent = design.parts.find((p) => p.id === partner)!;
    const attach = { ...t.attach };
    const pos = attachedPosition(getPartDef(catalogue, parent.defId), parent.pos, rootDef, attach);
    return { parentId: partner, attach, pos, insert: { ...t.insert, childId: childPartner } };
  }
  if (t.attach.kind === 'stack') {
    if (!partner) return null;
    const parent = design.parts.find((p) => p.id === partner)!;
    if (usedNodes(design.parts, partner).has(t.attach.parentNode)) return null;
    const attach = { ...t.attach };
    return { parentId: partner, attach, pos: attachedPosition(getPartDef(catalogue, parent.defId), parent.pos, rootDef, attach) };
  }
  const self = design.parts.find((p) => p.id === t.parentId)!;
  // A lone part on a side has no mirror of its own; its inward side is taken by its parent.
  if (!partner && self.attach?.kind === 'radial') return null;
  const parentId = partner ?? t.parentId;
  const parent = design.parts.find((p) => p.id === parentId)!;
  const attach: Attachment = { ...t.attach, side: t.attach.side === 'left' ? 'right' : 'left' };
  return { parentId, attach, pos: attachedPosition(getPartDef(catalogue, parent.defId), parent.pos, rootDef, attach) };
}

/** Would placing the assembly here collide with the rocket (or with its own mirror copy)? */
function fits(design: Design, catalogue: PartCatalogue, asm: Assembly, snap: Snap): boolean {
  if (snap.insert) return insertionFits(design, catalogue, asm, snap);
  const existing = design.parts.map((p) => boxOf(getPartDef(catalogue, p.defId), p.pos));
  const placed = assemblyBoxes(orientFor(asm, snap.attach), catalogue, snap.pos);
  if (snap.mirror) {
    placed.push(...assemblyBoxes(orientFor(mirrorAssembly(asm), snap.mirror.attach), catalogue, snap.mirror.pos));
  }
  for (let i = 0; i < placed.length; i++) {
    if (existing.some((b) => overlaps(b, placed[i]))) return false;
    for (let j = i + 1; j < placed.length; j++) {
      // Only check across the two copies; an assembly's own parts were valid where they were.
      if (snap.mirror && i < asm.parts.length && j >= asm.parts.length && overlaps(placed[i], placed[j])) {
        return false;
      }
    }
  }
  return true;
}

/**
 * An insertion moves the parts below it, so check the rocket as it would be afterwards: nothing
 * that moved (or was added) may overlap anything that stayed put.
 */
function insertionFits(design: Design, catalogue: PartCatalogue, asm: Assembly, snap: Snap): boolean {
  const before = new Set(design.parts.map((p) => p.id));
  const after = attachAssembly(design, catalogue, asm, snap).parts;
  const moved = new Set<string>();
  for (const p of after) {
    if (before.has(p.id)) continue;
    for (const id of subtreeIds(after, p.id)) moved.add(id);
  }
  const box = (p: BlueprintPart) => boxOf(getPartDef(catalogue, p.defId), p.pos);
  const still = after.filter((p) => !moved.has(p.id)).map(box);
  return after.filter((p) => moved.has(p.id)).every((p) => !still.some((b) => overlaps(b, box(p))));
}

function withMirror(design: Design, catalogue: PartCatalogue, asm: Assembly, t: SnapTarget, symmetry: boolean): Snap | null {
  if (!symmetry) return { ...t, mirror: null };
  const m = mirrorTarget(design, catalogue, asm, t);
  // An insertion into one of a mirrored pair of stacks goes into both, or neither.
  if (t.insert && !m && mirrorOf(design.parts, t.insert.childId)) return null;
  return { ...t, mirror: m };
}

/**
 * The best placement for the assembly with its root centre near `point`, within `maxDist` metres,
 * or null. Stack nodes and radial sides compete on distance; placements that would overlap the
 * rocket are never offered.
 */
export function findSnap(
  design: Design,
  catalogue: PartCatalogue,
  asm: Assembly,
  point: Vec2,
  maxDist: number,
  symmetry: boolean,
): Snap | null {
  if (design.parts.length === 0) return null;
  const candidates: SnapTarget[] = [...stackTargets(design, catalogue, asm), ...insertTargets(design, catalogue, asm)];
  const rootDef = getPartDef(catalogue, asm.parts[0].defId);
  if (rootDef.radialAttachable) {
    for (const parent of design.parts) {
      const pdef = getPartDef(catalogue, parent.defId);
      if (!pdef.acceptsRadial) continue;
      const t = radialTarget(design, catalogue, asm, parent.id, point);
      if (t) candidates.push(t);
    }
  }
  let best: Snap | null = null;
  let bestD = maxDist;
  for (const t of candidates) {
    const d = Math.hypot(t.pos.x - point.x, t.pos.y - point.y);
    if (d > bestD) continue;
    const snap = withMirror(design, catalogue, asm, t, symmetry);
    if (!snap || !fits(design, catalogue, asm, snap)) continue;
    best = snap;
    bestD = d;
  }
  return best;
}

// --- Editing -------------------------------------------------------------------------------------------

function freshId(design: Design, taken: Set<string>): [string, number] {
  let seq = design.nextSeq;
  while (taken.has(`p${seq}`)) seq++;
  return [`p${seq}`, seq + 1];
}

/** Copy an assembly into the design with fresh ids, its root attached as given. */
function graft(
  design: Design,
  asm: Assembly,
  parentId: string | null,
  attach: Attachment | null,
): { design: Design; newIds: string[] } {
  const taken = new Set(design.parts.map((p) => p.id));
  const idMap = new Map<string, string>();
  let next = design.nextSeq;
  for (const p of asm.parts) {
    const [id, after] = freshId({ ...design, nextSeq: next }, taken);
    taken.add(id);
    idMap.set(p.id, id);
    next = after;
  }
  const added = asm.parts.map((p, i) => ({
    ...p,
    id: idMap.get(p.id)!,
    parentId: i === 0 ? parentId : idMap.get(p.parentId!)!,
    attach: i === 0 ? attach : p.attach,
  }));
  return {
    design: { ...design, parts: [...design.parts, ...added], nextSeq: next },
    newIds: added.map((p) => p.id),
  };
}

/**
 * Finish an edit: reorder, re-layout, and restage. `freshIds` are parts that need a default stage.
 * With `compact` false, manual stage numbers are left exactly as they are (used while a picked-up
 * assembly is held, so its parts' numbers still mean the same stages when it is put back).
 */
function settle(design: Design, catalogue: PartCatalogue, freshIds: readonly string[] = [], compact = true): Design {
  if (design.rootId === null) return { ...design, parts: [], stageCount: 0 };
  const parts = relayout(orderParentFirst(design.parts, design.rootId), catalogue);
  const auto = autoStages(parts, catalogue);
  const fresh = new Set(freshIds);
  const staged = parts.map((p) => ({
    ...p,
    stage: design.autoStaging || fresh.has(p.id) ? (auto.get(p.id) ?? -1) : p.stage,
  }));
  if (!compact && !design.autoStaging) {
    const top = staged.reduce((m, p) => Math.max(m, p.stage), -1);
    return { ...design, parts: staged, stageCount: Math.max(design.stageCount, top + 1) };
  }
  return compactStages({ ...design, parts: staged, stageCount: design.autoStaging ? 0 : design.stageCount });
}

/** Can this assembly start an empty design? (Its root must be a command part.) */
export function canStartWith(design: Design, catalogue: PartCatalogue, asm: Assembly): boolean {
  return design.parts.length === 0 && getPartDef(catalogue, asm.parts[0].defId).category === 'command';
}

/** Place the first part (the root, at 0,0). Returns the design unchanged if not allowed. */
export function placeRoot(design: Design, catalogue: PartCatalogue, asm: Assembly): Design {
  if (!canStartWith(design, catalogue, asm)) return design;
  const upright = asm.parts[0].flip ? mirrorAssembly(asm) : asm;
  const { design: d, newIds } = graft(design, upright, null, null);
  return settle({ ...d, rootId: newIds[0] }, catalogue, asm.fresh ? newIds : []);
}

/** Attach the assembly (and its mirror copy, if the snap has one), inserting it if the snap says so. */
export function attachAssembly(design: Design, catalogue: PartCatalogue, asm: Assembly, snap: Snap): Design {
  const first = graft(design, orientFor(asm, snap.attach), snap.parentId, snap.attach);
  let d = reattach(first.design, first.newIds[0], snap.insert);
  const added = [...first.newIds];
  if (snap.mirror) {
    const copy = orientFor(mirrorAssembly(asm), snap.mirror.attach);
    const second = graft(d, copy, snap.mirror.parentId, snap.mirror.attach);
    d = reattach(second.design, second.newIds[0], snap.mirror.insert);
    added.push(...second.newIds);
  }
  return settle(d, catalogue, asm.fresh ? added : []);
}

/** For an insertion: hang the displaced part (and so everything under it) below the new root. */
function reattach(design: Design, newRootId: string, insert: SnapTarget['insert']): Design {
  if (!insert) return design;
  return {
    ...design,
    parts: design.parts.map((p) =>
      p.id === insert.childId && p.attach?.kind === 'stack'
        ? { ...p, parentId: newRootId, attach: { kind: 'stack', parentNode: insert.rootNode, childNode: p.attach.childNode } }
        : p,
    ),
  };
}

/**
 * Pick up a part and everything attached below it (and, with symmetry, its mirror partner's
 * subtree, which is discarded: placing the held assembly with symmetry on re-creates it).
 */
export function pickUp(
  design: Design,
  catalogue: PartCatalogue,
  partId: string,
  symmetry: boolean,
): { design: Design; held: Assembly } | null {
  const part = design.parts.find((p) => p.id === partId);
  if (!part) return null;
  const ids = subtreeIds(design.parts, partId);
  const partner = symmetry ? mirrorOf(design.parts, partId) : null;
  const dropIds = new Set(ids);
  if (partner) for (const id of subtreeIds(design.parts, partner)) dropIds.add(id);

  const heldParts = orderParentFirst(
    design.parts.filter((p) => ids.has(p.id)).map((p) => (p.id === partId ? { ...p, parentId: null, attach: null } : p)),
    partId,
  );
  const held: Assembly = { fresh: false, parts: relayout(heldParts, catalogue) };

  const rest = design.parts.filter((p) => !dropIds.has(p.id));
  const rootGone = design.rootId !== null && dropIds.has(design.rootId);
  // Manual stage numbers are not compacted here: the held parts still carry theirs. The design is
  // compacted when the assembly is attached again (or binned: see compactStages).
  const next = settle({ ...design, parts: rest, rootId: rootGone ? null : design.rootId }, catalogue, [], false);
  return { design: next, held };
}

/** Delete a part and its subtree (and its mirror partner's, with symmetry). */
export function deletePart(design: Design, catalogue: PartCatalogue, partId: string, symmetry: boolean): Design {
  return pickUp(design, catalogue, partId, symmetry)?.design ?? design;
}

export function renameDesign(design: Design, name: string): Design {
  return { ...design, name };
}

// --- Staging -----------------------------------------------------------------------------------------

/** Parts that do something when their stage fires. */
export function isStageable(def: PartDef): boolean {
  return !!(def.engine || def.decoupler || def.parachute || def.landingLeg);
}

/**
 * Default staging, recomputed from the whole tree (so the result does not depend on build order).
 *
 * The rocket splits into groups at decouplers (a decoupler belongs to the group it drops).
 * Working up from the bottom of the tree:
 *  - a group's decoupler fires the stage after the last thing that happens inside the group;
 *  - a group's engines ignite when the stack below them has been dropped (the same stage as the
 *    stack decoupler below), or, if only radial groups hang off it, together with the first of
 *    those (so a core lights with its boosters); a group with nothing below ignites at stage 0;
 *  - parachutes come last, the ones that survive the highest speed first (a drogue opens a stage
 *    before the main chutes);
 *  - landing legs deploy with the last parachutes (or, with no parachutes, after everything else).
 * Intern One gets: 0 = lower engine; 1 = decoupler + upper engine; 2 = parachute.
 */
export function autoStages(parts: readonly BlueprintPart[], catalogue: PartCatalogue): Map<string, number> {
  const stages = new Map<string, number>();
  const root = parts.find((p) => p.parentId === null);
  if (!root) return stages;
  const def = (p: BlueprintPart) => getPartDef(catalogue, p.defId);
  const children = new Map<string, BlueprintPart[]>();
  for (const p of parts) {
    if (p.parentId === null) continue;
    const list = children.get(p.parentId);
    if (list) list.push(p);
    else children.set(p.parentId, [p]);
  }

  // Members of the group headed by `head` (stopping at decouplers) and the child groups' heads.
  const groupOf = (head: BlueprintPart) => {
    const members: BlueprintPart[] = [head];
    const kids: BlueprintPart[] = [];
    const queue = [...(children.get(head.id) ?? [])];
    while (queue.length) {
      const p = queue.shift()!;
      if (def(p).decoupler) {
        kids.push(p);
        continue;
      }
      members.push(p);
      queue.push(...(children.get(p.id) ?? []));
    }
    return { members, kids };
  };

  // Returns the last stage used inside the group (-1 if none) and the first engine ignition (or null).
  const solve = (head: BlueprintPart): { end: number; first: number | null } => {
    const { members, kids } = groupOf(head);
    let end = -1;
    let first: number | null = null;
    const stackDrops: number[] = [];
    const radialFirsts: number[] = [];
    for (const kid of kids) {
      const r = solve(kid);
      const drop = r.end + 1;
      stages.set(kid.id, drop);
      end = Math.max(end, drop);
      if (r.first !== null) first = first === null ? r.first : Math.min(first, r.first);
      if (kid.attach?.kind === 'radial') {
        if (r.first !== null) radialFirsts.push(r.first);
      } else {
        stackDrops.push(drop);
      }
    }
    const engines = members.filter((p) => def(p).engine);
    if (engines.length) {
      const ignite = stackDrops.length
        ? Math.max(...stackDrops)
        : radialFirsts.length
          ? Math.min(...radialFirsts)
          : 0;
      for (const e of engines) stages.set(e.id, ignite);
      end = Math.max(end, ignite);
      first = first === null ? ignite : Math.min(first, ignite);
    }
    return { end, first };
  };

  const { end } = solve(root);
  // Parachutes by safe speed, fastest first: one stage per distinct speed.
  const speeds = [...new Set(parts.flatMap((p) => (def(p).parachute ? [def(p).parachute!.maxSafeSpeed] : [])))].sort(
    (a, b) => b - a,
  );
  for (const p of parts) {
    const chute = def(p).parachute;
    if (chute) stages.set(p.id, end + 1 + speeds.indexOf(chute.maxSafeSpeed));
    else if (def(p).landingLeg) stages.set(p.id, end + Math.max(speeds.length, 1));
    else if (!stages.has(p.id)) stages.set(p.id, -1);
  }
  return stages;
}

/** Renumber used stages to 0..n-1 (keeping their order); stageCount covers them all. */
export function compactStages(design: Design): Design {
  const used = [...new Set(design.parts.map((p) => p.stage).filter((s) => s >= 0))].sort((a, b) => a - b);
  const map = new Map(used.map((s, i) => [s, i]));
  const parts = design.parts.map((p) => (p.stage >= 0 ? { ...p, stage: map.get(p.stage)! } : p));
  const stageCount = parts.length === 0 ? 0 : Math.max(used.length, Math.min(design.stageCount, used.length + 3));
  return { ...design, parts, stageCount };
}

/**
 * Move parts to a stage. `stage` may be -1 (insert a new first stage) or stageCount (a new last
 * one). Afterwards stage numbers are compacted, so stages emptied by the move disappear.
 */
export function moveToStage(design: Design, ids: readonly string[], stage: number): Design {
  const move = new Set(ids);
  let parts = design.parts;
  let target = stage;
  if (target < 0) {
    parts = parts.map((p) => (p.stage >= 0 ? { ...p, stage: p.stage + 1 } : p));
    target = 0;
  }
  parts = parts.map((p) => (move.has(p.id) ? { ...p, stage: target } : p));
  // Stages left empty by the move disappear (including spare ones made by addStage).
  return compactStages({ ...design, parts, autoStaging: false, stageCount: 0 });
}

/** Add an empty stage at the end (it fires last). */
export function addStage(design: Design): Design {
  return { ...design, stageCount: design.stageCount + 1, autoStaging: false };
}

/** Remove stage k: its parts join the stage before it (or stage 0), later stages move down. */
export function removeStage(design: Design, k: number): Design {
  const parts = design.parts.map((p) => {
    if (p.stage > k) return { ...p, stage: p.stage - 1 };
    if (p.stage === k) return { ...p, stage: Math.max(k - 1, 0) };
    return p;
  });
  return compactStages({ ...design, parts, autoStaging: false, stageCount: Math.max(design.stageCount - 1, 0) });
}

/** Throw away manual staging and recompute the defaults. */
export function resetStaging(design: Design, catalogue: PartCatalogue): Design {
  return settle({ ...design, autoStaging: true, stageCount: 0 }, catalogue);
}

export interface StageEntry {
  defId: string;
  /** Part ids (several for a symmetric set of the same part). */
  ids: string[];
}

/** The staging editor's rows: for each stage slot, its stageable parts grouped by part type. */
export function stageEntries(design: Design, catalogue: PartCatalogue): StageEntry[][] {
  const rows: StageEntry[][] = Array.from({ length: design.stageCount }, () => []);
  for (const p of design.parts) {
    if (p.stage < 0 || !isStageable(getPartDef(catalogue, p.defId))) continue;
    while (rows.length <= p.stage) rows.push([]);
    const row = rows[p.stage];
    const entry = row.find((e) => e.defId === p.defId);
    if (entry) entry.ids.push(p.id);
    else row.push({ defId: p.defId, ids: [p.id] });
  }
  return rows;
}

// --- Blueprints ------------------------------------------------------------------------------------

/** Export the design as a Blueprint (deep copy, stages compacted). Null while empty. */
export function toBlueprint(design: Design): Blueprint | null {
  if (design.rootId === null || design.parts.length === 0) return null;
  const compact = compactStages(design);
  return {
    version: 1,
    name: design.name.trim() || DEFAULT_DESIGN_NAME,
    rootId: design.rootId,
    parts: compact.parts.map((p) => ({
      ...p,
      pos: { ...p.pos },
      attach: p.attach ? { ...p.attach } : null,
    })),
  };
}

/** Why a blueprint cannot be loaded (unknown part, broken tree, ...), or null if it is fine. */
export function blueprintProblem(bp: unknown, catalogue: PartCatalogue): string | null {
  if (!bp || typeof bp !== 'object') return 'Not a blueprint.';
  const b = bp as Partial<Blueprint>;
  if (b.version !== 1) return `Unsupported blueprint version ${String(b.version)}.`;
  if (typeof b.name !== 'string' || typeof b.rootId !== 'string' || !Array.isArray(b.parts)) {
    return 'Blueprint is missing its name, root or parts.';
  }
  const ids = new Set<string>();
  for (const p of b.parts) {
    if (!p || typeof p.id !== 'string' || typeof p.defId !== 'string') return 'A part is malformed.';
    if (ids.has(p.id)) return `Duplicate part id ${p.id}.`;
    ids.add(p.id);
    if (!catalogue[p.defId]) return `Unknown part "${p.defId}".`;
    if (typeof p.stage !== 'number' || typeof p.flip !== 'boolean') return `Part ${p.id} is malformed.`;
  }
  const root = b.parts.find((p) => p.id === b.rootId);
  if (!root || root.parentId !== null) return 'Root part is missing.';
  for (const p of b.parts) {
    if (p.id === b.rootId) continue;
    if (!p.attach || !ids.has(p.parentId ?? '')) return `Part ${p.id} is not attached to anything.`;
    const pdef = catalogue[b.parts.find((q) => q.id === p.parentId)!.defId];
    const cdef = catalogue[p.defId];
    if (p.attach.kind === 'stack') {
      const a = p.attach;
      if (!pdef.attachNodes.some((n) => n.id === a.parentNode) || !cdef.attachNodes.some((n) => n.id === a.childNode)) {
        return `Part ${p.id} uses an attach node that does not exist.`;
      }
    }
  }
  if (orderParentFirst(b.parts, b.rootId).length !== b.parts.length) return 'Some parts are not connected to the root.';
  return null;
}

/** Load a blueprint into an editable design. Throws if blueprintProblem() reports one. */
export function designFromBlueprint(bp: Blueprint, catalogue: PartCatalogue): Design {
  const problem = blueprintProblem(bp, catalogue);
  if (problem) throw new Error(problem);
  const parts = relayout(orderParentFirst(bp.parts, bp.rootId), catalogue);
  let seq = 1;
  for (const p of parts) {
    const m = /^p(\d+)$/.exec(p.id);
    if (m) seq = Math.max(seq, Number(m[1]) + 1);
  }
  const auto = autoStages(parts, catalogue);
  // Designs saved before legs could be staged (Wave 3) have them at -1: give them their default.
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (p.stage < 0 && getPartDef(catalogue, p.defId).landingLeg) parts[i] = { ...p, stage: auto.get(p.id) ?? -1 };
  }
  const autoStaging = parts.every((p) => (auto.get(p.id) ?? -1) === p.stage);
  const d: Design = { name: bp.name, parts, rootId: bp.rootId, nextSeq: seq, autoStaging, stageCount: 0 };
  return compactStages(d);
}
