import type { StarSystem, VesselState, WorldState } from '../core/types';
import { altitudeAt, surfaceVelocityAt } from '../core/bodies/surface';
import { periapsisRadius, stateToElements } from '../core/orbit';
import { railsFloorAltitude, railsFloorRadius } from '../core/flight/rails';

/**
 * What the corporation remembers about one flight: the highlights for the post-flight memo.
 * Pure data (JSON-safe) plus pure functions, updated by the app once per frame.
 */

export interface FlightRecord {
  vesselId: string;
  vesselName: string;
  /** Highest altitude seen above the datum of whichever body it was over (m). */
  maxAltitude: number;
  /** Highest speed relative to the ground seen while not landed (m/s). */
  topSpeed: number;
  /** Was the vessel ever on an orbit whose periapsis cleared the atmosphere / terrain? */
  reachedOrbit: boolean;
  /** Did it ever leave the rails floor (space)? */
  reachedSpace: boolean;
  /** Bodies whose sphere of influence it visited, in order. */
  bodies: string[];
  /** Which programme flight this is (1 = the first launch); absent for a debug world. */
  flightNumber?: number;
  /** Career mode: the first ledger entry of this flight (the launch charge), for the memo's money lines. */
  ledgerFrom?: number;
}

export function newRecord(v: VesselState, flightNumber?: number): FlightRecord {
  return {
    ...(flightNumber ? { flightNumber } : {}),
    vesselId: v.id,
    vesselName: v.name,
    maxAltitude: 0,
    topSpeed: 0,
    reachedOrbit: false,
    reachedSpace: false,
    bodies: [v.parentBodyId],
  };
}

/** Fold the current state of the recorded vessel into the record. */
export function observeRecord(rec: FlightRecord, state: WorldState, system: StarSystem): void {
  const v = state.vessels.find((x) => x.id === rec.vesselId);
  if (!v) return;
  const body = system.bodies[v.parentBodyId];
  if (rec.bodies[rec.bodies.length - 1] !== body.id) rec.bodies.push(body.id);
  const alt = altitudeAt(body, v.pos);
  if (v.situation === 'landed') return;
  rec.maxAltitude = Math.max(rec.maxAltitude, alt);
  const ground = surfaceVelocityAt(body, v.pos);
  rec.topSpeed = Math.max(rec.topSpeed, Math.hypot(v.vel.x - ground.x, v.vel.y - ground.y));
  if (alt > railsFloorAltitude(body)) {
    rec.reachedSpace = true;
    if (!rec.reachedOrbit) {
      const el = v.orbit ?? stateToElements({ pos: v.pos, vel: v.vel }, body.mu, state.ut);
      if (el.a > 0 && periapsisRadius(el) > railsFloorRadius(body)) rec.reachedOrbit = true;
    }
  }
}

export interface Memo {
  title: string;
  subject: string;
  lines: string[];
  signoff: string;
}

function km(m: number): string {
  return m >= 10_000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m).toLocaleString('en-GB')} m`;
}

/**
 * The deadpan post-flight memo. `outcome` is how the flight ended: recovered on the home world,
 * or lost (crashed / destroyed), with the simulation's reason.
 */
export function flightMemo(
  rec: FlightRecord,
  system: StarSystem,
  outcome: { kind: 'recovered' } | { kind: 'lost'; reason: string },
  /** A closing line on the programme as a whole (flights, vessels in orbit, furthest body). */
  programmeLine?: string,
): Memo {
  const lines: string[] = [];
  if (rec.flightNumber) lines.push(`Programme flight no. ${rec.flightNumber}.`);
  lines.push(`Peak altitude: ${km(rec.maxAltitude)}. Top speed: ${Math.round(rec.topSpeed).toLocaleString('en-GB')} m/s.`);
  if (rec.reachedOrbit) {
    lines.push('Orbit: achieved. The board notes this with measured enthusiasm.');
  } else if (rec.reachedSpace) {
    lines.push('Orbit: not achieved. Space was visited briefly and is now an aspirational deliverable.');
  } else {
    lines.push('Orbit: not achieved. The flight remained within the atmosphere, which Legal describes as "tidy".');
  }
  const visited = rec.bodies.filter((b, i) => i > 0 && b !== system.launchSite.bodyId);
  if (visited.length > 0) {
    lines.push(`Spheres of influence visited: ${[...new Set(visited)].map((b) => system.bodies[b]?.name ?? b).join(', ')}.`);
  }
  if (outcome.kind === 'recovered') {
    const home = system.bodies[system.launchSite.bodyId].name;
    lines.push(`Outcome: recovered on ${home}. Crew returned to their desks before the next stand-up.`);
    if (programmeLine) lines.push(programmeLine);
    return {
      title: 'Flight review',
      subject: `RE: ${rec.vesselName}, post-flight summary`,
      lines,
      signoff: 'Flight Operations. Please do not reply-all.',
    };
  }
  lines.push(`Outcome: vessel lost (${outcome.reason}). HR has been informed; the parts budget has not.`);
  if (programmeLine) lines.push(programmeLine);
  return {
    title: 'Incident report',
    subject: `RE: ${rec.vesselName}, unscheduled disassembly`,
    lines,
    signoff: 'Risk & Compliance. Lessons will be learned at the next offsite.',
  };
}
