import { inAtmosphere } from '../../core/bodies/atmosphere';
import { altitudeAt, heightAboveTerrain, surfaceVelocityAt } from '../../core/bodies/surface';
import type {
  BodyDef,
  PartCatalogue,
  PartCategory,
  Propellant,
  SasMode,
  Situation,
  StarSystem,
  VesselState,
  WarpToKind,
  WorldState,
} from '../../core/types';
import { WARP_RATES } from '../../core/types';
import { aeroLoads } from '../../core/flight/aerothermal';
import { fuelSourceIds, getPartDef, vesselMassProps } from '../../core/vessel/massProps';
import { resolveWarpTo } from '../../core/world';
import {
  apoapsisRadius,
  nodeBurnVector,
  nodeBurnVectorAhead,
  nodeTiming,
  periapsisRadius,
  predictPatches,
  stateToElements,
  timeToApoapsis,
  timeToPeriapsis,
  vesselPropulsion,
} from '../../core/orbit';

/**
 * Everything the flight HUD shows, derived from the world state in one pure function so it can
 * be unit-tested against the fixtures. The HUD never reads the world directly.
 */

export interface StageItem {
  defId: string;
  name: string;
  category: PartCategory;
  count: number;
}

export interface StageRow {
  stage: number;
  items: StageItem[];
  /** The stage that pressing Space fires next. */
  next: boolean;
}

export interface PropellantRow {
  /** Stage whose engines draw on this propellant. */
  stage: number;
  propellant: Propellant;
  amount: number;
  capacity: number;
  /** Any of this stage's engines ignited (burning or ready to burn). */
  lit: boolean;
}

export type VelocityFrame = 'surface' | 'orbit';

export interface HudData {
  vesselName: string;
  bodyName: string;
  situation: Situation;
  /** Altitude above the datum ("sea level"), m. */
  altitude: number;
  /** Lowest point of the vessel above the terrain, m. */
  radarAltitude: number;
  verticalSpeed: number;
  surfaceSpeed: number;
  orbitalSpeed: number;
  /** Apoapsis / periapsis altitudes above the datum (m); apoapsis null if not bound. */
  apoapsis: number | null;
  periapsis: number;
  throttle: number;
  sasMode: SasMode;
  missionTime: number;
  warpRate: number;
  mass: number;
  stages: StageRow[];
  propellant: PropellantRow[];
  /** Which velocity the attitude dial's prograde marker uses. */
  velocityFrame: VelocityFrame;
  /** The next manoeuvre node, if any (S7). */
  node: HudNode | null;
  /** Whatever comes next along the path (apsis, node, SOI change, atmosphere, impact), or null. */
  next: HudNextEvent | null;
  /** Inside an atmosphere right now (the aero readouts only mean something here). */
  inAir: boolean;
  /** Dynamic pressure "Q" (Pa). */
  dynamicPressure: number;
  /** Estimated nose skin temperature (K). Display only: heat does not damage anything yet. */
  skinTemp: number;
  /** Highest warp index there is (for the on-screen warp buttons). */
  maxWarpIndex: number;
  warpIndex: number;
  /** Which warp-to buttons work now, and which one is warping. */
  warpTo: WarpToOffer;
}

export type NextEventKind = 'apoapsis' | 'periapsis' | 'node' | 'encounter' | 'escape' | 'atmosphere' | 'impact';

/** The next thing to happen along the vessel's path, as the HUD shows it. */
export interface HudNextEvent {
  kind: NextEventKind;
  /** "Apoapsis", "Pip encounter", "Atmosphere entry", ... */
  label: string;
  /** Seconds from now. */
  timeTo: number;
}

/** Below this eccentricity the apsides are arbitrary points on a round orbit: no time to them. */
const ROUND_ORBIT_E = 1e-3;
/** An apsis less than this (s) away is where the vessel is now (just after a burn): the next one counts. */
const AT_APSIS = 0.5;

/**
 * The soonest of: the next apoapsis or periapsis, the next manoeuvre node, the next sphere-of-
 * influence change, atmosphere entry or impact (the last three from the same one-patch prediction
 * the map draws). Null when landed or when nothing is ahead (a round orbit with no node). Inside
 * an atmosphere the impact time is left out: it ignores drag, and a parachute makes it nonsense.
 */
