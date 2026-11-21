import type { Blueprint, BlueprintPart, PartCatalogue, StarSystem, Vec2 } from '../../core/types';
import {
  blueprintMass,
  getPartDef,
  resourceMass,
  stageStats,
  subtreeIds,
  totalDeltaVVac,
  vesselBounds,
  type StageStats,
} from '../../core/vessel/massProps';
import { mismatchedJoins } from './model';

/**
 * The builder's readouts. All the rocket maths comes from massProps.ts (the same functions the
 * flight sim uses); this file only arranges it and decides on warnings.
 */

/** Where the per-stage figures are worked out: a body's surface, or vacuum. (S9) */
export interface ReadoutEnv {
  id: string;
  label: string;
  /** Surface gravity used for thrust-to-weight (m/s^2). */
  gravity: number;
  /** Ambient pressure (atm) for thrust and delta-v. */
  pressureAtm: number;
}

export interface StageRow {
  stage: number;
  /** Rocket-equation figures at sea level on the launch body (deltaVAtPressure, twr). */
  sl: StageStats;
  /** The same in vacuum (thrust-to-weight still against the launch body's surface gravity). */
  vac: StageStats;
  /** The same at the chosen readout environment (S9). */
  at: StageStats;
}

/** Thrust balance of one stage's burning engines (S9). */
export interface StageBalance {
  stage: number;
  /** Centre of mass at the start of the stage (vessel-local, full tanks assumed). */
  com: Vec2;
  /** Centre of thrust: thrust-weighted mean position of the engines burning in the stage. */
  cot: Vec2;
  /** Sideways distance (m) from the thrust line to the centre of mass. */
  offset: number;
  /** Vacuum thrust of those engines (N). */
  thrust: number;
}

export interface DesignReport {
  wetMass: number;
  dryMass: number;
  partCount: number;
  /** Height from the lowest to the highest point (m). */
  height: number;
  /** Centre of mass of the whole design, tanks full (vessel-local). Null when empty. */
  com: Vec2 | null;
  /** The environment the `at` figures are for. */
  env: ReadoutEnv;
  rows: StageRow[];
  /** Thrust balance for each stage that has engines burning. */
  balance: StageBalance[];
  totalDeltaVVac: number;
  totalDeltaVSL: number;
  /** Total delta-v at the chosen environment. */
  totalDeltaVAt: number;
  /** Launch is refused while there are errors. */
  errors: string[];
  warnings: string[];
}

/** A thrust line further than this (m) from the centre of mass gets a warning. */
export const OFF_AXIS_TOLERANCE = 0.05;

/** Surface gravity of the launch body (m/s^2). */
export function launchGravity(system: StarSystem): number {
  const body = system.bodies[system.launchSite.bodyId];
  return body.mu / (body.radius * body.radius);
}

/**
 * The readout choices: the launch body's surface first, then vacuum (against the launch body's
 * gravity), then every other body with a solid surface, in system order.
 */
export function readoutEnvironments(system: StarSystem): ReadoutEnv[] {
  const launchId = system.launchSite.bodyId;
  const surfaceEnv = (id: string): ReadoutEnv | null => {
    const b = system.bodies[id];
    if (!b || !b.terrain || b.kind === 'gas' || b.kind === 'star' || b.radius <= 0) return null;
    return { id: b.id, label: b.name, gravity: b.mu / (b.radius * b.radius), pressureAtm: b.atmosphere?.seaLevelPressure ?? 0 };
  };
  const out: ReadoutEnv[] = [];
  const home = surfaceEnv(launchId);
  if (home) out.push(home);
  out.push({ id: 'vacuum', label: 'Vacuum', gravity: launchGravity(system), pressureAtm: 0 });
  for (const id of Object.keys(system.bodies)) {
    if (id === launchId) continue;
    const env = surfaceEnv(id);
    if (env) out.push(env);
  }
  return out;
}

function fullMass(p: BlueprintPart, catalogue: PartCatalogue): number {
  const def = getPartDef(catalogue, p.defId);
  return def.dryMass + resourceMass(def.resources);
}

function centreOfMass(parts: readonly BlueprintPart[], catalogue: PartCatalogue): Vec2 | null {
  let m = 0;
  let x = 0;
  let y = 0;
  for (const p of parts) {
    const pm = fullMass(p, catalogue);
    m += pm;
    x += pm * p.pos.x;
    y += pm * p.pos.y;
  }
  return m > 0 ? { x: x / m, y: y / m } : null;
}

