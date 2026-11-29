import type { PartCatalogue, SaveGame, StarSystem, World, WorldState } from '../types';

/**
 * Versioned saves (S5, extended by S11).
 *
 * Two shapes live here:
 *  - `SaveGame` (version 1, `{ version, label, world }`): a bare snapshot of the world. The app
 *    still uses it in memory for "revert" snapshots, and Wave 2 wrote it to localStorage.
 *  - `ProgrammeSave` (version 2, in `programme.ts`): the whole space programme, i.e. the world
 *    plus programme metadata and statistics. This is what is written to storage and exported.
 *    Version 1 saves are migrated to it on load.
 *
 * JSON cannot hold -0, NaN or Infinity. World state never contains NaN or Infinity; -0 is turned
 * into 0 on the way out so that a state behaves the same before and after a round trip.
 */

export const SAVE_VERSION = 1 as const;

export class SaveError extends Error {}

/** What a loaded world is checked against, so a save from another build cannot crash the sim. */
export interface SaveCheck {
  system: StarSystem;
  catalogue: PartCatalogue;
}

/** JSON-safe deep copy of a world state (-0 becomes 0). */
export function cloneState(state: WorldState): WorldState {
  return JSON.parse(JSON.stringify(state, (_k, v: unknown) => (Object.is(v, -0) ? 0 : v))) as WorldState;
}

/** Snapshot a world. The result shares nothing with the live state. */
export function serialize(world: World | { state: WorldState }, label: string): SaveGame {
  return { version: SAVE_VERSION, label, world: cloneState(world.state) };
}

export function isObject(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

const finite = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const isVec = (x: unknown): boolean => isObject(x) && finite(x.x) && finite(x.y);

/**
 * Check a world state taken from a save and return a fresh copy of it. Throws SaveError if it
 * is malformed, or (when `check` is given) refers to bodies or parts this build does not have.
 */
export function validateWorld(w: unknown, check?: SaveCheck): WorldState {
  if (
    !isObject(w) ||
    !finite(w.ut) ||
    !Array.isArray(w.vessels) ||
    !finite(w.warpIndex) ||
    !finite(w.nextVesselSeq) ||
    !(w.activeVesselId === null || typeof w.activeVesselId === 'string')
  ) {
    throw new SaveError('Save game world is malformed.');
  }
  const ids = new Set<string>();
  for (const v of w.vessels as unknown[]) {
    if (!isObject(v) || typeof v.id !== 'string' || typeof v.parentBodyId !== 'string' || !Array.isArray(v.parts)) {
      throw new SaveError('Save game contains a malformed vessel.');
    }
    if (ids.has(v.id)) throw new SaveError(`Save game has two vessels with id ${v.id}.`);
    ids.add(v.id);
    if (!isVec(v.pos) || !isVec(v.vel) || !finite(v.angle)) throw new SaveError(`Vessel ${v.id} has a malformed position.`);
    if (v.situation !== 'landed' && v.situation !== 'flight' && v.situation !== 'rails') {
      throw new SaveError(`Vessel ${v.id} has an unknown situation.`);
    }
    if (v.situation === 'rails' && !isObject(v.orbit)) throw new SaveError(`Vessel ${v.id} is on rails with no orbit.`);
    if (v.parts.length === 0) throw new SaveError(`Vessel ${v.id} has no parts.`);
    if (check) {
      if (!check.system.bodies[v.parentBodyId]) {
        throw new SaveError(`Vessel ${v.id} is near "${v.parentBodyId}", which is not in this star system.`);
      }
      for (const p of v.parts as unknown[]) {
        if (!isObject(p) || typeof p.defId !== 'string' || !check.catalogue[p.defId]) {
          const what = isObject(p) ? String(p.defId) : '?';
          throw new SaveError(`Vessel ${v.id} uses a part ("${what}") this build does not stock.`);
        }
      }
    }
  }
  if (w.activeVesselId !== null && !ids.has(w.activeVesselId as string)) {
    throw new SaveError('Save game names an active vessel that does not exist.');
  }
  const out = cloneState(w as unknown as WorldState);
  const t: unknown = out.warpTarget;
  const goodTarget =
    isObject(t) &&
    finite(t.ut) &&
    typeof t.vesselId === 'string' &&
    t.vesselId === out.activeVesselId &&
    (t.kind === 'apoapsis' || t.kind === 'periapsis' || t.kind === 'node');
  if (t !== undefined && !goodTarget) delete out.warpTarget;
  return out;
}

/** Check a parsed version-1 save and return a fresh copy of its world state. Throws SaveError if invalid. */
export function deserialize(save: unknown, check?: SaveCheck): WorldState {
  if (!isObject(save)) throw new SaveError('Not a save game.');
  if (save.version !== SAVE_VERSION) {
    throw new SaveError(`Unsupported save version ${String(save.version)} (expected ${SAVE_VERSION}).`);
  }
  return validateWorld(save.world, check);
}

/** Save -> JSON text. */
export function saveToJson(save: SaveGame): string {
  return JSON.stringify(save);
}

/** JSON text -> save (validated). Throws SaveError on bad input. */
export function saveFromJson(text: string, check?: SaveCheck): SaveGame {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new SaveError('Save game is not valid JSON.');
  }
  const world = deserialize(parsed, check);
  return { version: SAVE_VERSION, label: String((parsed as Record<string, unknown>).label ?? ''), world };
}