export function nextEvent(v: VesselState, body: BodyDef, system: StarSystem, ut: number): HudNextEvent | null {
  if (v.situation === 'landed') return null;
  const sv = { pos: v.pos, vel: v.vel };
  const el = v.situation === 'rails' && v.orbit ? v.orbit : stateToElements(sv, body.mu, ut);
  const bound = el.a > 0 && el.e < 1;
  const found: HudNextEvent[] = [];
  if (el.e >= ROUND_ORBIT_E) {
    const tPe = timeToPeriapsis(el, body.mu, ut);
    if (tPe > AT_APSIS && Number.isFinite(tPe)) found.push({ kind: 'periapsis', label: 'Periapsis', timeTo: tPe });
    const tAp = bound ? timeToApoapsis(el, body.mu, ut) : Infinity;
    if (tAp > AT_APSIS) found.push({ kind: 'apoapsis', label: 'Apoapsis', timeTo: tAp });
  }
  const node = v.nodes?.[0];
  if (node && node.ut > ut) found.push({ kind: 'node', label: 'Manoeuvre node', timeTo: node.ut - ut });
  const patch = predictPatches(system, body.id, sv, ut, 1)[0];
  if (patch && patch.endUt > ut && Number.isFinite(patch.endUt)) {
    const t = patch.endUt - ut;
    const other = patch.nextBodyId ? (system.bodies[patch.nextBodyId]?.name ?? patch.nextBodyId) : '';
    if (patch.end === 'soiEnter') found.push({ kind: 'encounter', label: `${other} encounter`, timeTo: t });
    else if (patch.end === 'soiExit') found.push({ kind: 'escape', label: `Leaving ${body.name}`, timeTo: t });
    else if (patch.end === 'atmosphere' && !inAtmosphere(body, altitudeAt(body, v.pos))) found.push({ kind: 'atmosphere', label: 'Atmosphere entry', timeTo: t });
    else if (patch.end === 'impact' && !inAtmosphere(body, altitudeAt(body, v.pos))) found.push({ kind: 'impact', label: `Impact on ${body.name}`, timeTo: t });
  }
  let best: HudNextEvent | null = null;
  for (const e of found) if (Number.isFinite(e.timeTo) && (!best || e.timeTo < best.timeTo)) best = e;
  return best;
}

/** The next manoeuvre node as the HUD shows it. */
export interface HudNode {
  /** Delta-v still to burn (m/s). */
  deltaV: number;
  /** Seconds until the node (negative once past). */
  timeToNode: number;
  /** Estimated full-throttle burn time (s); null with no working engine. */
  burnTime: number | null;
  /** Seconds until the burn should start (half the burn before the node). */
  timeToBurnStart: number;
  /**
   * Burn direction relative to radial out (rad, counter-clockwise). The attitude dial adds it to
   * its radial-out angle, so the marker needs no extra input from the flight scene.
   */
  fromRadialOut: number | null;
}

/**
 * The node readout for a vessel at time `ut`, or null without a node. Given the `system`, the
 * burn direction for a node beyond a sphere-of-influence change comes from the patched
 * prediction, as SAS 'node' aims it.
 */
export function hudNode(v: VesselState, body: BodyDef, catalogue: PartCatalogue, ut: number, system?: StarSystem): HudNode | null {
  const node = v.nodes?.[0];
  if (!node) return null;
  const t = nodeTiming(node, vesselPropulsion(v, catalogue));
  const sv = { pos: v.pos, vel: v.vel };
  const b = system ? nodeBurnVectorAhead(system, body.id, sv, ut, node) : nodeBurnVector(sv, body.mu, ut, node);
  const hasDir = Math.hypot(b.x, b.y) > 1e-9 && Math.hypot(v.pos.x, v.pos.y) > 0;
  return {
    deltaV: t.deltaV,
    timeToNode: node.ut - ut,
    burnTime: t.burnTime,
    timeToBurnStart: t.burnStartUt - ut,
    fromRadialOut: hasDir ? Math.atan2(b.y, b.x) - Math.atan2(v.pos.y, v.pos.x) : null,
  };
}

export function activeVessel(state: WorldState): VesselState | null {
  return state.vessels.find((v) => v.id === state.activeVesselId) ?? null;
}

/** Surface frame while low (in the atmosphere, or near the ground on airless bodies). */
export function velocityFrameFor(body: BodyDef, altitude: number): VelocityFrame {
  if (body.atmosphere) return inAtmosphere(body, altitude) ? 'surface' : 'orbit';
  return altitude < (body.terrain?.maxHeight ?? 0) + 5_000 ? 'surface' : 'orbit';
}

