import type { Blueprint, VesselId, VesselState } from '../core/types';
import type { CareerContext, CareerNotice, CareerResult, CareerState } from './types';

/**
 * Crew (minimal version by S12; **the Wave 4b "crew and tutorial" session replaces the body of
 * this file**, keeping the exported signatures).
 *
 * Today: an unlimited, anonymous crew. Every pod is crewed by "a member of staff", nobody is
 * named, nobody can be hired, and losses are counted only in the programme statistics.
 *
 * What the Wave 4b owner fills in:
 * - `career.crew.roster`: named Wexley employees with procedural portraits (a seed from
 *   `counters.seed`), experience, and a status (available / assigned / lost).
 * - `crewForLaunch`: refuse a launch when a pod needs crew and nobody is available (return the
 *   reason; `index.ts` `checkLaunch` shows it in the builder). Probes need no crew.
 * - `assignCrew`: put named crew aboard the vessel just put on the pad.
 * - `crewRecovered` / `crewLost`: experience, return to the roster, or a memo from HR.
 * - `hireCrew`: spend funds (through `transact` in `economy.ts`, kind 'crew').
 * - The Staff scene (`src/career/scenes/staff/`), registered as scene 'staff' and reachable from
 *   the hub's Staff door in career mode.
 *
 * The slice this module owns: `career.crew`.
 */

export interface CrewMember {
  id: string;
  name: string;
  /** Wave 4b defines the scheme (portrait seed, experience, status, vessel). */
  status: 'available' | 'assigned' | 'lost';
  vesselId?: VesselId;
}

export interface CrewState {
  roster: CrewMember[];
}

export function newCrewState(): CrewState {
  return { roster: [] };
}

export function readCrewState(raw: unknown): CrewState {
  const r = raw as { roster?: unknown } | null;
  const roster = Array.isArray(r?.roster) ? (r.roster as CrewMember[]) : [];
  return {
    roster: roster
      .filter((m) => m && typeof m.id === 'string' && typeof m.name === 'string')
      .map((m) => ({
        id: m.id,
        name: m.name,
        status: m.status === 'assigned' || m.status === 'lost' ? m.status : 'available',
        ...(typeof m.vesselId === 'string' ? { vesselId: m.vesselId } : {}),
      })),
  };
}

/** Why this rocket cannot launch for want of crew, or null if it can. Minimal version: always null. */
export function crewForLaunch(career: CareerState, blueprint: Blueprint, ctx: CareerContext): string | null {
  void career;
  void blueprint;
  void ctx;
  return null;
}

/** Put crew aboard a vessel just put on the pad. Changes `career`. Minimal version: nothing to do. */
export function assignCrew(career: CareerState, vessel: VesselState, ut: number, ctx: CareerContext): CareerNotice[] {
  void career;
  void vessel;
  void ut;
  void ctx;
  return [];
}

/** The crew of a recovered vessel are back. Minimal version: nothing to do. */
export function crewRecovered(career: CareerState, vessel: VesselState, ut: number): CareerNotice[] {
  void career;
  void vessel;
  void ut;
  return [];
}

/** The crew of a lost vessel. Minimal version: nothing to do (losses are in the programme statistics). */
export function crewLost(career: CareerState, vesselId: VesselId, ut: number): CareerNotice[] {
  void career;
  void vesselId;
  void ut;
  return [];
}

/** Hire someone. Minimal version: refused (the crew is unlimited). */
export function hireCrew(career: CareerState, ut: number): CareerResult {
  void career;
  void ut;
  return { ok: false, message: 'HR reports the department is fully staffed by an unlimited pool of anonymous volunteers.' };
}

/** How the roster reads in one line (hub, Staff scene). */
export function crewSummary(career: CareerState): string {
  const n = career.crew.roster.filter((m) => m.status !== 'lost').length;
  return n === 0 ? 'Unlimited anonymous volunteers.' : `${n} on the roster.`;
}
