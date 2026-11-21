import type { Blueprint, PartCatalogue, VesselId, VesselState } from '../types';
import { getPartDef } from './massProps';

/**
 * Turn a builder Blueprint into a live vessel with full tanks. Position, velocity, attitude and
 * situation are left at placeholder values: the caller (World.spawnOnPad, fixtures) sets them.
 *
 * Written by Session 0. S2 owns it from Wave 1 and may extend it.
 */
export function vesselFromBlueprint(
  bp: Blueprint,
  catalogue: PartCatalogue,
  id: VesselId,
): VesselState {
  if (!bp.parts.some((p) => p.id === bp.rootId)) {
    throw new Error(`Blueprint "${bp.name}" has no root part ${bp.rootId}`);
  }
  return {
    id,
    name: bp.name,
    parentBodyId: '',
    situation: 'landed',
    pos: { x: 0, y: 0 },
    vel: { x: 0, y: 0 },
    angle: 0,
    angVel: 0,
    throttle: 0,
    sasMode: 'off',
    sasTarget: 0,
    nextStage: 0,
    rootPartId: bp.rootId,
    parts: bp.parts.map((p) => ({
      id: p.id,
      defId: p.defId,
      parentId: p.parentId,
      pos: { x: p.pos.x, y: p.pos.y },
      flip: p.flip,
      stage: p.stage,
      resources: { ...getPartDef(catalogue, p.defId).resources },
      active: false,
    })),
    orbit: null,
    landedSurfaceAngle: null,
    launchUt: 0,
  };
}
