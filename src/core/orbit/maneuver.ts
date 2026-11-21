import type {
  BodyId,
  ManeuverNode,
  OrbitElements,
  PartCatalogue,
  StarSystem,
  StateVector,
  TrajectoryPatch,
  Vec2,
  VesselState,
} from '../types';
import { G0 } from '../types';
import { engineIsp, engineThrust, fuelSourceIds, getPartDef, vesselMassProps } from '../vessel/massProps';
import { elementsToState, isHyperbolic, orbitPeriod, stateToElements } from './conic';
import { convertFrame } from './frames';
import { predictPatches } from './patches';
import { nextSoiTransition, soiExitTime } from './soi';

/**
 * Manoeuvre nodes (Wave 3, S7): planned burns and what they do to the predicted trajectory.
 *
 * The node frame
 * - A node's delta-v is given in the orbit frame at the node's time `ut`, on the trajectory the
 *   vessel will be following then (in whichever body's sphere of influence that is):
 *   `prograde` along the velocity, `radial` perpendicular to it in the orbit plane, on the side
 *   away from the body ("radial out"). On a circular orbit radial is exactly the outward
 *   direction; on an eccentric one it is tilted by the flight-path angle, which keeps the frame
 *   orthonormal so `|delta-v| = hypot(prograde, radial)`.
 * - Frames of different bodies differ only by a translation, so a burn vector is the same world
 *   direction whichever body it was worked out around: SAS can point along it directly.
 * - A node whose time has passed (the second half of a burn, or a stale plan) keeps its frame
 *   at `node.ut` (worked out on the same conic, backwards if need be) but is applied at the
 *   later of `node.ut` and the time the trajectory starts. That keeps the burn direction fixed
 *   in space while it is being flown.
 *
 * Everything here is pure and deterministic.
 */

/** A node with less delta-v than this (m/s) left is complete and is removed by the world. */
export const NODE_DONE_DV = 0.5;
/** Rails time warp stops this many seconds before a node's burn start. */
export const NODE_WARP_LEAD = 10;
/** Thrust counts towards a node only from this long (s) before its burn start. */
export const NODE_EXEC_EARLY = 120;
/** A node this long (s) after its burn should have ended, with no thrust, is dropped as missed. */
export const NODE_MISSED_AFTER = 300;

/** Unit vectors of the node frame for a state: prograde and radial out (see the header). */
export function orbitFrame(sv: StateVector): { prograde: Vec2; radial: Vec2 } {
  const speed = Math.hypot(sv.vel.x, sv.vel.y);
  const r = Math.hypot(sv.pos.x, sv.pos.y);
  const out = r > 0 ? { x: sv.pos.x / r, y: sv.pos.y / r } : { x: 0, y: 1 };
  if (!(speed > 0)) return { prograde: { x: -out.y, y: out.x }, radial: out };
  const pro = { x: sv.vel.x / speed, y: sv.vel.y / speed };
  // The two in-plane normals of the velocity; take the one on the outward side.
  let rad = { x: pro.y, y: -pro.x };
  const d = rad.x * out.x + rad.y * out.y;
  if (d < 0 || (d === 0 && sv.pos.x * sv.vel.y - sv.pos.y * sv.vel.x < 0)) rad = { x: -rad.x, y: -rad.y };
  return { prograde: pro, radial: rad };
}

/** World delta-v vector (m/s) of a node in a given frame. */
export function burnVectorIn(frame: { prograde: Vec2; radial: Vec2 }, node: Pick<ManeuverNode, 'prograde' | 'radial'>): Vec2 {
  return {
    x: frame.prograde.x * node.prograde + frame.radial.x * node.radial,
    y: frame.prograde.y * node.prograde + frame.radial.y * node.radial,
  };
}

/** A world delta-v vector split into node components in a frame. */
export function componentsIn(frame: { prograde: Vec2; radial: Vec2 }, dv: Vec2): { prograde: number; radial: number } {
  return {
    prograde: dv.x * frame.prograde.x + dv.y * frame.prograde.y,
    radial: dv.x * frame.radial.x + dv.y * frame.radial.y,
  };
}

/** Total delta-v of a node (m/s). */
export function nodeDeltaV(node: Pick<ManeuverNode, 'prograde' | 'radial'>): number {
  return Math.hypot(node.prograde, node.radial);
}

/** The node frame at `node.ut` on the conic `el` (around a body of parameter `mu`). */
export function nodeFrameOn(el: OrbitElements, mu: number, nodeUt: number): { prograde: Vec2; radial: Vec2 } {
  return orbitFrame(elementsToState(el, mu, nodeUt));
}

