import type { Blueprint, BlueprintPart, PartCatalogue, VesselId, VesselState } from '../types';
import { getPartDef } from './massProps';

/**
 * The stage a landing leg left at -1 (blueprints saved before legs could be staged, Wave 3)
 * deploys in, following the builder's default: with the last parachutes, or, with no staged
 * parachute, in a stage of its own after everything else.
 */
export function defaultLegStage(parts: readonly BlueprintPart[], catalogue: PartCatalogue): number {
  let lastChute = -1;
  let last = -1;
  for (const p of parts) {
    if (p.stage < 0) continue;
    last = Math.max(last, p.stage);
    if (getPartDef(catalogue, p.defId).parachute) lastChute = Math.max(lastChute, p.stage);
  }
  return lastChute >= 0 ? lastChute : last + 1;
}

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
  const isLeg = (p: BlueprintPart) => !!getPartDef(catalogue, p.defId).landingLeg;
  const legStage = bp.parts.some((p) => p.stage < 0 && isLeg(p)) ? defaultLegStage(bp.parts, catalogue) : -1;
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
      stage: p.stage < 0 && isLeg(p) ? legStage : p.stage,
      resources: { ...getPartDef(catalogue, p.defId).resources },
      active: false,
    })),
    orbit: null,
    landedSurfaceAngle: null,
    launchUt: 0,
  };
}
