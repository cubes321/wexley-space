import { createScene as createBuilderScene } from '../scenes/builder';
import { createScene as createFlightScene } from '../scenes/flight';
import { createScene as createMapScene } from '../scenes/map';
import { createScene as createTrackingScene } from '../scenes/tracking';
import { createScene as createMissionsScene } from '../career/scenes/missions';
import { createScene as createResearchScene } from '../career/scenes/research';
import { createScene as createStaffScene } from '../career/scenes/staff';
import { createHubScene } from './hubScene';
import type { Scene, SceneName } from './scene';
import { createStartScene } from './startScene';

/** Scene registry. Each scene folder exports `createScene()` from its index.ts. */
export const SCENES: Record<SceneName, () => Scene> = {
  start: createStartScene,
  hub: createHubScene,
  builder: createBuilderScene,
  flight: createFlightScene,
  map: createMapScene,
  tracking: createTrackingScene,
  missions: createMissionsScene,
  research: createResearchScene,
  staff: createStaffScene,
};
