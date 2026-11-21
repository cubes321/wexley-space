import type { Blueprint, PartCatalogue, StarSystem } from '../../core/types';
import { blueprintMass, getPartDef, stageStats, totalDeltaVVac, type StageStats } from '../../core/vessel/massProps';

/**
 * The builder's readouts. All the rocket maths comes from massProps.ts (the same functions the
 * flight sim uses); this file only arranges it and decides on warnings.
 */

export interface StageRow {
  stage: number;
  /** Rocket-equation figures at sea level on the launch body (deltaVAtPressure, twr). */
  sl: StageStats;
  /** The same in vacuum (thrust-to-weight still against the launch body's surface gravity). */
  vac: StageStats;
}

export interface DesignReport {
  wetMass: number;
  dryMass: number;
  partCount: number;
  rows: StageRow[];
  totalDeltaVVac: number;
  totalDeltaVSL: number;
  /** Launch is refused while there are errors. */
  errors: string[];
  warnings: string[];
}

/** Surface gravity of the launch body (m/s^2). */
export function launchGravity(system: StarSystem): number {
  const body = system.bodies[system.launchSite.bodyId];
  return body.mu / (body.radius * body.radius);
}

export function designReport(bp: Blueprint | null, catalogue: PartCatalogue, system: StarSystem): DesignReport {
  if (!bp) {
    return {
      wetMass: 0,
      dryMass: 0,
      partCount: 0,
      rows: [],
      totalDeltaVVac: 0,
      totalDeltaVSL: 0,
      errors: ['No command part: start with a pod or probe core.'],
      warnings: [],
    };
  }
  const gravity = launchGravity(system);
  const sl = stageStats(bp, catalogue, { gravity, pressureAtm: 1 });
  const vac = stageStats(bp, catalogue, { gravity, pressureAtm: 0 });
  const rows = sl.map((s, i) => ({ stage: s.stage, sl: s, vac: vac[i] }));
  const { wet, dry } = blueprintMass(bp, catalogue);

  const errors: string[] = [];
  const warnings: string[] = [];
  const defs = bp.parts.map((p) => getPartDef(catalogue, p.defId));
  const root = bp.parts.find((p) => p.id === bp.rootId);
  if (!root || getPartDef(catalogue, root.defId).category !== 'command') {
    errors.push('No command part: start with a pod or probe core.');
  }
  if (!defs.some((d) => d.engine)) warnings.push('No engines. The board expects movement.');
  else if (!sl[0] || sl[0].twr < 1) {
    warnings.push(`Stage 0 thrust-to-weight is ${(sl[0]?.twr ?? 0).toFixed(2)}: below 1, it will not leave the pad.`);
  }
  if (!defs.some((d) => d.parachute)) warnings.push('No parachute: the return is not part of this plan.');

  return {
    wetMass: wet,
    dryMass: dry,
    partCount: bp.parts.length,
    rows,
    totalDeltaVVac: totalDeltaVVac(sl),
    totalDeltaVSL: sl.reduce((sum, s) => sum + s.deltaVAtPressure, 0),
    errors,
    warnings,
  };
}
