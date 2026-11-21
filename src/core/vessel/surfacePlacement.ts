import type { PartCatalogue, StarSystem, VesselState } from '../types';
import { bodyRotationAngle, surfacePoint, terrainHeight } from '../bodies/surface';
import { contactMinY } from './legs';
import { vesselMassProps } from './massProps';

/**
 * Stand a vessel upright on the terrain at a body-fixed surface angle: sets parent body,
 * position, velocity (co-rotating), attitude and the landed fields. Mutates `vessel`.
 * (Written by Session 0 in world.ts; moved here by S2 and re-exported from world.ts unchanged.)
 */
export function placeOnSurface(
  vessel: VesselState,
  system: StarSystem,
  catalogue: PartCatalogue,
  bodyId: string,
  surfaceAngle: number,
  ut: number,
): void {
  const body = system.bodies[bodyId];
  if (!body) throw new Error(`Unknown body: ${bodyId}`);
  const { com } = vesselMassProps(vessel.parts, catalogue);
  // The lowest point of the vessel (a deployed leg's foot, say) rests on the terrain; the centre
  // of mass sits above it.
  const minY = contactMinY(vessel.parts, catalogue);
  const comHeight = terrainHeight(body, surfaceAngle) + (com.y - minY);
  const sv = surfacePoint(body, surfaceAngle, ut, comHeight);
  vessel.parentBodyId = bodyId;
  vessel.situation = 'landed';
  vessel.pos = sv.pos;
  vessel.vel = sv.vel;
  vessel.angle = surfaceAngle + bodyRotationAngle(body, ut) - Math.PI / 2;
  vessel.angVel = 0;
  vessel.orbit = null;
  vessel.landedSurfaceAngle = surfaceAngle;
}
