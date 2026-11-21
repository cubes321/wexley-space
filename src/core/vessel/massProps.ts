import type {
  Blueprint,
  BlueprintPart,
  EngineSpec,
  PartCatalogue,
  PartDef,
  PartState,
  Propellant,
  Resources,
  Vec2,
} from '../types';
import { G0 } from '../types';

/**
 * Mass, centre of mass, and rocket-equation estimates. Written by Session 0 and NOT edited
 * during Wave 1: flight physics (S2) and the builder readouts (S4) both import it, so that
 * the numbers the player sees in the builder are the numbers the sim uses.
 */

export const PROPELLANTS: Propellant[] = ['liquid', 'solid'];

export function getPartDef(catalogue: PartCatalogue, defId: string): PartDef {
  const def = catalogue[defId];
  if (!def) throw new Error(`Unknown part definition: ${defId}`);
  return def;
}

export function resourceMass(resources: Resources): number {
  return (resources.liquid ?? 0) + (resources.solid ?? 0);
}

// --- Engines -----------------------------------------------------------------------------------

/** Specific impulse (s) at an ambient pressure in atmospheres. Never below 0. */
export function engineIsp(engine: EngineSpec, pressureAtm: number): number {
  const p = Math.max(pressureAtm, 0);
  return Math.max(engine.ispVac + (engine.ispSL - engine.ispVac) * p, 0);
}

/** Full-throttle thrust (N) at an ambient pressure in atmospheres. */
export function engineThrust(engine: EngineSpec, pressureAtm: number): number {
  return (engine.thrustVac * engineIsp(engine, pressureAtm)) / engine.ispVac;
}

/** Full-throttle propellant flow (kg/s). Independent of pressure. */
export function engineMassFlow(engine: EngineSpec): number {
  return engine.thrustVac / (engine.ispVac * G0);
}

// --- Mass properties -----------------------------------------------------------------------------

export interface MassProps {
  /** Total mass (kg). */
  mass: number;
  /** Centre of mass in the vessel-local frame (m). */
  com: Vec2;
  /** Moment of inertia about the centre of mass (kg*m^2). */
  inertia: number;
}

type MassPart = Pick<PartState, 'defId' | 'pos' | 'resources'>;

/** Mass properties of a set of parts. Each part is treated as a uniform rectangle. */
export function vesselMassProps(parts: readonly MassPart[], catalogue: PartCatalogue): MassProps {
  let mass = 0;
  let mx = 0;
  let my = 0;
  for (const p of parts) {
    const m = getPartDef(catalogue, p.defId).dryMass + resourceMass(p.resources);
    mass += m;
    mx += m * p.pos.x;
    my += m * p.pos.y;
  }
  if (mass === 0) return { mass: 0, com: { x: 0, y: 0 }, inertia: 0 };
  const com = { x: mx / mass, y: my / mass };
  let inertia = 0;
  for (const p of parts) {
    const def = getPartDef(catalogue, p.defId);
    const m = def.dryMass + resourceMass(p.resources);
    const dx = p.pos.x - com.x;
    const dy = p.pos.y - com.y;
    inertia += m * (dx * dx + dy * dy) + (m * (def.size.w * def.size.w + def.size.h * def.size.h)) / 12;
  }
  return { mass, com, inertia };
}

/** Local-frame bounding box of a set of parts. */
export function vesselBounds(
  parts: readonly Pick<PartState, 'defId' | 'pos'>[],
  catalogue: PartCatalogue,
): { minX: number; maxX: number; minY: number; maxY: number } {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of parts) {
    const { w, h } = getPartDef(catalogue, p.defId).size;
    minX = Math.min(minX, p.pos.x - w / 2);
    maxX = Math.max(maxX, p.pos.x + w / 2);
    minY = Math.min(minY, p.pos.y - h / 2);
    maxY = Math.max(maxY, p.pos.y + h / 2);
  }
  return { minX, maxX, minY, maxY };
}

export function blueprintMass(bp: Blueprint, catalogue: PartCatalogue): { wet: number; dry: number } {
  let wet = 0;
  let dry = 0;
  for (const p of bp.parts) {
    const def = getPartDef(catalogue, p.defId);
    dry += def.dryMass;
    wet += def.dryMass + resourceMass(def.resources);
  }
  return { wet, dry };
}

// --- Part-tree helpers (shared rules; see docs/CONTRACTS.md) --------------------------------------

type TreePart = Pick<BlueprintPart, 'id' | 'defId' | 'parentId'>;