/**
 * For each stage in firing order: which engines are burning once its decouplers have fired, and
 * where their combined thrust line runs relative to the centre of mass (full tanks assumed).
 */
export function thrustBalance(bp: Blueprint, catalogue: PartCatalogue): StageBalance[] {
  let alive: BlueprintPart[] = [...bp.parts];
  const lit = new Set<string>();
  const lastStage = bp.parts.reduce((m, p) => Math.max(m, p.stage), -1);
  const out: StageBalance[] = [];
  for (let stage = 0; stage <= lastStage; stage++) {
    for (const p of [...alive]) {
      if (p.stage !== stage || p.parentId === null || !getPartDef(catalogue, p.defId).decoupler) continue;
      if (!alive.some((a) => a.id === p.id)) continue;
      const dropped = subtreeIds(alive, p.id);
      alive = alive.filter((a) => !dropped.has(a.id));
    }
    for (const p of alive) if (p.stage === stage && getPartDef(catalogue, p.defId).engine) lit.add(p.id);
    const engines = alive.filter((p) => lit.has(p.id));
    if (engines.length === 0) continue;
    let thrust = 0;
    let x = 0;
    let y = 0;
    for (const e of engines) {
      const t = getPartDef(catalogue, e.defId).engine!.thrustVac;
      thrust += t;
      x += t * e.pos.x;
      y += t * e.pos.y;
    }
    const com = centreOfMass(alive, catalogue)!;
    const cot = { x: x / thrust, y: y / thrust };
    out.push({ stage, com, cot, offset: cot.x - com.x, thrust });
  }
  return out;
}

export function designReport(
  bp: Blueprint | null,
  catalogue: PartCatalogue,
  system: StarSystem,
  envId?: string,
): DesignReport {
  const envs = readoutEnvironments(system);
  const env = envs.find((e) => e.id === envId) ?? envs[0];
  if (!bp) {
    return {
      wetMass: 0,
      dryMass: 0,
      partCount: 0,
      height: 0,
      com: null,
      env,
      rows: [],
      balance: [],
      totalDeltaVVac: 0,
      totalDeltaVSL: 0,
      totalDeltaVAt: 0,
      errors: ['No command part: start with a pod or probe core.'],
      warnings: [],
    };
  }
  const gravity = launchGravity(system);
  const sl = stageStats(bp, catalogue, { gravity, pressureAtm: 1 });
  const vac = stageStats(bp, catalogue, { gravity, pressureAtm: 0 });
  const at = stageStats(bp, catalogue, { gravity: env.gravity, pressureAtm: env.pressureAtm });
  const rows = sl.map((s, i) => ({ stage: s.stage, sl: s, vac: vac[i], at: at[i] }));
  const { wet, dry } = blueprintMass(bp, catalogue);
  const bounds = vesselBounds(bp.parts, catalogue);
  const balance = thrustBalance(bp, catalogue);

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
  for (const b of balance) {
    if (Math.abs(b.offset) > OFF_AXIS_TOLERANCE) {
      warnings.push(
        `Stage ${b.stage} thrust runs ${Math.abs(b.offset).toFixed(2)} m ${b.offset > 0 ? 'right' : 'left'} of the centre of mass: it will turn the rocket.`,
      );
    }
  }
  const mismatched = mismatchedJoins(bp.parts, catalogue);
  if (mismatched.length > 0) {
    warnings.push(
      `${mismatched.length} stack join${mismatched.length > 1 ? 's' : ''} between different sizes (an older design). New joins need an adapter.`,
    );
  }

  return {
    wetMass: wet,
    dryMass: dry,
    partCount: bp.parts.length,
    height: bp.parts.length ? bounds.maxY - bounds.minY : 0,
    com: centreOfMass(bp.parts, catalogue),
    env,
    rows,
    balance,
    totalDeltaVVac: totalDeltaVVac(sl),
    totalDeltaVSL: sl.reduce((sum, s) => sum + s.deltaVAtPressure, 0),
    totalDeltaVAt: at.reduce((sum, s) => sum + s.deltaVAtPressure, 0),
    errors,
    warnings,
  };
}
