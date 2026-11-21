import type { BodyId, PartCatalogue, WorldState } from '../types';
import { cloneState, isObject, SaveError, SAVE_VERSION, validateWorld, type SaveCheck } from './base';

/**
 * The programme save (S11, format version 2): the whole space programme in one JSON document.
 *
 *   {
 *     format: 'wexley-programme',
 *     version: 2,
 *     label: 'Autosave · In orbit: Intern One · 21/11/2026, 10:12',   // free text from the app
 *     programme: { name, mode, stats },                                 // see ProgrammeStats
 *     world: WorldState,                                                // every vessel, ut, warp
 *     app: { ... } | null,                                              // app-owned, opaque here
 *     career: { ... } | null                                            // career-owned (Wave 4, S12)
 *   }
 *
 * `app` carries what the app needs to resume exactly where it was (the revert snapshots and the
 * record of the current flight). The core never looks inside it.
 *
 * `programme.mode` is 'sandbox' or 'career' (Wave 4, S12). `career` is the career state for a
 * career programme (validated by `src/career`'s `readCareer`, never here) and null for sandbox.
 * Both were added without a version bump: a version-2 save from before Wave 4 has neither and
 * loads as a sandbox programme.
 *
 * Migration: a version-1 save (`{ version: 1, label, world }`, written by Wave 2's quicksave and
 * pad autosave) becomes a version-2 programme with a default name and statistics inferred from
 * the vessels in its world. Versions above 2 are refused with a message, never guessed at.
 */

export const PROGRAMME_FORMAT = 'wexley-programme' as const;
export const PROGRAMME_VERSION = 2 as const;
export const DEFAULT_PROGRAMME_NAME = 'Wexley Space Programme';

/** Lifetime statistics of a programme. Simulation facts only: nothing measured in real time. */
export interface ProgrammeStats {
  /** Rockets put on the pad. */
  flightsLaunched: number;
  /** Flights whose vessel reached a stable orbit at least once. */
  orbitsAchieved: number;
  vesselsRecovered: number;
  /** Crewed (command) vessels destroyed or lost to re-entry. */
  vesselsLost: number;
  /** Vessels removed on purpose from the tracking station (or scrapped off the pad). */
  vesselsTerminated: number;
  /** Spheres of influence a crewed vessel has been in, in the order first reached. */
  bodiesVisited: BodyId[];
  /** Bodies a crewed vessel has landed on in one piece (the home world counts once it has flown). */
  bodiesLanded: BodyId[];
  /** Highest altitude any crewed vessel has reached above the body it was over (m). */
  maxAltitude: number;
}

/** Sandbox: everything free and unlocked. Career: funds, contracts, tech (see `src/career`). */
export type ProgrammeMode = 'sandbox' | 'career';

export interface ProgrammeMeta {
  name: string;
  /** Absent in saves from before Wave 4: sandbox. */
  mode: ProgrammeMode;
  stats: ProgrammeStats;
}

export interface ProgrammeSave {
  format: typeof PROGRAMME_FORMAT;
  version: typeof PROGRAMME_VERSION;
  label: string;
  programme: ProgrammeMeta;
  world: WorldState;
  /** App-owned resume data; null when there is none. */
  app: unknown;
  /** Career state (owned and validated by `src/career`); null for a sandbox programme. */
  career: unknown;
}

export function emptyStats(homeBodyId: BodyId): ProgrammeStats {
  return {
    flightsLaunched: 0,
    orbitsAchieved: 0,
    vesselsRecovered: 0,
    vesselsLost: 0,
    vesselsTerminated: 0,
    bodiesVisited: [homeBodyId],
    bodiesLanded: [],
    maxAltitude: 0,
  };
}

export function newProgrammeMeta(name: string, homeBodyId: BodyId, mode: ProgrammeMode = 'sandbox'): ProgrammeMeta {
  return { name: name.trim() || DEFAULT_PROGRAMME_NAME, mode, stats: emptyStats(homeBodyId) };
}

const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

/** Snapshot the programme. Shares nothing with the arguments. */
export function makeProgrammeSave(state: WorldState, programme: ProgrammeMeta, label: string, app: unknown = null, career: unknown = null): ProgrammeSave {
  return {
    format: PROGRAMME_FORMAT,
    version: PROGRAMME_VERSION,
    label,
    programme: copy(programme),
    world: cloneState(state),
    app: app === undefined ? null : copy(app),
    career: career === undefined || career === null ? null : copy(career),
  };
}

/** Is the vessel crewed, i.e. is its root part a command part? Everything else is debris. */
export function isCrewed(v: { parts: { id: string; defId: string }[]; rootPartId: string }, catalogue: PartCatalogue): boolean {
  const root = v.parts.find((p) => p.id === v.rootPartId);
  return !!root && catalogue[root.defId]?.category === 'command';
}

