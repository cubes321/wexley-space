import type { BodyId, ManeuverNode, StarSystem, Vec2 } from '../../core/types';
import {
  type ClosestApproach,
  closestApproach,
  convertFrame,
  elementsToState,
  orbitFrame,
  orbitPeriod,
  type PlannedTrajectory,
  truncatePatches,
} from '../../core/orbit';
import { bodyOffset, type MapView, toScreen } from './mapCamera';
import { layoutTrajectory, type MapMarker, type PatchLayout, patchPointAt, type TrajectoryLayout } from './trajectory';

/**
 * Manoeuvre nodes on the map (S7). Pure: lays out a planned trajectory for drawing, places each
 * node and its handles on screen, and turns the pointer into node changes. No Pixi, no DOM.
 *
 * What is drawn
 * - The current trajectory up to the first node, solid (exactly the old map when there are no
 *   nodes).
 * - After each node, the predicted trajectory up to the next node (the last one in full), dashed.
 *   Its first patch is drawn around the same centre as the patch the node sits on, so a node
 *   placed inside a moon's sphere of influence continues around that moon's ghost.
 */

/** Node icon and the planned trajectory's palette (per patch after a node). */
export const NODE_COLOUR = 0x7f9cff;
export const NODE_PATCH_COLOURS = [0x7f9cff, 0x8fe388, 0xff8fc8, 0xffd166] as const;
export const PROGRADE_COLOUR = 0x8fe388;
export const RADIAL_COLOUR = 0x6fb4e8;

/** Distance (px) from the node to each handle at rest. */
export const HANDLE_DISTANCE = 40;
/** How far (px) a handle can be pulled from rest along its axis. */
export const HANDLE_MAX_PULL = 70;
/** Pick radii (px). */
export const HANDLE_PICK = 10;
export const NODE_PICK = 10;
/** The pointer is "on" the trajectory within this many pixels. */
export const TRAJECTORY_PICK = 9;
/** Wheel over a handle: m/s per wheel notch (deltaY 100). Over the node: seconds per notch. */
export const WHEEL_DV_PER_NOTCH = 0.2;
export const WHEEL_SECONDS_PER_NOTCH = 5;
/** A node is kept at least this far (s) after now and from its neighbours. */
export const NODE_MIN_GAP = 1;

export type HandleKind = 'prograde' | 'retrograde' | 'radialOut' | 'radialIn';
export const HANDLE_KINDS: HandleKind[] = ['prograde', 'retrograde', 'radialOut', 'radialIn'];

/** Which node component a handle changes, and in which sense. */
export function handleAxis(kind: HandleKind): { axis: 'prograde' | 'radial'; sign: 1 | -1 } {
  switch (kind) {
    case 'prograde':
      return { axis: 'prograde', sign: 1 };
    case 'retrograde':
      return { axis: 'prograde', sign: -1 };
    case 'radialOut':
      return { axis: 'radial', sign: 1 };
    case 'radialIn':
      return { axis: 'radial', sign: -1 };
  }
}

/**
 * Rate of change (m/s per second) for a handle pulled `pull` px outward (negative = pushed back
 * towards the node). Cubic, so a small pull is fine control and a long one is fast:
 * 14 px -> 2 m/s/s, 35 px -> 31 m/s/s, 70 px -> 250 m/s/s.
 */
export function pullRate(pull: number): number {
  const p = Math.max(-HANDLE_MAX_PULL, Math.min(HANDLE_MAX_PULL, pull));
  return Math.sign(p) * 2 * Math.pow(Math.abs(p) / 14, 3);
}

/** Delta-v change for a wheel movement over a handle (wheel up = more along the handle). */
export function wheelDeltaV(deltaY: number): number {
  return (-deltaY / 100) * WHEEL_DV_PER_NOTCH;
}

/** Time change for a wheel movement over the node (wheel up = later). */
export function wheelSeconds(deltaY: number): number {
  return (-deltaY / 100) * WHEEL_SECONDS_PER_NOTCH;
}

/** A node id not used by any of `nodes` ('node-1', 'node-2', ...). */
export function nextNodeId(nodes: readonly ManeuverNode[]): string {
  let n = 1;
  const used = new Set(nodes.map((x) => x.id));
  while (used.has(`node-${n}`)) n++;
  return `node-${n}`;
}

/** Keep a node's time after now and between its neighbours (nodes sorted by time). */
export function clampNodeUt(ut: number, nodes: readonly ManeuverNode[], index: number, now: number): number {
  const lo = Math.max(now, index > 0 ? nodes[index - 1].ut : -Infinity) + NODE_MIN_GAP;
  const hi = index < nodes.length - 1 ? nodes[index + 1].ut - NODE_MIN_GAP : Infinity;
  if (hi < lo) return nodes[index]?.ut ?? lo;
  return Math.min(hi, Math.max(lo, ut));
}

