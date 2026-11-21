import { signal } from '@preact/signals';
import type { Blueprint, SaveGame, World } from '../core/types';
import { canRecover, clearLaunchSite, recoverVessel } from '../core/world';
import { deserialize, SaveError, saveFromJson, saveToJson, serialize } from '../core/save';
import { flightMemo, newRecord, observeRecord, type FlightRecord, type Memo } from './flightRecord';

/**
 * The player's session around the world (S5): launch snapshots for "revert", quicksave and
 * quickload, the autosave on the pad, "continue", recovery, and the record of the current flight
 * for the post-flight memo. It changes the world only by replacing `world.state` with a loaded
 * snapshot or through core functions (spawnOnPad, recoverVessel, clearLaunchSite).
 *
 * localStorage keys:
 *   wexley.save.quick    the quicksave (F5 / F9)
 *   wexley.save.auto     the autosave written when a rocket reaches the pad
 *   wexley.save.latest   'quick' | 'auto': which of the two is newer ("Continue")
 *   wexley.session       { launch, preLaunch, record }: revert snapshots of the current flight
 */

export const STORAGE_KEYS = {
  quick: 'wexley.save.quick',
  auto: 'wexley.save.auto',
  latest: 'wexley.save.latest',
  session: 'wexley.session',
} as const;

export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** localStorage when it works, otherwise a throwaway in-memory store. */
export function browserStore(): KeyValueStore {
  const memory = new Map<string, string>();
  const fallback: KeyValueStore = {
    getItem: (k) => memory.get(k) ?? null,
    setItem: (k, v) => void memory.set(k, v),
  };
  try {
    const ls = globalThis.localStorage;
    if (!ls) return fallback;
    return {
      getItem: (k) => {
        try {
          return ls.getItem(k);
        } catch {
          return fallback.getItem(k);
        }
      },
      setItem: (k, v) => {
        try {
          ls.setItem(k, v);
        } catch {
          fallback.setItem(k, v);
        }
      },
    };
  } catch {
    return fallback;
  }
}

interface SessionSnapshot {
  launch: SaveGame | null;
  preLaunch: SaveGame | null;
  record: FlightRecord | null;
}

/** How the app labels saves (the core never reads the clock). */
const stamp = (what: string): string => `${what} · ${new Date().toLocaleString('en-GB')}`;

export class GameSession {
  /** State at the moment the current rocket was put on the pad ("Revert to launch"). */
  private launch: SaveGame | null = null;
  /** State just before that ("Revert to builder"). */
  private preLaunch: SaveGame | null = null;
  /** Highlights of the current flight. */
  record: FlightRecord | null = null;
  /** Memo shown over whatever scene is up (post-flight summary). null = none. */
  readonly memo = signal<Memo | null>(null);

  constructor(
    private readonly world: World,
    private readonly store: KeyValueStore = browserStore(),
  ) {}

  // --- Launch and revert -------------------------------------------------------------------------

  /** Clear the pad, put the rocket on it, remember both states and autosave. */
  launchRocket(blueprint: Blueprint): void {
    this.memo.value = null;
    this.preLaunch = serialize(this.world, 'Before launch');
    clearLaunchSite(this.world);
    const id = this.world.spawnOnPad(blueprint);
    this.launch = serialize(this.world, stamp(`On the pad: ${blueprint.name}`));
    const v = this.world.state.vessels.find((x) => x.id === id)!;
    this.record = newRecord(v);
    this.writeSave('auto', this.launch);
    this.persistSession();
  }

  get canRevertToLaunch(): boolean {
    return this.launch !== null;
  }

  get canRevertToBuilder(): boolean {
    return this.preLaunch !== null;
  }

  revertToLaunch(): boolean {
    if (!this.launch) return false;
    this.world.state = deserialize(this.launch);
    const v = this.world.state.vessels.find((x) => x.id === this.world.state.activeVesselId);
    this.record = v ? newRecord(v) : null;
    return true;
  }

  revertToBuilder(): boolean {
    if (!this.preLaunch) return false;
    this.world.state = deserialize(this.preLaunch);
    this.record = null;
    return true;
  }