/**
 * The world delta-v vector of a node for a vessel whose state is `sv` at `ut` (around a body of
 * parameter `mu`), propagating the current conic to the node. Used for SAS and execution, where
 * the node is close; the map uses the full patched prediction instead.
 */
export function nodeBurnVector(sv: StateVector, mu: number, ut: number, node: ManeuverNode): Vec2 {
  const el = stateToElements(sv, mu, ut);
  return burnVectorIn(nodeFrameOn(el, mu, node.ut), node);
}

/** How many patches nodeBurnVectorAhead looks through to find the node's (Wave 4, S13). */
const NODE_AHEAD_PATCHES = 6;

/**
 * The world delta-v vector of a node, right even when the vessel will change sphere of influence
 * before it (Wave 4, S13): if the current conic leaves its SOI before `node.ut`, the node frame is
 * taken from the patched prediction at the node's time, around whichever body the vessel will be
 * near then (as the map draws it). Frames differ only by a translation, so the vector is the same
 * world direction in the vessel's current frame. Without an SOI change in between (and if the node
 * lies beyond the prediction, past an impact for instance) this is exactly nodeBurnVector.
 */
export function nodeBurnVectorAhead(system: StarSystem, bodyId: BodyId, sv: StateVector, ut: number, node: ManeuverNode): Vec2 {
  const mu = system.bodies[bodyId].mu;
  const el = stateToElements(sv, mu, ut);
  if (node.ut > ut && nextSoiTransition(system, bodyId, el, ut, node.ut)) {
    const patches = predictPatches(system, bodyId, sv, ut, NODE_AHEAD_PATCHES);
    const p = patches.find((q) => node.ut >= q.startUt && node.ut < q.endUt);
    if (p) return burnVectorIn(nodeFrameOn(p.elements, system.bodies[p.bodyId].mu, node.ut), node);
  }
  return burnVectorIn(nodeFrameOn(el, mu, node.ut), node);
}

/** Polar angle (rad, CCW from +x) of a world vector; null for a zero vector. */
export function polarAngle(v: Vec2): number | null {
  return v.x === 0 && v.y === 0 ? null : Math.atan2(v.y, v.x);
}

// --- Burn time ------------------------------------------------------------------------------------

/** What a vessel's engines can do at full throttle in vacuum. */
export interface Propulsion {
  /** Current mass (kg). */
  mass: number;
  /** Full-throttle vacuum thrust of the active engines that have propellant (N). */
  thrust: number;
  /** Their combined vacuum specific impulse (s). */
  isp: number;
}

/**
 * Full-throttle vacuum performance of a vessel's lit engines that can still reach propellant;
 * null when nothing would push (no active engine, or all dry).
 */
export function vesselPropulsion(v: VesselState, catalogue: PartCatalogue): Propulsion | null {
  let thrust = 0;
  let flow = 0;
  const byId = new Map(v.parts.map((p) => [p.id, p]));
  for (const part of v.parts) {
    if (!part.active) continue;
    const spec = getPartDef(catalogue, part.defId).engine;
    if (!spec) continue;
    let fuel = 0;
    for (const id of fuelSourceIds(v.parts, catalogue, part.id)) fuel += byId.get(id)?.resources[spec.propellant] ?? 0;
    if (fuel <= 1e-9) continue;
    thrust += engineThrust(spec, 0);
    flow += engineThrust(spec, 0) / (engineIsp(spec, 0) * G0);
  }
  if (!(thrust > 0) || !(flow > 0)) return null;
  return { mass: vesselMassProps(v.parts, catalogue).mass, thrust, isp: thrust / (flow * G0) };
}

/**
 * Time (s) to change velocity by `dv` at full thrust, by the rocket equation:
 * m1 = m0 exp(-dv / (isp g0)), t = (m0 - m1) / mdot. null without propulsion.
 */
export function burnTime(dv: number, prop: Propulsion | null): number | null {
  if (!prop || !(prop.thrust > 0) || !(prop.mass > 0) || !(prop.isp > 0)) return null;
  if (!(dv > 0)) return 0;
  const ve = prop.isp * G0;
  const m1 = prop.mass * Math.exp(-dv / ve);
  const t = ((prop.mass - m1) * ve) / prop.thrust;
  return Number.isFinite(t) ? t : null;
}

export interface NodeTiming {
  /** Delta-v left (m/s). */
  deltaV: number;
  /** Estimated full-throttle burn time (s); null with no working engine. */
  burnTime: number | null;
  /** When to light the engine: half the burn before the node (the node's ut without an estimate). */
  burnStartUt: number;
}