/**
 * Dragging a node along a closed orbit (a patch that never ends) more than one revolution ahead
 * (Wave 4, S13): the pointer only picks a time `hitUt` within the revolution that is drawn, so
 * of the times `hitUt + k * period` take the one nearest the node's current time. Carrying the
 * drag past the starting point then carries on into the next orbit (or back into the previous
 * one). On any other patch the picked time is used as it is.
 */
export function unwrapDragUt(hitUt: number, currentUt: number, layout: Pick<PatchLayout, 'patch' | 'mu'>): number {
  const { patch, mu } = layout;
  if (patch.end !== 'none' || !(patch.elements.e < 1) || !(patch.elements.a > 0)) return hitUt;
  const period = orbitPeriod(patch.elements, mu);
  if (!(period > 0) || !Number.isFinite(period)) return hitUt;
  return hitUt + Math.round((currentUt - hitUt) / period) * period;
}

/** Change one component of a node; returns new nodes (the input is not modified). */
export function adjustNode(
  nodes: readonly ManeuverNode[],
  id: string,
  change: { prograde?: number; radial?: number; ut?: number },
): ManeuverNode[] {
  return nodes.map((n) =>
    n.id !== id
      ? n
      : {
          ...n,
          prograde: n.prograde + (change.prograde ?? 0),
          radial: n.radial + (change.radial ?? 0),
          ut: n.ut + (change.ut ?? 0),
        },
  );
}

// --- Layout -------------------------------------------------------------------------------------

export interface PlacedNode {
  node: ManeuverNode;
  /** Position in time order among the reachable nodes. */
  order: number;
  /** Where the burn is, in the camera frame body's frame (m). */
  pos: Vec2;
  /** World unit vectors of the node frame there. */
  prograde: Vec2;
  radial: Vec2;
  /** The dashed trajectory after this node (up to the next node). */
  layout: TrajectoryLayout;
  /** When the burn is applied (later than node.ut only for a node already passed). */
  applyUt: number;
}

export interface PlanLayout {
  /** The current trajectory up to the first node (solid). */
  before: TrajectoryLayout;
  nodes: PlacedNode[];
}

/** Centre and ghost flag of the patch with this index in a layout (null if it is not drawn). */
function patchPlace(layout: TrajectoryLayout, index: number): { centre: Vec2; ghost: boolean } | null {
  const p = layout.patches.find((pp) => pp.index === index);
  return p ? { centre: p.centre, ghost: p.ghost } : null;
}

/** Lay out a planned trajectory (see the header) in `frameBodyId`'s frame at `now`. */
export function layoutPlan(system: StarSystem, plan: PlannedTrajectory, now: number, frameBodyId: BodyId): PlanLayout {
  const before = layoutTrajectory(system, plan.before, now, frameBodyId);
  const nodes: PlacedNode[] = [];
  let prev = before;
  plan.after.forEach((a, order) => {
    const next = plan.after[order + 1];
    const patches = next ? truncatePatches(a.patches, next.applyUt) : a.patches;
    const place = patchPlace(prev, a.fromPatch) ?? { centre: bodyOffset(system, a.bodyId, frameBodyId, now), ghost: false };
    const layout = layoutTrajectory(system, patches, now, frameBodyId, place);
    const frame = orbitFrame({ pos: a.state.pos, vel: { x: a.state.vel.x - a.burn.x, y: a.state.vel.y - a.burn.y } });
    nodes.push({
      node: a.node,
      order,
      pos: { x: place.centre.x + a.state.pos.x, y: place.centre.y + a.state.pos.y },
      prograde: frame.prograde,
      radial: frame.radial,
      layout,
      applyUt: a.applyUt,
    });
    prev = layout;
  });
  return { before, nodes };
}

/**
 * Closest approach of the trajectory after the last node to a target body, or null when there
 * are no nodes, no target, or the plan already has an encounter with it. The expensive part:
 * the scene keeps the result until the plan or the target changes.
 */
export function planClosestApproach(
  system: StarSystem,
  plan: PlannedTrajectory,
  targetId: BodyId | null,
  now: number,
): ClosestApproach | null {
  const last = plan.after[plan.after.length - 1];
  if (!last || !targetId || !system.bodies[targetId]) return null;
  // An encounter with the target already says it all.
  if (last.patches.some((p) => p.end === 'soiEnter' && p.nextBodyId === targetId)) return null;
  return closestApproach(system, last.patches, targetId, Math.max(now, last.applyUt));
}

