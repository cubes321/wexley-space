import type { BodyId, PartCatalogue, Situation, StarSystem, TrajectoryPatch, WorldState } from '../../core/types';
import { WARP_RATES } from '../../core/types';
import {
  apoapsisRadius,
  isHyperbolic,
  nodeTiming,
  orbitPeriod,
  periapsisRadius,
  type PlannedTrajectory,
  stateToElements,
  vesselPropulsion,
  timeToApoapsis,
  timeToPeriapsis,
} from '../../core/orbit';
import { type MapMarker, MARKER_MIN_E } from '../../render/map/trajectory';
import { activeVesselOf, vesselStateNow } from '../../render/map/vessels';

/**
 * Everything the map's info panel shows, as one pure function of the world state and the
 * current prediction. Altitudes are above the orbited body's datum ("sea level").
 */

export interface MapInfo {
  ut: number;
  warpRate: number;
  /** Index into WARP_RATES, and the highest index (for the warp buttons). (Wave 4, S13) */
  warpIndex: number;
  maxWarpIndex: number;
  vesselName: string | null;
  situation: Situation | null;
  bodyId: BodyId | null;
  bodyName: string | null;
  altitude: number | null;
  /** Orbital speed (non-rotating frame), m/s. */
  speed: number | null;
  /** null when there is no apoapsis (hyperbolic, or landed). */
  apAltitude: number | null;
  peAltitude: number | null;
  timeToAp: number | null;
  timeToPe: number | null;
  /** Orbital period (s); null when open. */
  period: number | null;
  eccentricity: number | null;
  hyperbolic: boolean;
  /** Next sphere-of-influence change along the prediction. */
  nextSoi: { kind: 'enter' | 'exit'; bodyName: string; timeTo: number } | null;
  /** Where the prediction ends, if it ends at the ground or the air. */
  trajectoryEnd: { kind: 'impact' | 'atmosphere'; bodyName: string; timeTo: number } | null;
}

/** The map's manoeuvre-node panel (S7). */
export interface NodePanelData {
  id: string;
  /** 1-based position among the vessel's nodes, and how many there are. */
  number: number;
  count: number;
  deltaV: number;
  prograde: number;
  radial: number;
  /** Seconds until the node (negative once passed). */
  timeToNode: number;
  /** Estimated full-throttle burn time (s); null with no working engine. */
  burnTime: number | null;
  /** Seconds until the burn should start: half the burn time before the node. */
  startBurnIn: number;
  /** The node cannot be reached (the trajectory ends first, or it is out of order). */
  unreachable: boolean;
  /** The orbit right after the burn. */
  result: {
    bodyName: string;
    /** null on an escape trajectory. */
    apAltitude: number | null;
    peAltitude: number;
    /** What ends the first post-burn patch, if anything. */
    next: { kind: 'enter' | 'exit' | 'impact' | 'atmosphere'; bodyName: string; timeTo: number } | null;
  } | null;
  /** Closest approach to the focused body when there is no encounter with it. */
  closest: { bodyName: string; distance: number; timeTo: number } | null;
}

/**
 * The node panel for the active vessel's node `selectedId` (or its first node), from the
 * planned prediction. null when the vessel has no nodes.
 */