export function nodeTiming(node: ManeuverNode, prop: Propulsion | null): NodeTiming {
  const deltaV = nodeDeltaV(node);
  const t = burnTime(deltaV, prop);
  return { deltaV, burnTime: t, burnStartUt: node.ut - (t ?? 0) / 2 };
}

// --- Prediction -----------------------------------------------------------------------------------

/** One node's effect on the prediction. */
export interface NodeTrajectory {
  node: ManeuverNode;
  /** Index (in the trajectory it is placed on) of the patch the burn happens in. */
  fromPatch: number;
  /** Body whose SOI the burn happens in. */
  bodyId: BodyId;
  /** When the burn is applied: max(node.ut, that patch's start). */
  applyUt: number;
  /** World delta-v vector (m/s). */
  burn: Vec2;
  /** State just after the burn, in `bodyId`'s frame. */
  state: StateVector;
  /** Predicted patches from the burn on. */
  patches: TrajectoryPatch[];
}

export interface PlannedTrajectory {
  /** The trajectory without any burn (what predictPatches gives). */
  current: TrajectoryPatch[];
  /** `current` cut off at the first reachable node (all of it when there is none). */
  before: TrajectoryPatch[];
  /** Each reachable node in time order, applied on the trajectory left by the one before. */
  after: NodeTrajectory[];
  /** Ids of nodes that cannot be reached (after an impact, or before the previous node). */
  unreachable: string[];
}

/** Index of the patch containing `ut` (start inclusive, end inclusive), or -1. */
export function patchIndexAt(patches: readonly TrajectoryPatch[], ut: number): number {
  for (let i = 0; i < patches.length; i++) {
    const p = patches[i];
    if (ut <= p.endUt && (ut >= p.startUt || i === 0)) return i;
  }
  return -1;
}

/** `patches` up to time `ut`: the patch containing it ends there (end 'none'). */
export function truncatePatches(patches: readonly TrajectoryPatch[], ut: number): TrajectoryPatch[] {
  const out: TrajectoryPatch[] = [];
  for (const p of patches) {
    if (p.startUt >= ut && out.length > 0) break;
    if (p.endUt <= ut) {
      out.push(p);
      continue;
    }
    out.push({ ...p, endUt: Math.max(ut, p.startUt), end: 'none', nextBodyId: null });
    break;
  }
  return out;
}

/** Apply one node to a trajectory: null if the node cannot be reached on it. */
export function applyNode(
  system: StarSystem,
  trajectory: readonly TrajectoryPatch[],
  node: ManeuverNode,
  maxPatches: number,
): NodeTrajectory | null {
  const first = trajectory[0];
  if (!first) return null;
  const applyAt = Math.max(node.ut, first.startUt);
  const i = patchIndexAt(trajectory, applyAt);
  if (i < 0) return null;
  const p = trajectory[i];
  if (applyAt > p.endUt) return null;
  if ((p.end === 'impact' || p.end === 'atmosphere') && applyAt >= p.endUt) return null;
  const body = system.bodies[p.bodyId];
  const at = elementsToState(p.elements, body.mu, applyAt);
  const burn = burnVectorIn(nodeFrameOn(p.elements, body.mu, node.ut), node);
  const state = { pos: at.pos, vel: { x: at.vel.x + burn.x, y: at.vel.y + burn.y } };
  const patches = predictPatches(system, p.bodyId, state, applyAt, maxPatches);
  return { node, fromPatch: i, bodyId: p.bodyId, applyUt: applyAt, burn, state, patches };
}

/**
 * The patched-conic prediction from a state, with a list of nodes applied in time order. Each
 * node is applied on the trajectory the previous one leaves; a node earlier than the previous
 * one's burn, or after the trajectory ends at the ground or the air, is unreachable (and so is
 * every node after it).
 */
export function predictWithNodes(
  system: StarSystem,
  bodyId: BodyId,
  sv: StateVector,
  ut: number,
  nodes: readonly ManeuverNode[],
  maxPatches: number,
  /** The no-burn prediction from this same state, if already known (saves predicting it again). */
  known?: TrajectoryPatch[],
): PlannedTrajectory {
  const current = known ?? predictPatches(system, bodyId, sv, ut, maxPatches);
  const sorted = [...nodes].sort((a, b) => a.ut - b.ut);
  const after: NodeTrajectory[] = [];
  const unreachable: string[] = [];
  let trajectory = current;
  let lastUt = -Infinity;
  for (const node of sorted) {
    const res = node.ut >= lastUt && unreachable.length === 0 ? applyNode(system, trajectory, node, maxPatches) : null;
    if (!res) {
      unreachable.push(node.id);
      continue;
    }
    after.push(res);
    trajectory = res.patches;
    lastUt = res.applyUt;
  }
  const before = after.length > 0 ? truncatePatches(current, after[0].applyUt) : current;
  return { current, before, after, unreachable };
}

