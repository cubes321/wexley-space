import type { SaveGame, World, WorldState } from '../types';

/**
 * Versioned saves (S5). A save is plain JSON: `{ version, label, world }`, where `world` is a
 * deep copy of `WorldState`. The core never reads the clock, so the label is whatever the caller
 * passes (the app puts a date in it).
 *
 * JSON cannot hold -0, NaN or Infinity. World state never contains NaN or Infinity; -0 is turned
 * into 0 on the way out so that a state behaves the same before and after a round trip.
 */

export const SAVE_VERSION = 1 as const;

export class SaveError extends Error {}

/** JSON-safe deep copy of a world state (-0 becomes 0). */
export function cloneState(state: WorldState): WorldState {
  return JSON.parse(JSON.stringify(state, (_k, v: unknown) => (Object.is(v, -0) ? 0 : v))) as WorldState;
}

/** Snapshot a world. The result shares nothing with the live state. */
export function serialize(world: World | { state: WorldState }, label: string): SaveGame {
  return { version: SAVE_VERSION, label, world: cloneState(world.state) };
}

function isObject(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

/** Check a parsed save and return a fresh copy of its world state. Throws SaveError if invalid. */
export function deserialize(save: unknown): WorldState {
  if (!isObject(save)) throw new SaveError('Not a save game.');
  if (save.version !== SAVE_VERSION) {
    throw new SaveError(`Unsupported save version ${String(save.version)} (expected ${SAVE_VERSION}).`);
  }
  const w = save.world;
  if (
    !isObject(w) ||
    typeof w.ut !== 'number' ||
    !Array.isArray(w.vessels) ||
    typeof w.warpIndex !== 'number' ||
    typeof w.nextVesselSeq !== 'number' ||
    !(w.activeVesselId === null || typeof w.activeVesselId === 'string')
  ) {
    throw new SaveError('Save game world is malformed.');
  }
  for (const v of w.vessels as unknown[]) {
    if (!isObject(v) || typeof v.id !== 'string' || typeof v.parentBodyId !== 'string' || !Array.isArray(v.parts)) {
      throw new SaveError('Save game contains a malformed vessel.');
    }
    if (v.situation === 'rails' && !isObject(v.orbit)) throw new SaveError(`Vessel ${v.id} is on rails with no orbit.`);
  }
  return cloneState(w as unknown as WorldState);
}

/** Save -> JSON text. */
export function saveToJson(save: SaveGame): string {
  return JSON.stringify(save);
}

/** JSON text -> save (validated). Throws SaveError on bad input. */
export function saveFromJson(text: string): SaveGame {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new SaveError('Save game is not valid JSON.');
  }
  const world = deserialize(parsed);
  return { version: SAVE_VERSION, label: String((parsed as Record<string, unknown>).label ?? ''), world };
}