/** Ids of `rootId` and everything attached below it in the part tree. */
export function subtreeIds(parts: readonly TreePart[], rootId: string): Set<string> {
  const children = new Map<string, string[]>();
  for (const p of parts) {
    if (p.parentId !== null) {
      const list = children.get(p.parentId);
      if (list) list.push(p.id);
      else children.set(p.parentId, [p.id]);
    }
  }
  const out = new Set<string>();
  const queue = [rootId];
  while (queue.length) {
    const id = queue.pop()!;
    if (out.has(id)) continue;
    out.add(id);
    for (const c of children.get(id) ?? []) queue.push(c);
  }
  return out;
}

/**
 * THE FUEL RULE: an engine can draw propellant from any part reachable through parent/child
 * links without passing through a decoupler. Solid motors only ever burn their own propellant.
 * Returns the ids of the parts this engine may drain (may include the engine part itself).
 */
export function fuelSourceIds(
  parts: readonly TreePart[],
  catalogue: PartCatalogue,
  enginePartId: string,
): string[] {
  const byId = new Map(parts.map((p) => [p.id, p]));
  const engine = byId.get(enginePartId);
  if (!engine) return [];
  const spec = getPartDef(catalogue, engine.defId).engine;
  if (!spec) return [];
  if (spec.propellant === 'solid') return [enginePartId];

  const neighbours = new Map<string, string[]>();
  const link = (a: string, b: string) => {
    const list = neighbours.get(a);
    if (list) list.push(b);
    else neighbours.set(a, [b]);
  };
  for (const p of parts) {
    if (p.parentId !== null && byId.has(p.parentId)) {
      link(p.id, p.parentId);
      link(p.parentId, p.id);
    }
  }
  const seen = new Set<string>([enginePartId]);
  const queue = [enginePartId];
  while (queue.length) {
    const id = queue.pop()!;
    for (const n of neighbours.get(id) ?? []) {
      if (seen.has(n)) continue;
      // Decouplers block fuel flow: do not enter them.
      if (getPartDef(catalogue, byId.get(n)!.defId).decoupler) continue;
      seen.add(n);
      queue.push(n);
    }
  }
  return [...seen];
}

// --- Rocket-equation staging estimate ---------------------------------------------------------------

export interface StageStats {
  stage: number;
  /** Mass at the start of this stage's burn, after its decouplers have fired (kg). */
  startMass: number;
  /** Mass when this stage's reachable propellant is exhausted (kg). */
  endMass: number;
  propellant: number;
  /** Combined full-throttle thrust of this stage's burning engines (N). */
  thrustVac: number;
  /** Thrust at the ambient pressure given in the options (N). */
  thrustAtPressure: number;
  /** Delta-v in vacuum (m/s). */
  deltaVVac: number;
  /** Delta-v if the whole burn happened at the ambient pressure given in the options (m/s). */
  deltaVAtPressure: number;
  /** Thrust-to-weight at ignition, at the given pressure and surface gravity. */
  twr: number;
  /** Full-throttle burn time (s). */
  burnTime: number;
}

export interface StageStatsOptions {
  /** Surface gravity for thrust-to-weight (m/s^2). Default: G0. */
  gravity?: number;
  /** Ambient pressure (atm) for thrustAtPressure, deltaVAtPressure and twr. Default: 1. */
  pressureAtm?: number;
}

/** Below this many kg a part's propellant counts as gone in the estimate. */
const EST_EMPTY = 1e-9;

/** Parts that the decouplers of the first stage after `stage` that drops anything will drop. */
function nextDropSet(alive: readonly BlueprintPart[], catalogue: PartCatalogue, stage: number, lastStage: number): Set<string> {
  for (let s = stage + 1; s <= lastStage; s++) {
    const dropped = new Set<string>();
    for (const p of alive) {
      if (p.stage !== s || p.parentId === null || !getPartDef(catalogue, p.defId).decoupler) continue;
      for (const id of subtreeIds(alive, p.id)) dropped.add(id);
    }
    if (dropped.size > 0) return dropped;
  }
  return new Set();
}

/**
 * Walk a blueprint's stages in firing order (ascending) and estimate each stage's delta-v.
 *
 * Rules (identical to the flight sim's):
 *  - A decoupler firing drops the decoupler and everything below it in the part tree.
 *  - Engines ignite in their stage and keep burning in later stages while they have propellant.
 *  - Fuel sources follow fuelSourceIds(); engines sharing tanks drain them together.
 *
 * Within a stage the burn is split into constant-thrust segments, each ending when one group of
 * engines (those sharing one pool of propellant) runs dry. The stage ends when nothing the next
 * decoupling stage will drop is still burning or being drained (the player stages then), or, if
 * no later stage drops anything, when every engine is dry. So a core lit with solid boosters
 * shows the boosters' burn in its own stage and the core's remaining propellant after they go.
 * (S9; replaces the Wave 1 "everything burns out together" simplification.)
 */