/** The trajectory a node at position `index` (in time order) is placed on. */
export function trajectoryForNode(plan: PlannedTrajectory, index: number): TrajectoryPatch[] {
  return index <= 0 ? plan.current : (plan.after[index - 1]?.patches ?? plan.current);
}

// --- Closest approach -----------------------------------------------------------------------------

export interface ClosestApproach {
  ut: number;
  /** Distance between the vessel and the target's centre (m). */
  distance: number;
  /** Index of the patch it happens in. */
  patchIndex: number;
  /** Relative speed there (m/s). */
  speed: number;
}

/** How far to look along a patch: to its end, one period for a closed orbit, or to its SOI. */
function patchSearchEnd(system: StarSystem, p: TrajectoryPatch, from: number): number {
  if (Number.isFinite(p.endUt)) return p.endUt;
  const body = system.bodies[p.bodyId];
  if (!isHyperbolic(p.elements)) {
    const period = orbitPeriod(p.elements, body.mu);
    return Number.isFinite(period) ? from + period : from;
  }
  const soi = Number.isFinite(body.soiRadius) ? body.soiRadius : 40 * Math.abs(p.elements.a);
  const t = soiExitTime(p.elements, body.mu, soi, from);
  return Number.isFinite(t) ? t : from;
}

/** Is `ancestor` the body `id` or one of the bodies it orbits? */
function isSelfOrAncestor(system: StarSystem, id: BodyId, ancestor: BodyId): boolean {
  let cur: BodyId | null = id;
  while (cur !== null) {
    if (cur === ancestor) return true;
    cur = system.bodies[cur]?.parent ?? null;
  }
  return false;
}

/**
 * Closest approach of a trajectory to a target body's centre, from `fromUt` on. A patch is
 * skipped when the target is its own body or one its body orbits (directly or not): around the
 * target the question is the periapsis, not an approach. null if no patch qualifies.
 */
export function closestApproach(
  system: StarSystem,
  patches: readonly TrajectoryPatch[],
  targetId: BodyId,
  fromUt: number,
  samplesPerPatch = 240,
): ClosestApproach | null {
  if (!system.bodies[targetId]) return null;
  let best: ClosestApproach | null = null;
  patches.forEach((p, patchIndex) => {
    if (isSelfOrAncestor(system, p.bodyId, targetId)) return;
    const body = system.bodies[p.bodyId];
    const t0 = Math.max(fromUt, p.startUt);
    const t1 = patchSearchEnd(system, p, t0);
    if (!(t1 > t0)) return;
    const dist = (t: number): number => {
      const s = elementsToState(p.elements, body.mu, t);
      const rel = convertFrame(system, s, p.bodyId, targetId, t);
      return Math.hypot(rel.pos.x, rel.pos.y);
    };
    const n = samplesPerPatch;
    let iMin = 0;
    let dMin = Infinity;
    for (let i = 0; i <= n; i++) {
      const d = dist(t0 + ((t1 - t0) * i) / n);
      if (d < dMin) {
        dMin = d;
        iMin = i;
      }
    }
    // Golden-section refinement in the bracket around the best sample.
    let a = t0 + ((t1 - t0) * Math.max(0, iMin - 1)) / n;
    let b = t0 + ((t1 - t0) * Math.min(n, iMin + 1)) / n;
    const g = (Math.sqrt(5) - 1) / 2;
    let c = b - g * (b - a);
    let d = a + g * (b - a);
    let fc = dist(c);
    let fd = dist(d);
    for (let k = 0; k < 60 && b - a > 1e-3; k++) {
      if (fc < fd) {
        b = d;
        d = c;
        fd = fc;
        c = b - g * (b - a);
        fc = dist(c);
      } else {
        a = c;
        c = d;
        fc = fd;
        d = a + g * (b - a);
        fd = dist(d);
      }
    }
    const tBest = (a + b) / 2;
    const dBest = Math.min(dist(tBest), dMin);
    if (!best || dBest < best.distance) {
      const s = elementsToState(p.elements, body.mu, tBest);
      const rel = convertFrame(system, s, p.bodyId, targetId, tBest);
      best = { ut: tBest, distance: dBest, patchIndex, speed: Math.hypot(rel.vel.x, rel.vel.y) };
    }
  });
  return best;
}