/** Apoapsis / periapsis radii (m from the body's centre) of the osculating orbit. */
export function apsides(mu: number, pos: { x: number; y: number }, vel: { x: number; y: number }): {
  rAp: number | null;
  rPe: number;
} {
  const r = Math.hypot(pos.x, pos.y);
  const v2 = vel.x * vel.x + vel.y * vel.y;
  const energy = v2 / 2 - mu / r;
  const h = pos.x * vel.y - pos.y * vel.x;
  const e = Math.sqrt(Math.max(0, 1 + (2 * energy * h * h) / (mu * mu)));
  const p = (h * h) / mu;
  const rPe = p / (1 + e);
  const rAp = energy < 0 && e < 1 ? p / (1 - e) : null;
  return { rAp, rPe };
}

export function computeHud(state: WorldState, system: StarSystem, catalogue: PartCatalogue): HudData | null {
  const v = activeVessel(state);
  if (!v) return null;
  const body = system.bodies[v.parentBodyId];
  if (!body) return null;

  const altitude = altitudeAt(body, v.pos);
  const r = Math.hypot(v.pos.x, v.pos.y);
  const up = r > 0 ? { x: v.pos.x / r, y: v.pos.y / r } : { x: 0, y: 1 };
  const surf = surfaceVelocityAt(body, v.pos);
  const { com, mass } = vesselMassProps(v.parts, catalogue);

  // Lowest point of the vessel along the local vertical, relative to the centre of mass.
  const c = Math.cos(v.angle);
  const s = Math.sin(v.angle);
  let lowest = 0;
  for (const p of v.parts) {
    const def = catalogue[p.defId];
    if (!def) continue;
    for (const sx of [-0.5, 0.5]) {
      for (const sy of [-0.5, 0.5]) {
        const lx = p.pos.x + sx * def.size.w - com.x;
        const ly = p.pos.y + sy * def.size.h - com.y;
        const wx = lx * c - ly * s;
        const wy = lx * s + ly * c;
        lowest = Math.min(lowest, wx * up.x + wy * up.y);
      }
    }
  }
  const radarAltitude = heightAboveTerrain(body, v.pos, state.ut) + lowest;

  const { rAp, rPe } = apsides(body.mu, v.pos, v.vel);
  const loads = aeroLoads(body, v.pos, v.vel);

  return {
    vesselName: v.name,
    bodyName: body.name,
    situation: v.situation,
    altitude,
    radarAltitude,
    verticalSpeed: v.vel.x * up.x + v.vel.y * up.y,
    surfaceSpeed: Math.hypot(v.vel.x - surf.x, v.vel.y - surf.y),
    orbitalSpeed: Math.hypot(v.vel.x, v.vel.y),
    apoapsis: rAp === null ? null : rAp - body.radius,
    periapsis: rPe - body.radius,
    throttle: v.throttle,
    sasMode: v.sasMode,
    missionTime: state.ut - v.launchUt,
    warpRate: WARP_RATES[state.warpIndex] ?? 1,
    mass,
    stages: stageRows(v, catalogue),
    propellant: propellantRows(v, catalogue),
    velocityFrame: velocityFrameFor(body, altitude),
    node: hudNode(v, body, catalogue, state.ut, system),
    next: nextEvent(v, body, system, state.ut),
    inAir: inAtmosphere(body, altitude),
    dynamicPressure: loads.dynamicPressure,
    skinTemp: loads.skinTemp,
    maxWarpIndex: WARP_RATES.length - 1,
    warpIndex: state.warpIndex,
    warpTo: warpToOffer(state, system, catalogue),
  };
}

/** The warp-to buttons (ControlInput.warpTo): which can be pressed, and which one is warping now. */
export interface WarpToOffer {
  apoapsis: boolean;
  periapsis: boolean;
  node: boolean;
  /** The target being warped to, if any. */
  active: WarpToKind | null;
}

/**
 * Which warp-to targets the active vessel has: what the world would accept (resolveWarpTo),
 * less the apsides that would surprise: those of a (near) round orbit, an apoapsis outside the
 * sphere of influence, and a periapsis below the ground.
 */
export function warpToOffer(state: WorldState, system: StarSystem, catalogue: PartCatalogue): WarpToOffer {
  const v = activeVessel(state);
  const t = state.warpTarget;
  const offer: WarpToOffer = {
    apoapsis: false,
    periapsis: false,
    node: false,
    active: v && t && t.vesselId === v.id ? t.kind : null,
  };
  const body = v ? system.bodies[v.parentBodyId] : undefined;
  if (!v || !body) return offer;
  const ok = (kind: WarpToKind) => typeof resolveWarpTo(v, body, catalogue, state.ut, kind) === 'number';
  offer.node = ok('node');
  if (v.situation === 'landed') return offer;
  const el = v.situation === 'rails' && v.orbit ? v.orbit : stateToElements({ pos: v.pos, vel: v.vel }, body.mu, state.ut);
  if (el.e < ROUND_ORBIT_E) return offer;
  const bound = el.a > 0 && el.e < 1;
  offer.apoapsis = bound && apoapsisRadius(el) < body.soiRadius && ok('apoapsis');
  offer.periapsis = periapsisRadius(el) > body.radius && ok('periapsis');
  return offer;
}