export function stageStats(
  bp: Blueprint,
  catalogue: PartCatalogue,
  opts: StageStatsOptions = {},
): StageStats[] {
  const gravity = opts.gravity ?? G0;
  const pressure = opts.pressureAtm ?? 1;

  let alive: BlueprintPart[] = [...bp.parts];
  const fuel = new Map<string, Resources>(
    bp.parts.map((p) => [p.id, { ...getPartDef(catalogue, p.defId).resources }]),
  );
  const burning = new Set<string>();
  const lastStage = bp.parts.reduce((m, p) => Math.max(m, p.stage), -1);
  const out: StageStats[] = [];

  const massNow = () =>
    alive.reduce(
      (m, p) => m + getPartDef(catalogue, p.defId).dryMass + resourceMass(fuel.get(p.id) ?? {}),
      0,
    );
  const held = (id: string, kind: Propellant) => fuel.get(id)?.[kind] ?? 0;

  for (let stage = 0; stage <= lastStage; stage++) {
    // 1. Decouplers fire.
    for (const p of [...alive]) {
      if (p.stage !== stage || !getPartDef(catalogue, p.defId).decoupler) continue;
      if (!alive.some((a) => a.id === p.id)) continue; // already dropped by another decoupler
      const dropped = subtreeIds(alive, p.id);
      alive = alive.filter((a) => !dropped.has(a.id));
      for (const id of dropped) burning.delete(id);
    }
    // 2. Engines ignite.
    for (const p of alive) {
      if (p.stage === stage && getPartDef(catalogue, p.defId).engine) burning.add(p.id);
    }
    // 3. Burn, segment by segment, until the next drop has nothing left to give.
    const dropNext = nextDropSet(alive, catalogue, stage, lastStage);
    const startMass = massNow();
    let thrustVac = 0;
    let thrustAtPressure = 0;
    let propellant = 0;
    let burnTime = 0;
    let deltaVVac = 0;
    let deltaVAtPressure = 0;
    for (let segment = 0; segment < 64; segment++) {
      // Group burning engines by the pool of propellant they draw on.
      const pools = new Map<string, { kind: Propellant; sources: string[]; flow: number; thrustVac: number; thrustP: number }>();
      let relevant = dropNext.size === 0;
      for (const id of burning) {
        const part = alive.find((a) => a.id === id)!;
        const spec = getPartDef(catalogue, part.defId).engine!;
        const sources = fuelSourceIds(alive, catalogue, id)
          .filter((sid) => held(sid, spec.propellant) > EST_EMPTY)
          .sort();
        if (sources.length === 0) continue;
        if (dropNext.has(id) || sources.some((sid) => dropNext.has(sid))) relevant = true;
        const key = `${spec.propellant}:${sources.join(',')}`;
        const pool = pools.get(key) ?? { kind: spec.propellant, sources, flow: 0, thrustVac: 0, thrustP: 0 };
        pool.flow += engineMassFlow(spec);
        pool.thrustVac += spec.thrustVac;
        pool.thrustP += engineThrust(spec, pressure);
        pools.set(key, pool);
      }
      if (pools.size === 0 || !relevant) break;

      let dt = Infinity;
      let flow = 0;
      let segThrustVac = 0;
      let segThrustP = 0;
      for (const pool of pools.values()) {
        const amount = pool.sources.reduce((s, sid) => s + held(sid, pool.kind), 0);
        dt = Math.min(dt, amount / pool.flow);
        flow += pool.flow;
        segThrustVac += pool.thrustVac;
        segThrustP += pool.thrustP;
      }
      if (segment === 0) {
        thrustVac = segThrustVac;
        thrustAtPressure = segThrustP;
      }
      const m0 = massNow();
      for (const pool of pools.values()) {
        const amount = pool.sources.reduce((s, sid) => s + held(sid, pool.kind), 0);
        const keep = Math.max(1 - (pool.flow * dt) / amount, 0);
        for (const sid of pool.sources) {
          const res = fuel.get(sid)!;
          const left = (res[pool.kind] ?? 0) * keep;
          res[pool.kind] = left > EST_EMPTY ? left : 0;
        }
      }
      const m1 = massNow();
      const ratio = m1 > 0 && m0 > m1 ? Math.log(m0 / m1) : 0;
      deltaVVac += (segThrustVac / flow) * ratio;
      deltaVAtPressure += (segThrustP / flow) * ratio;
      propellant += m0 - m1;
      burnTime += dt;
    }
    out.push({
      stage,
      startMass,
      endMass: startMass - propellant,
      propellant,
      thrustVac,
      thrustAtPressure,
      deltaVVac,
      deltaVAtPressure,
      twr: startMass > 0 ? thrustAtPressure / (startMass * gravity) : 0,
      burnTime,
    });
  }
  return out;
}

export function totalDeltaVVac(stats: readonly StageStats[]): number {
  return stats.reduce((sum, s) => sum + s.deltaVVac, 0);
}
