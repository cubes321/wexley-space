import type { StarSystem } from '../core/types';
import {
  programmeFromText,
  programmeToText,
  SaveError,
  type ProgrammeSave,
  type SaveCheck,
} from '../core/save';

/**
 * Where programme saves live (S11). Every save is a version-2 programme save (see
 * `src/core/save/programme.ts`) stored as JSON text.
 *
 * localStorage keys:
 *   wexley.programme.auto       the autosave ("Continue"): pad, orbit, landing, hub, page hide
 *   wexley.programme.quick      the quicksave (F5 / F9)
 *   wexley.programme.slot.1..3  the three manual slots
 * Read once for migration, never written (Wave 2, format version 1):
 *   wexley.save.quick, wexley.save.auto, wexley.save.latest, wexley.session
 */

export const STORAGE_KEYS = {
  auto: 'wexley.programme.auto',
  quick: 'wexley.programme.quick',
  slot1: 'wexley.programme.slot.1',
  slot2: 'wexley.programme.slot.2',
  slot3: 'wexley.programme.slot.3',
  legacyQuick: 'wexley.save.quick',
  legacyAuto: 'wexley.save.auto',
  legacyLatest: 'wexley.save.latest',
  legacySession: 'wexley.session',
} as const;

export type SlotId = 'auto' | 'quick' | 1 | 2 | 3;
export const MANUAL_SLOTS = [1, 2, 3] as const;
export const ALL_SLOTS: SlotId[] = ['auto', 'quick', 1, 2, 3];

export function slotKey(id: SlotId): string {
  return id === 'auto' ? STORAGE_KEYS.auto : id === 'quick' ? STORAGE_KEYS.quick : `wexley.programme.slot.${id}`;
}

export function slotName(id: SlotId): string {
  return id === 'auto' ? 'Autosave' : id === 'quick' ? 'Quicksave' : `Slot ${id}`;
}

/** A string key-value store. `setItem` throws if the value could not be stored. */
export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  /** False when nothing survives a page reload (storage blocked). */
  readonly persistent?: boolean;
}

/** An in-memory store (tests, or a browser with storage blocked). */
export function memoryStore(): KeyValueStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    persistent: false,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  };
}

/**
 * localStorage, every access in try/catch. Reads that fail return null; writes that fail throw
 * (so a full quota is reported, not mistaken for a save). If localStorage is not available at
 * all, a non-persistent in-memory store.
 */
export function browserStore(): KeyValueStore {
  let ls: Storage | undefined;
  try {
    ls = globalThis.localStorage;
    // Some browsers expose localStorage but throw on use (private modes, blocked cookies).
    const probe = '__wexley_probe__';
    ls?.setItem(probe, '1');
    ls?.removeItem(probe);
  } catch {
    ls = undefined;
  }
  if (!ls) return memoryStore();
  const store = ls;
  return {
    persistent: true,
    getItem: (k) => {
      try {
        return store.getItem(k);
      } catch {
        return null;
      }
    },
    setItem: (k, v) => {
      try {
        store.setItem(k, v);
      } catch (e) {
        throw new SaveError(`The browser refused to store the save (${e instanceof Error ? e.name : 'unknown error'}; storage may be full).`);
      }
    },
    removeItem: (k) => {
      try {
        store.removeItem(k);
      } catch {
        // nothing to do
      }
    },
  };
}

export type ReadResult = { ok: true; save: ProgrammeSave } | { ok: false; error: string } | { ok: false; empty: true; error: string };

export interface SlotInfo {
  id: SlotId;
  name: string;
  status: 'empty' | 'ok' | 'error';
  label: string;
  programmeName?: string;
  ut?: number;
  vessels?: number;
  error?: string;
}

/** Reads and writes programme saves, reporting problems as messages. */
export class SaveStore {
  constructor(
    readonly kv: KeyValueStore,
    private readonly system: StarSystem,
    private readonly check?: SaveCheck,
  ) {}

  private parse(text: string): ProgrammeSave {
    return programmeFromText(text, this.system.launchSite.bodyId, this.check);
  }

  read(id: SlotId): ReadResult {
    const text = this.kv.getItem(slotKey(id));
    if (!text) return { ok: false, empty: true, error: `${slotName(id)} is empty.` };
    return this.readText(text);
  }

  /** Parse and migrate save text (stored or imported). */
  readText(text: string): ReadResult {
    try {
      return { ok: true, save: this.parse(text) };
    } catch (e) {
      if (e instanceof SaveError) return { ok: false, error: e.message };
      return { ok: false, error: `The save could not be read (${e instanceof Error ? e.message : String(e)}).` };
    }
  }

  /** Returns null on success, else a message. */
  write(id: SlotId, save: ProgrammeSave): string | null {
    try {
      this.kv.setItem(slotKey(id), programmeToText(save));
      return null;
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  }

  remove(id: SlotId): void {
    this.kv.removeItem(slotKey(id));
  }

  info(id: SlotId): SlotInfo {
    const r = this.read(id);
    const name = slotName(id);
    if (r.ok) {
      return {
        id,
        name,
        status: 'ok',
        label: r.save.label,
        programmeName: r.save.programme.name,
        ut: r.save.world.ut,
        vessels: r.save.world.vessels.length,
      };
    }
    if ('empty' in r) return { id, name, status: 'empty', label: 'Empty' };
    return { id, name, status: 'error', label: 'Unreadable', error: r.error };
  }

  list(ids: SlotId[] = ALL_SLOTS): SlotInfo[] {
    return ids.map((id) => this.info(id));
  }

  /**
   * The newest Wave 2 (version 1) save, migrated, with the old revert data, or null if there is
   * none. Used only when there is no programme autosave yet.
   */
  readLegacy(): { save: ProgrammeSave; session: unknown } | { error: string } | null {
    const latest = this.kv.getItem(STORAGE_KEYS.legacyLatest) === 'auto' ? STORAGE_KEYS.legacyAuto : STORAGE_KEYS.legacyQuick;
    const other = latest === STORAGE_KEYS.legacyAuto ? STORAGE_KEYS.legacyQuick : STORAGE_KEYS.legacyAuto;
    let firstError: string | null = null;
    for (const key of [latest, other]) {
      const text = this.kv.getItem(key);
      if (!text) continue;
      const r = this.readText(text);
      if (r.ok) {
        let session: unknown = null;
        try {
          session = JSON.parse(this.kv.getItem(STORAGE_KEYS.legacySession) ?? 'null');
        } catch {
          session = null;
        }
        return { save: r.save, session };
      }
      firstError ??= r.error;
    }
    return firstError ? { error: firstError } : null;
  }
}