  /** Treat the current state as the start of a flight (fixtures, debug). */
  adoptCurrentState(): void {
    this.launch = serialize(this.world, 'Fixture');
    this.preLaunch = null;
    const v = this.world.state.vessels.find((x) => x.id === this.world.state.activeVesselId);
    this.record = v ? newRecord(v) : null;
  }

  // --- During a flight -------------------------------------------------------------------------------

  /** Called every frame while the world runs. */
  observe(): void {
    const s = this.world.state;
    if (this.record) observeRecord(this.record, s, this.world.system);
    else {
      const v = s.vessels.find((x) => x.id === s.activeVesselId);
      if (v) this.record = newRecord(v);
    }
  }

  get canRecover(): boolean {
    const s = this.world.state;
    return canRecover(this.world.system, s.vessels.find((x) => x.id === s.activeVesselId));
  }

  /** Recover the active vessel and post the flight memo. Returns false if it cannot be recovered. */
  recover(): boolean {
    const id = this.world.state.activeVesselId;
    if (id === null) return false;
    const rec = this.record?.vesselId === id ? this.record : null;
    if (rec) observeRecord(rec, this.world.state, this.world.system);
    if (!recoverVessel(this.world, id)) return false;
    this.memo.value = rec ? flightMemo(rec, this.world.system, { kind: 'recovered' }) : null;
    this.record = null;
    this.launch = null;
    this.preLaunch = null;
    this.persistSession();
    return true;
  }

  /** The memo for a flight that ended with the vessel destroyed. */
  lossMemo(reason: string): Memo | null {
    return this.record ? flightMemo(this.record, this.world.system, { kind: 'lost', reason }) : null;
  }

  // --- Saves ------------------------------------------------------------------------------------------

  private writeSave(slot: 'quick' | 'auto', save: SaveGame): void {
    this.store.setItem(STORAGE_KEYS[slot], saveToJson(save));
    this.store.setItem(STORAGE_KEYS.latest, slot);
  }

  private readSave(slot: 'quick' | 'auto'): SaveGame | null {
    const text = this.store.getItem(STORAGE_KEYS[slot]);
    if (!text) return null;
    try {
      return saveFromJson(text);
    } catch (e) {
      if (e instanceof SaveError) return null;
      throw e;
    }
  }

  private persistSession(): void {
    const snap: SessionSnapshot = { launch: this.launch, preLaunch: this.preLaunch, record: this.record };
    this.store.setItem(STORAGE_KEYS.session, JSON.stringify(snap));
  }

  private restoreSession(): void {
    const text = this.store.getItem(STORAGE_KEYS.session);
    if (!text) return;
    try {
      const snap = JSON.parse(text) as SessionSnapshot;
      this.launch = snap.launch ? { ...snap.launch, world: deserialize(snap.launch) } : null;
      this.preLaunch = snap.preLaunch ? { ...snap.preLaunch, world: deserialize(snap.preLaunch) } : null;
      this.record = snap.record ?? null;
    } catch {
      this.launch = null;
      this.preLaunch = null;
    }
  }

  /** Returns a message for the HUD. */
  quicksave(): string {
    this.writeSave('quick', serialize(this.world, stamp('Quicksave')));
    this.persistSession();
    return 'Quicksaved. Filed in triplicate.';
  }

  /** Returns a message for the HUD. */
  quickload(): string {
    const save = this.readSave('quick');
    if (!save) return 'No quicksave on file.';
    this.world.state = save.world;
    this.restoreSession();
    return 'Quickload complete. Previous timeline archived.';
  }

  /** Label of the save "Continue" would load, or null if there is none. */
  get continueLabel(): string | null {
    const save = this.latestSave();
    return save ? save.label : null;
  }

  private latestSave(): SaveGame | null {
    const first = this.store.getItem(STORAGE_KEYS.latest) === 'auto' ? 'auto' : 'quick';
    return this.readSave(first) ?? this.readSave(first === 'auto' ? 'quick' : 'auto');
  }

  /** Load the newest save. Returns false if there is none. */
  continueGame(): boolean {
    const save = this.latestSave();
    if (!save) return false;
    this.world.state = save.world;
    this.restoreSession();
    return true;
  }
}
