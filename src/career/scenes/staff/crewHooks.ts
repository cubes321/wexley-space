import type { Blueprint, PartCatalogue, SimEvent, VesselId, WorldState } from '../../../core/types';
import * as crew from '../../crew';
import type { CareerContext, CareerNotice, CareerState } from '../../types';

/**
 * The crew calls the app needs that `src/career/index.ts` (frozen in Wave 4b) does not export yet
 * (S15). Kept in one place so they can move into `index.ts` at the merge; see the S15 report.
 *
 * - `observe`: belongs in `index.observe` beside `observeScience` (it follows crewed vessels so
 *   service records know what each flight reached). Idempotent: calling it twice a frame is safe.
 * - `seatsNeeded`: lets the app decide whether to show the crew picker at launch.
 * - `standDown`: crew walk off a vessel scrapped on the home world (the pad prompt's "scrap",
 *   launch-site clearing) instead of being lost with it.
 * - `choose`: the crew picker's choice for the next launch (used by `CrewPicker`).
 */
export const crewHooks = {
  observe(career: CareerState, state: WorldState, events: readonly SimEvent[], ctx: CareerContext): void {
    crew.observeCrew(career, state, events, ctx);
  },
  seatsNeeded(bp: Blueprint, catalogue: PartCatalogue): number {
    return crew.seatsNeeded(bp.parts, catalogue);
  },
  standDown(career: CareerState, vesselId: VesselId): CareerNotice[] {
    return crew.standDownCrew(career, vesselId);
  },
  choose(career: CareerState, ids: readonly string[]) {
    return crew.chooseCrew(career, ids);
  },
};
