import type { BodyId, Situation, StarSystem, TrajectoryPatch, WorldState } from '../../core/types';
import { WARP_RATES } from '../../core/types';
import {
  apoapsisRadius,
  isHyperbolic,
  orbitPeriod,
  periapsisRadius,
  stateToElements,
  timeToApoapsis,
  timeToPeriapsis,
} from '../../core/orbit';
import { MARKER_MIN_E } from '../../render/map/trajectory';
import { activeVesselOf, vesselStateNow } from '../../render/map/vessels';

/**
 * Everything the map's info panel shows, as one pure function of the world state and the
 * current prediction. Altitudes are above the orbited body's datum ("sea level").
 */

export interface MapInfo {
  ut: number;
  warpRate: number;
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

export function computeMapInfo(state: WorldState, system: StarSystem, patches: TrajectoryPatch[] | null): MapInfo {
  const ut = state.ut;
  const warpRate = WARP_RATES[state.warpIndex] ?? 1;
  const empty: MapInfo = {
    ut,
    warpRate,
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