/** The marker for a closest approach (from planClosestApproach) on the laid-out plan. */
export function closestApproachMarker(
  system: StarSystem,
  layout: PlanLayout,
  targetId: BodyId,
  ca: ClosestApproach | null,
): MapMarker | null {
  const placed = layout.nodes[layout.nodes.length - 1];
  if (!ca || !placed || !system.bodies[targetId]) return null;
  const pl = placed.layout.patches.find((p) => p.index === ca.patchIndex);
  if (!pl) return null;
  const s = elementsToState(pl.patch.elements, pl.mu, ca.ut);
  const t = convertFrame(system, { pos: { x: 0, y: 0 }, vel: { x: 0, y: 0 } }, targetId, pl.bodyId, ca.ut).pos;
  return {
    kind: 'closest',
    patchIndex: ca.patchIndex,
    bodyId: pl.bodyId,
    nextBodyId: targetId,
    ut: ca.ut,
    pos: { x: pl.centre.x + s.pos.x, y: pl.centre.y + s.pos.y },
    radius: ca.distance,
    altitude: ca.distance - system.bodies[targetId].radius,
    speed: ca.speed,
    targetPos: { x: pl.centre.x + t.x, y: pl.centre.y + t.y },
  };
}

// --- Screen geometry ----------------------------------------------------------------------------

/** Screen direction (unit, y down) of a world direction. */
export function screenDir(world: Vec2): Vec2 {
  return { x: world.x, y: -world.y };
}

/** Screen unit direction of each handle for a placed node. */
export function handleDirection(n: Pick<PlacedNode, 'prograde' | 'radial'>, kind: HandleKind): Vec2 {
  const { axis, sign } = handleAxis(kind);
  const w = axis === 'prograde' ? n.prograde : n.radial;
  const d = screenDir(w);
  return { x: d.x * sign, y: d.y * sign };
}

/** Screen position of a handle, `pull` px out from rest. */
export function handlePosition(nodeScreen: Vec2, dir: Vec2, pull = 0): Vec2 {
  const r = HANDLE_DISTANCE + pull;
  return { x: nodeScreen.x + dir.x * r, y: nodeScreen.y + dir.y * r };
}

/** Pull (px, along the handle's axis, outward positive) for the pointer at `p`. */
export function pullFor(nodeScreen: Vec2, dir: Vec2, p: Vec2): number {
  const along = (p.x - nodeScreen.x) * dir.x + (p.y - nodeScreen.y) * dir.y;
  return Math.max(-HANDLE_MAX_PULL, Math.min(HANDLE_MAX_PULL, along - HANDLE_DISTANCE));
}

/**
 * The point of a laid-out patch nearest the screen point (sx, sy): its time and distance (px).
 * Samples the drawn span evenly in time, then refines around the best sample.
 */
export function nearestOnPatch(
  layout: PatchLayout,
  view: MapView,
  centre: Vec2,
  sx: number,
  sy: number,
  samples = 360,
): { ut: number; dist: number } | null {
  const { t0, t1 } = layout;
  if (!(t1 > t0) || !Number.isFinite(t1)) return null;
  const d = (ut: number): number => {
    const p = patchPointAt(layout, ut);
    const s = toScreen(view, p.x - centre.x, p.y - centre.y);
    return Math.hypot(s.x - sx, s.y - sy);
  };
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i <= samples; i++) {
    const dd = d(t0 + ((t1 - t0) * i) / samples);
    if (dd < bestD) {
      bestD = dd;
      best = i;
    }
  }
  let a = t0 + ((t1 - t0) * Math.max(0, best - 1)) / samples;
  let b = t0 + ((t1 - t0) * Math.min(samples, best + 1)) / samples;
  for (let k = 0; k < 40 && b - a > 1e-6 * Math.max(1, Math.abs(b)); k++) {
    const m1 = a + (b - a) / 3;
    const m2 = b - (b - a) / 3;
    if (d(m1) < d(m2)) b = m2;
    else a = m1;
  }
  const ut = (a + b) / 2;
  const dist = Math.min(d(ut), bestD);
  return { ut, dist };
}

/** The nearest point on any patch of a layout (see nearestOnPatch). */
export function nearestOnLayout(
  layout: TrajectoryLayout,
  view: MapView,
  centre: Vec2,
  sx: number,
  sy: number,
): { ut: number; dist: number; patchIndex: number } | null {
  let best: { ut: number; dist: number; patchIndex: number } | null = null;
  for (const p of layout.patches) {
    const hit = nearestOnPatch(p, view, centre, sx, sy);
    if (hit && (!best || hit.dist < best.dist)) best = { ...hit, patchIndex: p.index };
  }
  return best;
}