export function computeNodePanel(
  state: WorldState,
  system: StarSystem,
  catalogue: PartCatalogue,
  plan: PlannedTrajectory | null,
  selectedId: string | null,
  closest: MapMarker | null,
): NodePanelData | null {
  const v = activeVesselOf(state);
  const nodes = v?.nodes ?? [];
  if (!v || nodes.length === 0) return null;
  const i = Math.max(0, nodes.findIndex((n) => n.id === selectedId));
  const node = nodes[i];
  const timing = nodeTiming(node, vesselPropulsion(v, catalogue));
  const after = plan?.after.find((a) => a.node.id === node.id) ?? null;
  let result: NodePanelData['result'] = null;
  if (after && after.patches.length > 0) {
    const p = after.patches[0];
    const body = system.bodies[p.bodyId];
    const el = p.elements;
    const nextName = (id: string | null) => (id ? (system.bodies[id]?.name ?? id) : (body?.name ?? p.bodyId));
    let next: NonNullable<NodePanelData['result']>['next'] = null;
    if (p.end === 'soiEnter' || p.end === 'soiExit') next = { kind: p.end === 'soiEnter' ? 'enter' : 'exit', bodyName: nextName(p.nextBodyId), timeTo: p.endUt - state.ut };
    else if (p.end === 'impact' || p.end === 'atmosphere') next = { kind: p.end, bodyName: nextName(null), timeTo: p.endUt - state.ut };
    result = {
      bodyName: body?.name ?? p.bodyId,
      apAltitude: isHyperbolic(el) ? null : apoapsisRadius(el) - (body?.radius ?? 0),
      peAltitude: periapsisRadius(el) - (body?.radius ?? 0),
      next,
    };
  }
  return {
    id: node.id,
    number: i + 1,
    count: nodes.length,
    deltaV: timing.deltaV,
    prograde: node.prograde,
    radial: node.radial,
    timeToNode: node.ut - state.ut,
    burnTime: timing.burnTime,
    startBurnIn: timing.burnStartUt - state.ut,
    unreachable: !!plan && plan.unreachable.includes(node.id),
    result,
    closest:
      closest && closest.kind === 'closest' && closest.nextBodyId && i === nodes.length - 1
        ? { bodyName: system.bodies[closest.nextBodyId]?.name ?? closest.nextBodyId, distance: closest.radius, timeTo: closest.ut - state.ut }
        : null,
  };
}

export function computeMapInfo(state: WorldState, system: StarSystem, patches: TrajectoryPatch[] | null): MapInfo {
  const ut = state.ut;
  const warpRate = WARP_RATES[state.warpIndex] ?? 1;
  const empty: MapInfo = {
    ut,
    warpRate,
    warpIndex: state.warpIndex,
    maxWarpIndex: WARP_RATES.length - 1,
    vesselName: null,
    situation: null,
    bodyId: null,
    bodyName: null,
    altitude: null,
    speed: null,
    apAltitude: null,
    peAltitude: null,
    timeToAp: null,
    timeToPe: null,
    period: null,
    eccentricity: null,
    hyperbolic: false,
    nextSoi: null,
    trajectoryEnd: null,
  };
  const v = activeVesselOf(state);
  if (!v) return empty;
  const body = system.bodies[v.parentBodyId];
  if (!body) return { ...empty, vesselName: v.name, situation: v.situation };
  const s = vesselStateNow(v, system, ut);
  const r = Math.hypot(s.pos.x, s.pos.y);
  const info: MapInfo = {
    ...empty,
    vesselName: v.name,
    situation: v.situation,
    bodyId: body.id,
    bodyName: body.name,
    altitude: r - body.radius,
    speed: Math.hypot(s.vel.x, s.vel.y),
  };
  if (v.situation === 'landed') return info;

  const el = stateToElements(s, body.mu, ut);
  const hyper = isHyperbolic(el);
  info.hyperbolic = hyper;
  info.eccentricity = el.e;
  info.peAltitude = periapsisRadius(el) - body.radius;
  // On a (near) circular orbit the apsides are arbitrary points, so no time-to for them.
  const round = el.e < MARKER_MIN_E;
  const tPe = timeToPeriapsis(el, body.mu, ut);
  info.timeToPe = round || el.e === 1 || (hyper && tPe < 0) ? null : tPe;
  if (!hyper) {
    info.apAltitude = apoapsisRadius(el) - body.radius;
    info.timeToAp = round ? null : timeToApoapsis(el, body.mu, ut);
    info.period = orbitPeriod(el, body.mu);
  }

  for (const p of patches ?? []) {
    if (p.endUt < ut) continue;
    if ((p.end === 'soiEnter' || p.end === 'soiExit') && p.nextBodyId) {
      info.nextSoi = {
        kind: p.end === 'soiEnter' ? 'enter' : 'exit',
        bodyName: system.bodies[p.nextBodyId]?.name ?? p.nextBodyId,
        timeTo: p.endUt - ut,
      };
      break;
    }
  }
  const last = patches && patches.length > 0 ? patches[patches.length - 1] : null;
  if (last && (last.end === 'impact' || last.end === 'atmosphere') && last.endUt >= ut) {
    info.trajectoryEnd = {
      kind: last.end,
      bodyName: system.bodies[last.bodyId]?.name ?? last.bodyId,
      timeTo: last.endUt - ut,
    };
  }
  return info;
}
