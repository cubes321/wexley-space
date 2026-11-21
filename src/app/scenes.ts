import { createScene as createBuilderScene } from '../scenes/builder';
import { createScene as createFlightScene } from '../scenes/flight';
import { createScene as createMapScene } from '../scenes/map';
import { createScene as createTrackingScene } from '../scenes/tracking';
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
};
