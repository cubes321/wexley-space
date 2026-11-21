import type { BodyDef, BodyId, OrbitElements, StarSystem, StateVector, TrajectoryPatch } from '../types';
import { terrainClearanceAltitude } from '../bodies/surface';
import { apoapsisRadius, elementsToState, orbitPeriod, stateToElements } from './conic';
import { bodyStateAt } from './frames';
import { descentTime, nextSoiTransition } from './soi';

/**
 * How far ahead a closed orbit is searched for encounters before it is declared 'none'.
 * One revolution: encounters on later revolutions show up once the vessel gets there.
 */
export const CLOSED_ORBIT_SEARCH_REVOLUTIONS = 1;

/**
 * When and why a patch around `body` ends by descending; null if it never does.
 *
 * The floor is the top of the atmosphere ('atmosphere') on a body with air, otherwise
 * radius + terrainClearanceAltitude ('impact'). The patch ends at the next downward crossing.
 *
 * Starting below the floor (a vessel still climbing out of the air, or skimming low terrain):
 * - the end is whichever comes first of the next fresh downward crossing of the floor (it
 *   climbs out and comes back) and descending through the datum radius ('impact'), so an
 *   ascent shows its whole ballistic arc instead of ending at once;
 * - a closed orbit that stays between the datum and the floor ends at once (endUt = start)
 *   with the floor's reason: it is already in the air / below the safe altitude.
 * The datum 'impact' is a vacuum estimate: real terrain is 0..maxHeight above the datum.
 */
function descentEvent(
  body: BodyDef,
  el: OrbitElements,
  rNow: number,
  ut: number,
): { ut: number; end: 'impact' | 'atmosphere' } | null {
  const floor = body.atmosphere
    ? { r: body.radius + body.atmosphere.height, end: 'atmosphere' as const }
    : { r: body.radius + terrainClearanceAltitude(body), end: 'impact' as const };
  if (rNow >= floor.r) {
    const t = descentTime(el, body.mu, floor.r, ut);
    return Number.isFinite(t) ? { ut: t, end: floor.end } : null;
  }
  const tFloor = descentTime(el, body.mu, floor.r, ut, false);
  const tDatum = descentTime(el, body.mu, body.radius, ut);
  if (tDatum <= tFloor && Number.isFinite(tDatum)) return { ut: tDatum, end: 'impact' };
  if (Number.isFinite(tFloor)) return { ut: tFloor, end: floor.end };
  if (el.a > 0 && apoapsisRadius(el) <= floor.r) return { ut, end: floor.end };
  return null;
}

/**
 * Predict the patched-conic trajectory from a state: a list of conic patches, each within one
 * sphere of influence, ending at SOI changes, terrain-clearance/atmosphere entry, or never.
 * At most `maxPatches` patches; the last one reports why it ends even if the next is not
 * computed.
 */
export function predictPatches(
  system: StarSystem,
  bodyId: BodyId,
  sv: StateVector,
  ut: number,
  maxPatches: number,
): TrajectoryPatch[] {
  const patches: TrajectoryPatch[] = [];
  let curId = bodyId;
  let cur = sv;
  let t = ut;

  while (patches.length < maxPatches) {
    const body = system.bodies[curId];
    const el = stateToElements(cur, body.mu, t);
    const descent = descentEvent(body, el, Math.hypot(cur.pos.x, cur.pos.y), t);
    const floorUt = descent ? descent.ut : Infinity;

    const period = orbitPeriod(el, body.mu);
    const horizon = Number.isFinite(period) ? t + CLOSED_ORBIT_SEARCH_REVOLUTIONS * period : Infinity;
    const tr = nextSoiTransition(system, curId, el, t, Math.min(floorUt, horizon));

    if (tr) {
      const nextBody = tr.bodyId;
      patches.push({
        bodyId: curId,
        elements: el,
        startUt: t,
        endUt: tr.ut,
        end: tr.kind === 'exit' ? 'soiExit' : 'soiEnter',
        nextBodyId: nextBody,
      });
      const s = elementsToState(el, body.mu, tr.ut);
      if (tr.kind === 'exit') {
        const b = bodyStateAt(system, curId, tr.ut);
        cur = {
          pos: { x: s.pos.x + b.pos.x, y: s.pos.y + b.pos.y },
          vel: { x: s.vel.x + b.vel.x, y: s.vel.y + b.vel.y },
        };
      } else {
        const c = bodyStateAt(system, nextBody, tr.ut);
        cur = {
          pos: { x: s.pos.x - c.pos.x, y: s.pos.y - c.pos.y },
          vel: { x: s.vel.x - c.vel.x, y: s.vel.y - c.vel.y },
        };
      }
      curId = nextBody;
      t = tr.ut;
      continue;
    }

    if (descent) {
      patches.push({ bodyId: curId, elements: el, startUt: t, endUt: descent.ut, end: descent.end, nextBodyId: null });
    } else {
      patches.push({ bodyId: curId, elements: el, startUt: t, endUt: Infinity, end: 'none', nextBodyId: null });
    }
    break;
  }
  return patches;
}