const count = (x: unknown): number => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? Math.floor(x) : 0);
const bodies = (x: unknown, check?: SaveCheck): BodyId[] =>
  Array.isArray(x) ? [...new Set(x.filter((b): b is string => typeof b === 'string' && (!check || !!check.system.bodies[b])))] : [];

function readStats(x: unknown, homeBodyId: BodyId, check?: SaveCheck): ProgrammeStats {
  const s = isObject(x) ? x : {};
  const visited = bodies(s.bodiesVisited, check);
  if (!visited.includes(homeBodyId)) visited.unshift(homeBodyId);
  return {
    flightsLaunched: count(s.flightsLaunched),
    orbitsAchieved: count(s.orbitsAchieved),
    vesselsRecovered: count(s.vesselsRecovered),
    vesselsLost: count(s.vesselsLost),
    vesselsTerminated: count(s.vesselsTerminated),
    bodiesVisited: visited,
    bodiesLanded: bodies(s.bodiesLanded, check),
    maxAltitude: typeof s.maxAltitude === 'number' && Number.isFinite(s.maxAltitude) ? Math.max(0, s.maxAltitude) : 0,
  };
}

/** Statistics for a migrated version-1 world: what can be read off the vessels in it. */
function inferStats(world: WorldState, homeBodyId: BodyId, catalogue?: PartCatalogue): ProgrammeStats {
  const stats = emptyStats(homeBodyId);
  const crewed = world.vessels.filter((v) => (catalogue ? isCrewed(v, catalogue) : true));
  stats.flightsLaunched = crewed.length;
  for (const v of crewed) if (!stats.bodiesVisited.includes(v.parentBodyId)) stats.bodiesVisited.push(v.parentBodyId);
  stats.orbitsAchieved = crewed.filter((v) => v.situation === 'rails').length;
  return stats;
}

/**
 * Turn anything parsed from a save (version 1 or 2) into a valid version-2 programme save.
 * Throws SaveError with a readable message if it is not one, is from a newer build, or is
 * malformed.
 */
export function migrateSave(raw: unknown, homeBodyId: BodyId, check?: SaveCheck): ProgrammeSave {
  if (!isObject(raw)) throw new SaveError('Not a save game.');
  const version = raw.version;
  if (typeof version !== 'number') throw new SaveError('Not a save game (no version).');
  if (version > PROGRAMME_VERSION) {
    throw new SaveError(`This save is format version ${version}, from a newer edition of the programme (this one reads up to ${PROGRAMME_VERSION}).`);
  }
  const label = typeof raw.label === 'string' ? raw.label : '';
  if (version === SAVE_VERSION) {
    const world = validateWorld(raw.world, check);
    return {
      format: PROGRAMME_FORMAT,
      version: PROGRAMME_VERSION,
      label: label ? `${label} (migrated)` : 'Migrated save',
      programme: { name: DEFAULT_PROGRAMME_NAME, mode: 'sandbox', stats: inferStats(world, homeBodyId, check?.catalogue) },
      world,
      app: null,
      career: null,
    };
  }
  if (version !== PROGRAMME_VERSION) throw new SaveError(`Unsupported save version ${version}.`);
  if (raw.format !== PROGRAMME_FORMAT) throw new SaveError('Not a Wexley programme save.');
  const world = validateWorld(raw.world, check);
  const p = isObject(raw.programme) ? raw.programme : {};
  const name = typeof p.name === 'string' && p.name.trim() ? p.name.trim() : DEFAULT_PROGRAMME_NAME;
  // A career programme keeps its career data whatever shape it is in: `src/career` judges it
  // (and refuses a damaged one) rather than this file quietly turning it into a sandbox.
  const mode: ProgrammeMode = p.mode === 'career' ? 'career' : 'sandbox';
  return {
    format: PROGRAMME_FORMAT,
    version: PROGRAMME_VERSION,
    label,
    programme: { name, mode, stats: readStats(p.stats, homeBodyId, check) },
    world,
    app: raw.app === undefined ? null : copy(raw.app),
    career: mode === 'career' && raw.career !== undefined ? copy(raw.career) : null,
  };
}

/** Programme save -> text. `pretty` for exported files, compact for storage. */
export function programmeToText(save: ProgrammeSave, pretty = false): string {
  return JSON.stringify(save, null, pretty ? 1 : undefined);
}

/** Text (a stored or exported save, version 1 or 2) -> programme save. Throws SaveError. */
export function programmeFromText(text: string, homeBodyId: BodyId, check?: SaveCheck): ProgrammeSave {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new SaveError('The file is not a save game (it is not valid JSON).');
  }
  return migrateSave(parsed, homeBodyId, check);
}
