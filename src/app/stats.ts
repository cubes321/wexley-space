import type { BodyId, PartCatalogue, StarSystem, WorldState } from '../core/types';
import { altitudeAt } from '../core/bodies/surface';
import { isCrewed, type ProgrammeMeta, type ProgrammeStats } from '../core/save';
import { orbitClearsFloor, vesselElements } from './programmeOps';
import type { Memo } from './flightRecord';

/**
 * Programme statistics (S11): folded in from the world every frame the sim runs, and turned
 * into the corporate memo the hub shows. Pure functions on plain data.
 */

/** Rough distance of a body from the home world (m), for "furthest body reached". */
export function distanceFromHome(system: StarSystem, bodyId: BodyId): number {
  const home = system.launchSite.bodyId;
  if (bodyId === home) return 0;
  const chain = (id: BodyId): BodyId[] => {
    const out: BodyId[] = [];
    for (let b: BodyId | null = id; b; b = system.bodies[b]?.parent ?? null) out.push(b);
    return out;
  };
  const homeChain = chain(home);
  const target = chain(bodyId);
  // A body orbiting the home world (or a moon of one): its orbit radius around home.
  const homeIdx = target.indexOf(home);
  if (homeIdx > 0) return system.bodies[target[homeIdx - 1]].orbit?.a ?? 0;
  // The star.
  if (bodyId === system.rootId) return system.bodies[homeChain[homeChain.length - 2] ?? home].orbit?.a ?? 0;
  // Elsewhere: the gap between the orbits of the two planets around the star, plus a little for moons.
  const planetOf = (c: BodyId[]) => system.bodies[c[c.length - 2] ?? c[0]];
  const gap = Math.abs((planetOf(target).orbit?.a ?? 0) - (planetOf(homeChain).orbit?.a ?? 0));
  return gap + (target.length > 2 ? (system.bodies[target[0]].orbit?.a ?? 0) : 0) + 1;
}

/** The visited body furthest from home (home itself when nothing else has been reached). */
export function furthestBody(stats: ProgrammeStats, system: StarSystem): BodyId {
  let best = system.launchSite.bodyId;
  for (const b of stats.bodiesVisited) {
    if (system.bodies[b] && distanceFromHome(system, b) > distanceFromHome(system, best)) best = b;
  }
  return best;
}

/** Fold the current world into the statistics (crewed vessels only). */
export function observeStats(stats: ProgrammeStats, state: WorldState, system: StarSystem, catalogue: PartCatalogue): void {
  const home = system.launchSite.bodyId;
  for (const v of state.vessels) {
    if (!isCrewed(v, catalogue)) continue;
    const body = system.bodies[v.parentBodyId];
    if (!body) continue;
    if (!stats.bodiesVisited.includes(body.id)) stats.bodiesVisited.push(body.id);
    if (v.situation === 'landed') {
      // The pad does not count as a landing on the home world; coming back down to it does.
      const flown = v.launchUt < state.ut;
      if ((body.id !== home || flown) && !stats.bodiesLanded.includes(body.id)) stats.bodiesLanded.push(body.id);
      continue;
    }
    const alt = altitudeAt(body, v.pos);
    if (alt > stats.maxAltitude) stats.maxAltitude = alt;
  }
}

export interface VesselCensus {
  crewed: number;
  /** Crewed vessels on stable orbits (or escaping) right now. */
  inOrbit: number;
  landedAway: number;
  debris: number;
}

export function census(state: WorldState, system: StarSystem, catalogue: PartCatalogue): VesselCensus {
  const c: VesselCensus = { crewed: 0, inOrbit: 0, landedAway: 0, debris: 0 };
  for (const v of state.vessels) {
    if (!isCrewed(v, catalogue)) {
      c.debris++;
      continue;
    }
    c.crewed++;
    const body = system.bodies[v.parentBodyId];
    if (!body) continue;
    if (v.situation === 'landed') {
      if (body.id !== system.launchSite.bodyId) c.landedAway++;
    } else if (orbitClearsFloor(vesselElements(v, body, state.ut), body)) {
      c.inOrbit++;
    }
  }
  return c;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`;

function km(m: number): string {
  return m >= 10_000 ? `${(m / 1000).toLocaleString('en-GB', { maximumFractionDigits: 0 })} km` : `${Math.round(m).toLocaleString('en-GB')} m`;
}

/** One line on the programme to date, for the foot of a post-flight memo. */
export function programmeSummaryLine(meta: ProgrammeMeta, state: WorldState, system: StarSystem, catalogue: PartCatalogue): string {
  const s = meta.stats;
  const c = census(state, system, catalogue);
  const far = system.bodies[furthestBody(s, system)]?.name ?? '?';
  return `Programme to date: ${plural(s.flightsLaunched, 'flight')}, ${c.inOrbit} in orbit now, furthest body reached ${far}.`;
}

/** The quarterly-report memo for the hub. */
export function programmeMemo(meta: ProgrammeMeta, state: WorldState, system: StarSystem, catalogue: PartCatalogue): Memo {
  const s = meta.stats;
  const c = census(state, system, catalogue);
  const home = system.bodies[system.launchSite.bodyId];
  const lines: string[] = [];
  if (s.flightsLaunched === 0) {
    lines.push('Flights launched: none. The programme remains pre-revenue and pre-everything.');
  } else {
    lines.push(`Flights launched: ${s.flightsLaunched.toLocaleString('en-GB')}. Orbits achieved: ${s.orbitsAchieved.toLocaleString('en-GB')}.`);
  }
  lines.push(
    c.inOrbit > 0
      ? `Vessels in orbit: ${c.inOrbit}. Each is considered a long-term asset by Finance.`
      : 'Vessels in orbit: none. The sky is, for now, uncluttered by our achievements.',
  );
  if (c.landedAway > 0) lines.push(`Vessels landed elsewhere: ${c.landedAway}. Facilities are reviewing the commute.`);
  if (c.debris > 0) lines.push(`Debris under management: ${plural(c.debris, 'item')}. Rebranded "orbital inventory".`);
  const far = furthestBody(s, system);
  lines.push(
    far === home.id
      ? `Furthest body reached: ${home.name}. Head office has asked whether "further" is on the roadmap.`
      : `Furthest body reached: ${system.bodies[far].name}. Marketing has been told to calm down.`,
  );
  const landed = s.bodiesLanded.filter((b) => b !== home.id).map((b) => system.bodies[b]?.name ?? b);
  if (landed.length > 0) lines.push(`Landings away from home: ${landed.join(', ')}.`);
  if (s.maxAltitude > 0) lines.push(`Highest altitude on record: ${km(s.maxAltitude)}.`);
  const outcomes = [
    s.vesselsRecovered && plural(s.vesselsRecovered, 'vessel') + ' recovered',
    s.vesselsLost && plural(s.vesselsLost, 'vessel') + ' lost',
    s.vesselsTerminated && plural(s.vesselsTerminated, 'vessel') + ' terminated',
  ].filter(Boolean);
  if (outcomes.length > 0) lines.push(`Fleet movements: ${outcomes.join(', ')}.`);
  return {
    title: 'Programme status',
    subject: `RE: ${meta.name}, standing report`,
    lines,
    signoff: s.vesselsLost > s.flightsLaunched / 2 && s.vesselsLost > 1 ? 'Risk & Compliance. Attendance at the debrief is mandatory.' : 'Office of the Programme Director. Please file, do not frame.',
  };
}