/** Stages still to fire, last-to-fire first (the next stage is at the bottom). */
export function stageRows(v: VesselState, catalogue: PartCatalogue): StageRow[] {
  const byStage = new Map<number, Map<string, StageItem>>();
  for (const p of v.parts) {
    if (p.stage < v.nextStage || p.stage < 0) continue;
    const def = getPartDef(catalogue, p.defId);
    let items = byStage.get(p.stage);
    if (!items) byStage.set(p.stage, (items = new Map()));
    const item = items.get(def.id);
    if (item) item.count += 1;
    else items.set(def.id, { defId: def.id, name: def.name, category: def.category, count: 1 });
  }
  return [...byStage.keys()]
    .sort((a, b) => b - a)
    .map((stage) => ({ stage, items: [...byStage.get(stage)!.values()], next: stage === v.nextStage }));
}

/**
 * Propellant available to each stage's engines, following the fuel rule (tanks have stage -1,
 * so this groups by what each stage's engines can reach, not by the tanks' own stage numbers).
 * Sorted in firing order.
 */
export function propellantRows(v: VesselState, catalogue: PartCatalogue): PropellantRow[] {
  const byId = new Map(v.parts.map((p) => [p.id, p]));
  const groups = new Map<string, { stage: number; propellant: Propellant; sources: Set<string>; lit: boolean }>();
  for (const p of v.parts) {
    const spec = getPartDef(catalogue, p.defId).engine;
    if (!spec || p.stage < 0) continue;
    const key = `${p.stage}:${spec.propellant}`;
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { stage: p.stage, propellant: spec.propellant, sources: new Set(), lit: false }));
    g.lit ||= p.active;
    for (const id of fuelSourceIds(v.parts, catalogue, p.id)) g.sources.add(id);
  }
  const rows: PropellantRow[] = [];
  for (const g of groups.values()) {
    let amount = 0;
    let capacity = 0;
    for (const id of g.sources) {
      const part = byId.get(id)!;
      amount += part.resources[g.propellant] ?? 0;
      capacity += getPartDef(catalogue, part.defId).resources[g.propellant] ?? 0;
    }
    if (capacity <= 0) continue;
    rows.push({ stage: g.stage, propellant: g.propellant, amount, capacity, lit: g.lit });
  }
  return rows.sort((a, b) => a.stage - b.stage);
}

// --- Attitude dial ----------------------------------------------------------------------------

/**
 * Angles for the attitude dial, in radians counter-clockwise from the TOP of the dial. The dial
 * is aligned with the screen (it turns with the camera), so it matches the picture.
 * Draw a marker at angle t at (cx - r sin t, cy - r cos t) in SVG/screen coordinates.
 */
export interface DialData {
  nose: number;
  /** null when the relevant speed is too small to have a direction. */
  prograde: number | null;
  retrograde: number | null;
  radialOut: number;
  frame: VelocityFrame;
}

/**
 * `screenRotation` is the camera's CCW world-to-screen rotation (camera.screenRotation).
 * A world direction at polar angle a appears at screen polar angle a + screenRotation, i.e.
 * dial angle a + screenRotation - PI/2.
 */
export function dialData(v: VesselState, body: BodyDef, screenRotation: number): DialData {
  const toDial = (polar: number) => polar + screenRotation - Math.PI / 2;
  const frame = velocityFrameFor(body, altitudeAt(body, v.pos));
  let vx = v.vel.x;
  let vy = v.vel.y;
  if (frame === 'surface') {
    const surf = surfaceVelocityAt(body, v.pos);
    vx -= surf.x;
    vy -= surf.y;
  }
  const speed = Math.hypot(vx, vy);
  const pro = speed > 0.5 ? toDial(Math.atan2(vy, vx)) : null;
  return {
    // The nose points along polar angle (angle + PI/2).
    nose: toDial(v.angle + Math.PI / 2),
    prograde: pro,
    retrograde: pro === null ? null : pro + Math.PI,
    radialOut: toDial(Math.atan2(v.pos.y, v.pos.x)),
    frame,
  };
}
