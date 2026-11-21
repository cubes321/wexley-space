import type { BodyDef, BodyId, StarSystem, StateVector, TrajectoryPatch } from '../types';
import { terrainClearanceAltitude } from '../bodies/surface';
import { elementsToState, orbitPeriod, stateToElements } from './conic';
import { bodyStateAt } from './frames';
import { descentTime, nextSoiTransition } from './soi';

/**
 * How far ahead a closed orbit is searched for encounters before it is declared 'none'.
 * One revolution: encounters on later revolutions show up once the vessel gets there.
 */
export const CLOSED_ORBIT_SEARCH_REVOLUTIONS = 1;

/**
 * The radius at which a patch around `body` ends by descending, and why.
 * - Body with air: the top of the atmosphere ('atmosphere').
 * - Airless body: radius + terrainClearanceAltitude ('impact').
 * - If the start point is already below that floor (a vessel still climbing out of the air,
 *   or skimming low terrain), the floor is the datum radius instead ('impact'), so an ascent
 *   shows its whole ballistic arc rather than an immediate end.
 */
function descentFloor(body: BodyDef, rNow: number): { r: number; end: 'impact' | 'atmosphere' } {
  const floor = body.atmosphere
    ? { r: body.radius + body.atmosphere.height, end: 'atmosphere' as const }
    : { r: body.radius + terrainClearanceAltitude(body), end: 'impact' as const };
  if (rNow < floor.r) return { r: body.radius, end: 'impact' };
  return floor;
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
    const floor = descentFloor(body, Math.hypot(cur.pos.x, cur.pos.y));
    const floorUt = descentTime(el, body.mu, floor.r, t);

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

    if (Number.isFinite(floorUt)) {
      patches.push({ bodyId: curId, elements: el, startUt: t, endUt: floorUt, end: floor.end, nextBodyId: null });
    } else {
      patches.push({ bodyId: curId, elements: el, startUt: t, endUt: Infinity, end: 'none', nextBodyId: null });
    }
    break;
  }
  return patches;
}
