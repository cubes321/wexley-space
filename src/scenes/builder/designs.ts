import type { Blueprint, PartCatalogue } from '../../core/types';
import { blueprintProblem } from './model';

/**
 * Named blueprints saved in localStorage under `wexley.blueprint.<name>`. The store is passed in
 * (window.localStorage in the game, a fake in tests); every access is wrapped in try/catch so a
 * full or blocked storage never breaks the builder.
 */

export const BLUEPRINT_KEY_PREFIX = 'wexley.blueprint.';

export type KeyValueStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;

/** The browser's localStorage, or null if it is unavailable (private mode, blocked, no DOM). */
export function browserStore(): KeyValueStore | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** Saved design names, sorted. */
export function listDesigns(store: KeyValueStore | null): string[] {
  if (!store) return [];
  try {
    const names: string[] = [];
    for (let i = 0; i < store.length; i++) {
      const key = store.key(i);
      if (key?.startsWith(BLUEPRINT_KEY_PREFIX)) names.push(key.slice(BLUEPRINT_KEY_PREFIX.length));
    }
    return names.sort((a, b) => a.localeCompare(b));
  } catch {
    return [];
  }
}

/** Save under the blueprint's name (overwriting). Returns false if storage refused. */
export function saveDesign(store: KeyValueStore | null, bp: Blueprint): boolean {
  if (!store || !bp.name.trim()) return false;
  try {
    store.setItem(BLUEPRINT_KEY_PREFIX + bp.name, JSON.stringify(bp));
    return true;
  } catch {
    return false;
  }
}

/** Load a saved design, or an error message if it is missing or no longer valid. */
export function loadDesign(
  store: KeyValueStore | null,
  name: string,
  catalogue: PartCatalogue,
): { blueprint: Blueprint } | { error: string } {
  if (!store) return { error: 'Storage is unavailable.' };
  let raw: string | null;
  try {
    raw = store.getItem(BLUEPRINT_KEY_PREFIX + name);
  } catch {
    return { error: 'Storage is unavailable.' };
  }
  if (raw === null) return { error: `No design called "${name}".` };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { error: `Design "${name}" is corrupted.` };
  }
  const problem = blueprintProblem(parsed, catalogue);
  if (problem) return { error: `Design "${name}" cannot be loaded: ${problem}` };
  return { blueprint: parsed as Blueprint };
}

export function deleteDesign(store: KeyValueStore | null, name: string): boolean {
  if (!store) return false;
  try {
    store.removeItem(BLUEPRINT_KEY_PREFIX + name);
    return true;
  } catch {
    return false;
  }
}
