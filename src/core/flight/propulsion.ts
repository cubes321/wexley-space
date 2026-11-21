import type { EngineSpec, PartCatalogue, PartState, SimEvent, VesselState } from '../types';
import { engineMassFlow, engineThrust, fuelSourceIds, getPartDef } from '../vessel/massProps';

/**
 * Engines (S2): thrust and the fuel rule.
 *
 * An active engine with propellant produces `engineThrust(spec, pressure) * throttle` (solid
 * motors ignore the throttle) and drains `engineMassFlow(spec) * throttle` kg/s from the parts
 * `fuelSourceIds` allows, split in proportion to what each holds. If less than a full step's
 * worth is left, thrust is scaled by the fraction actually burnt. `engineFlameout` is emitted on
 * the step an engine goes from having fuel to having none (and by staging, when an engine is
 * ignited dry), so it fires once without any remembered flag.
 */

export interface EngineBurn {
  part: PartState;
  spec: EngineSpec;
  /** Thrust this step (N), already scaled by throttle and fuel availability. */
  thrust: number;
}

/** Below this many kg a tank counts as empty (guards against float dust). */
const EMPTY = 1e-9;

function effectiveThrottle(v: VesselState, spec: EngineSpec): number {
  return spec.throttleable ? v.throttle : 1;
}

function sourcesOf(v: VesselState, catalogue: PartCatalogue, enginePartId: string): PartState[] {
  const ids = new Set(fuelSourceIds(v.parts, catalogue, enginePartId));
  return v.parts.filter((p) => ids.has(p.id));
}

function propellantIn(parts: readonly PartState[], spec: EngineSpec): number {
  let total = 0;
  for (const p of parts) total += p.resources[spec.propellant] ?? 0;
  return total;
}

/** Active engines on a vessel, in part order. */
export function activeEngines(v: VesselState, catalogue: PartCatalogue): { part: PartState; spec: EngineSpec }[] {
  const out: { part: PartState; spec: EngineSpec }[] = [];
  for (const part of v.parts) {
    if (!part.active) continue;
    const spec = getPartDef(catalogue, part.defId).engine;
    if (spec) out.push({ part, spec });
  }
  return out;
}

/**
 * `PartState.burning` (S9): every engine part says whether it produced thrust in the last step.
 * Cleared here at the start of each burn, set again for the engines that push.
 */
export function clearBurning(v: VesselState, catalogue: PartCatalogue): void {
  for (const part of v.parts) {
    if (part.burning || (part.burning === undefined && getPartDef(catalogue, part.defId).engine)) part.burning = false;
  }
}

/**
 * Thrust the active engines would produce right now (no fuel is used). For lift-off checks.
 */
export function peekThrust(v: VesselState, catalogue: PartCatalogue, pressureAtm: number): EngineBurn[] {
  const out: EngineBurn[] = [];
  for (const { part, spec } of activeEngines(v, catalogue)) {
    const throttle = effectiveThrottle(v, spec);
    if (throttle <= 0) continue;
    if (propellantIn(sourcesOf(v, catalogue, part.id), spec) <= EMPTY) continue;
    out.push({ part, spec, thrust: engineThrust(spec, pressureAtm) * throttle });
  }
  return out;
}

/**
 * Run every active engine for `dt` seconds: drain propellant and return the thrust each one
 * produced. Engines are served in part order, so when two share a tank that runs dry mid-step
 * the first one gets what is left.
 */
export function burnEngines(
  v: VesselState,
  catalogue: PartCatalogue,
  pressureAtm: number,
  dt: number,
  ut: number,
  events: SimEvent[],
): EngineBurn[] {
  clearBurning(v, catalogue);
  const engines = activeEngines(v, catalogue);
  if (engines.length === 0) return [];

  // Snapshot "had fuel" before anyone drains, so engines sharing a tank all report flameout.
  const plans = engines.map(({ part, spec }) => {
    const sources = sourcesOf(v, catalogue, part.id);
    return { part, spec, sources, hadFuel: propellantIn(sources, spec) > EMPTY };
  });

  const out: EngineBurn[] = [];
  for (const { part, spec, sources, hadFuel } of plans) {
    if (!hadFuel) continue;
    const throttle = effectiveThrottle(v, spec);
    if (throttle <= 0) continue;
    const kind = spec.propellant;
    const available = propellantIn(sources, spec);
    const demand = engineMassFlow(spec) * throttle * dt;
    let fraction = 1;
    if (available <= demand) {
      fraction = available > 0 ? available / demand : 0;
      for (const s of sources) if (s.resources[kind] !== undefined) s.resources[kind] = 0;
    } else {
      // Proportional split: every source keeps the same fraction of what it held.
      const keep = 1 - demand / available;
      for (const s of sources) {
        const held = s.resources[kind];
        if (held === undefined || held <= 0) continue;
        const left = held * keep;
        s.resources[kind] = left > EMPTY ? left : 0;
      }
    }
    if (fraction > 0) {
      out.push({ part, spec, thrust: engineThrust(spec, pressureAtm) * throttle * fraction });
      part.burning = true;
    }
  }

  for (const { part, spec, sources, hadFuel } of plans) {
    if (hadFuel && propellantIn(sources, spec) <= EMPTY) {
      events.push({ type: 'engineFlameout', ut, vesselId: v.id, partId: part.id });
      // It pushed for part of this step, but it is out now: it must not show as firing.
      part.burning = false;
    }
  }
  return out;
}
