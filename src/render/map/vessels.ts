import type { StarSystem, StateVector, VesselState, WorldState } from '../../core/types';
import { elementsToState } from '../../core/orbit';

/**
 * Reading vessels defensively. The world is being reworked (S5) while the map is built, so the
 * map never assumes more than the types promise:
 * - a vessel on rails with orbit elements is placed from those elements at `ut` (pos/vel may
 *   only be refreshed when it leaves the rails);
 * - otherwise pos/vel are used as they are.
 */
export function vesselStateNow(v: VesselState, system: StarSystem, ut: number): StateVector {
  const body = system.bodies[v.parentBodyId];
  if (v.situation === 'rails' && v.orbit && body) {
    const s = elementsToState(v.orbit, body.mu, ut);
    if (Number.isFinite(s.pos.x) && Number.isFinite(s.pos.y)) return s;
  }
  return { pos: { x: v.pos.x, y: v.pos.y }, vel: { x: v.vel.x, y: v.vel.y } };
}

/** The active vessel, looked up by id (never hold vessel references across frames). */
export function activeVesselOf(state: WorldState): VesselState | null {
  if (state.activeVesselId === null) return null;
  return state.vessels.find((v) => v.id === state.activeVesselId) ?? null;
}
