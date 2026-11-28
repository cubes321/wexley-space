import { signal } from '@preact/signals';
import type { Blueprint, PartDef, SaveGame, SimEvent, VesselId, World } from '../core/types';
import { canRecover, clearLaunchSite, emptyWorldState, recoverVessel, VESSEL_NAME_MAX } from '../core/world';
import * as career from '../career';
import type { CareerNotice, CareerResult, CareerState, ProgrammeMode } from '../career';
import { careerReportLines, moneyLines, scienceLines } from '../career/memo';
import type { CareerPort } from '../career/port';
import { tutorialFacts } from '../career/tutorial/facts';
import { dismissHint, hintById, newTutorialState, readTutorialState, setTutorialOff, stepTutorial, type Hint, type TutorialState } from '../career/tutorial/hints';
import {
  deserialize,
  isCrewed,
  isObject,
  makeProgrammeSave,
  newProgrammeMeta,
  programmeToText,
  serialize,
  type ProgrammeMeta,
  type ProgrammeSave,
  type ProgrammeStats,
  type SaveCheck,
} from '../core/save';
import { flightMemo, newRecord, observeRecord, type FlightRecord, type Memo } from './flightRecord';
import { loadFixture } from './fixtures';
import { trainingFacts } from './training/facts';
import * as training from './training/steps';
import { assessDeparture, padOccupants, type Departure } from './programmeOps';
import { browserStore, MANUAL_SLOTS, SaveStore, slotName, type KeyValueStore, type SlotId, type SlotInfo } from './saves';
import { observeStats, programmeMemo, programmeSummaryLine } from './stats';

export { STORAGE_KEYS, memoryStore, browserStore, type KeyValueStore } from './saves';

/**
 * The player's space programme around the world (S5, rebuilt by S11).
 *
 * - **The programme**: a name and lifetime statistics alongside the world. `programme` is null
 *   for a debug world (a fixture or a deep link), and then nothing is ever written to storage.
 * - **Saves**: an autosave ("Continue"), the quicksave (F5 / F9) and three manual slots, all
 *   version-2 programme saves (see `saves.ts`); export / import as text.
 * - **Flights**: launching (snapshots for "revert"), the record for the post-flight memo,
 *   recovery, and leaving a flight for the hub (the vessel stays in the world).
 * - **The fleet**: fly, rename, recover and terminate any vessel from the tracking station.
 *
 * It changes the world only by replacing `world.state` with a loaded snapshot, through core
 * functions and `World` methods (spawnOnPad, switchVessel, releaseActiveVessel, renameVessel,
 * removeVessel, recoverVessel, clearLaunchSite).
 *
 * Revert rules: "Revert to launch" restores the world exactly as it was when the current rocket
 * was put on the pad: every other vessel and the clock go back too. The snapshots belong to one
 * flight and are dropped when the player leaves that flight for the hub, recovers it, or flies
 * a different vessel from the tracking station.
 */

/** A revert snapshot: the world and the statistics as they were. */
export interface RevertPoint {
  save: SaveGame;
  stats: ProgrammeStats;
  /** The career as it was (null in sandbox): reverting never makes or loses money. */
  career: CareerState | null;
}

/** A career notice on its way to the screen as a toast. */
export interface Toast extends CareerNotice {
  id: number;
}

/** What the programme save carries for the app (`ProgrammeSave.app`). */
export interface SessionData {
  launch: RevertPoint | null;
  preLaunch: RevertPoint | null;
  record: FlightRecord | null;
  /** Career mode: the onboarding memos' progress (S15). Kept out of the revert snapshots. */
  tutorial?: TutorialState | null;
  /**
   * Records of flights left for the hub with the vessel still in the world, so that flying it
   * again from the tracking station picks the flight up where it was (its number, highlights and
   * money). Absent in older saves.
   */
  shelved?: FlightRecord[];
}

export type Result = { ok: true; message: string } | { ok: false; message: string };

/** Wall-clock seconds between automatic saves triggered by orbit or landing. */
const AUTOSAVE_GAP_MS = 20_000;

/** How the app labels saves (the core never reads the clock). */
const stamp = (what: string): string => `${what} · ${new Date().toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' })}`;

const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

export class GameSession {
  /** The programme being played; null for a debug world (never saved). */
  programme: ProgrammeMeta | null = null;
  /** State at the moment the current rocket was put on the pad ("Revert to launch"). */
  private launch: RevertPoint | null = null;
  /** State just before that ("Revert to builder"). */
  private preLaunch: RevertPoint | null = null;
  /** Highlights of the current flight. */
  record: FlightRecord | null = null;
  /** Records of flights left unattended, by vessel (see `SessionData.shelved`). */
  private shelved: FlightRecord[] = [];
  /** Memo shown over whatever scene is up (post-flight summary). null = none. */
  readonly memo = signal<Memo | null>(null);
  /** Bumped whenever the programme, the fleet or the saves change (UI refresh). */
  readonly revision = signal(0);
  /** Career state; null in sandbox (and for a debug world). See `src/career`. */
  career: CareerState | null = null;
  /** Career notices waiting to be shown (newest last); the overlay shows and dismisses them. */
  readonly toasts = signal<Toast[]>([]);
  private toastSeq = 1;
  /** Sim events since the last observe(), for the career. */
  private careerEvents: SimEvent[] = [];
  /** The last save problem, for a notice; null when the last write worked. */
  readonly saveError = signal<string | null>(null);
  readonly saves: SaveStore;
  /** Ids of crewed vessels as of the last observe(), to count losses. */
  private crewed = new Set<VesselId>();
  private lastAutosave = -Infinity;
  /** An autosave to write after the next world step (once an abandoned vessel is gone). */
  private pendingAutosave: string | null = null;
  /** Career mode: the onboarding memos (null in sandbox and for a debug world). See `src/career/tutorial`. */
  tutorial: TutorialState | null = null;
  /** The onboarding memo on screen, or null. */
  readonly hint = signal<Hint | null>(null);
  /** The scene on screen (the app tells the session; the hints depend on it). */
  private sceneName: string | null = null;
  /** Career mode: who was aboard each vessel lost this session (for the incident report). */
  private lostCrew = new Map<VesselId, string[]>();
  /**
   * Flight Training (`src/app/training`): the guided first flight, on a test world outside any
   * programme. Null when not training; every way of replacing the world ends it.
   */
  training: training.TrainingState | null = null;
  /** What the training card shows (null when not training); replaced whenever any of it changes. */
  readonly trainingView = signal<TrainingView | null>(null);
  /** "Keep flying" after the lesson: the card is put away, but this is still a training flight. */
  private trainingCardAway = false;

  constructor(
    private readonly world: World,
    store: KeyValueStore = browserStore(),
    private readonly now: () => number = () => Date.now(),
  ) {
    const check: SaveCheck = { system: world.system, catalogue: world.catalogue };
    this.saves = new SaveStore(store, world.system, check);
  }

  private get check(): SaveCheck {
    return { system: this.world.system, catalogue: this.world.catalogue };
  }

  private get home(): string {
    return this.world.system.launchSite.bodyId;
  }

  private bump(): void {
    this.revision.value++;
  }

  /** Is a real (saved) programme running? */
  get active(): boolean {
    return this.programme !== null;
  }

  get mode(): ProgrammeMode {
    return this.career ? 'career' : 'sandbox';
  }

  private get careerCtx(): career.CareerContext {
    return { system: this.world.system, catalogue: this.world.catalogue };
  }

  /** Career mode: the crew aboard a vessel, as "Name (Title)". */
  private crewAboard(id: VesselId): string[] {
    return this.career ? this.career.crew.roster.filter((m) => m.status === 'assigned' && m.vesselId === id).map((m) => `${m.name} (${m.title})`) : [];
  }

  /** The career loses a vessel: remember who was aboard for the memo, then tell the career. */
  private loseVessel(id: VesselId, ut: number): void {
    if (!this.career) return;
    const aboard = this.crewAboard(id);
    if (aboard.length) this.lostCrew.set(id, aboard);
    this.toast(career.vesselLost(this.career, id, ut, this.careerCtx));
  }

  /** Show career notices as toasts. */
  private toast(notices: CareerNotice[]): void {
    if (notices.length === 0) return;
    const next = [...this.toasts.value, ...notices.map((n) => ({ ...n, id: this.toastSeq++ }))];
    this.toasts.value = next.slice(-6);
    this.bump();
  }

  /** A plain notice for the toasts (for the app: a refused launch, say). */
  notify(text: string, kind: CareerNotice['kind'] = 'info'): void {
    this.toast([{ kind, text }]);
  }

  dismissToast(id: number): void {
    this.toasts.value = this.toasts.value.filter((t) => t.id !== id);
  }

  /**
   * What the builder and tracking station may ask of the career (`ctx.career`); null in sandbox.
   * A fresh object each time: read it when drawing, do not keep it.
   */
  get careerPort(): CareerPort | null {
    const c = this.career;
    if (!c) return null;
    const ctx = this.careerCtx;
    return {
      funds: c.funds,
      science: c.science,
      partPrice: (def: PartDef) => career.partPrice(def),
      lockedReason: (defId: string) => career.lockedReason(c, defId, ctx),
      checkLaunch: (bp: Blueprint) => career.checkLaunch(c, bp, ctx),
      recoveryEstimate: (id: string) => {
        const v = this.world.state.vessels.find((x) => x.id === id);
        if (!v || !canRecover(this.world.system, v)) return null;
        const e = career.recoveryEstimate(v, ctx, this.world.state.ut);
        return { refund: e.refund, label: e.label, fraction: e.fraction };
      },
    };
  }

  /** Run a career action from a scene (accept / decline / abandon a contract, buy tech, hire): toasts and autosave. */
  careerAction(act: (c: CareerState, ut: number) => CareerResult, reason: string): CareerResult {
    if (!this.career) return { ok: false, message: 'This is a sandbox programme: there is nothing to sign.' };
    const r = act(this.career, this.world.state.ut);
    if (r.ok) {
      this.toast(r.notices);
      this.updateTutorial();
      this.autosave(reason);
    }
    this.bump();
    return r;
  }

  /** False when the browser refuses storage: saves last only until the page closes. */
  get persistent(): boolean {
    return this.saves.kv.persistent !== false;
  }

  // --- The programme -----------------------------------------------------------------------------

  /** Start a fresh programme: an empty world at ut 0. Overwrites the autosave. */
  newProgramme(name: string, mode: ProgrammeMode = 'sandbox'): void {
    this.endTraining();
    this.world.state = emptyWorldState();
    this.programme = newProgrammeMeta(name, this.home, mode);
    // A fresh seed per programme (the app may read the clock; the career may not): founders,
    // hires and generated contracts differ from one career to the next.
    this.career = mode === 'career' ? career.newCareer(this.world.state.ut, Math.floor(this.now()) >>> 0) : null;
    this.tutorial = mode === 'career' ? newTutorialState() : null;
    this.lostCrew.clear();
    this.hint.value = null;
    this.toasts.value = [];
    this.careerEvents = [];
    this.saves.remove('quick'); // F9 must not load the previous programme
    this.clearFlight();
    this.shelved = [];
    this.memo.value = null;
    this.lastAutosave = -Infinity;
    this.autosave('New programme', true);
    this.bump();
  }

  /** Rename the programme. */
  renameProgramme(name: string): void {
    if (!this.programme || !name.trim()) return;
    this.programme.name = name.trim().slice(0, 60);
    this.autosave('Programme renamed');
  }

  private summaryLine(): string | undefined {
    return this.programme ? programmeSummaryLine(this.programme, this.world.state, this.world.system, this.world.catalogue) : undefined;
  }

  /** The programme memo for the hub, or null for a debug world. */
  programmeMemo(): Memo | null {
    if (!this.programme) return null;
    const memo = programmeMemo(this.programme, this.world.state, this.world.system, this.world.catalogue);
    if (this.career) memo.lines.unshift(...careerReportLines(this.career));
    return memo;
  }

  /**
   * Make this save the running programme. Returns an error (and changes nothing) if its career
   * records are damaged: a broken career is refused, never quietly played as a sandbox.
   */
  private adopt(save: ProgrammeSave, legacySession: unknown = undefined): string | null {
    let c: CareerState | null = null;
    if (save.programme.mode === 'career') {
      try {
        c = career.readCareer(save.career);
      } catch (e) {
        return (e as Error).message;
      }
    }
    this.endTraining();
    this.career = c;
    this.toasts.value = [];
    this.careerEvents = [];
    this.world.state = save.world;
    this.programme = save.programme;
    const data = legacySession !== undefined ? this.readLegacySession(legacySession, save.programme.stats) : this.readSessionData(save.app);
    this.launch = data.launch;
    this.preLaunch = data.preLaunch;
    this.record = data.record;
    this.shelved = data.shelved ?? [];
    this.tutorial = c ? readTutorialState(data.tutorial) : null;
    this.lostCrew.clear();
    this.hint.value = null;
    this.memo.value = null;
    this.crewed.clear();
    this.lastAutosave = -Infinity;
    this.pendingAutosave = null;
    this.bump();
    return null;
  }

  private readRevertPoint(x: unknown): RevertPoint | null {
    if (!isObject(x) || !isObject(x.stats)) return null;
    try {
      const world = deserialize(x.save, this.check);
      // A career programme's snapshot must carry its career; one that does not cannot be reverted to.
      const c = this.career ? career.readCareer(x.career) : null;
      return { save: { version: 1, label: String((x.save as { label?: unknown }).label ?? ''), world }, stats: copy(x.stats) as unknown as ProgrammeStats, career: c };
    } catch {
      return null;
    }
  }

  private readSessionData(app: unknown): SessionData {
    if (!isObject(app)) return { launch: null, preLaunch: null, record: null };
    const isRecord = (x: unknown): x is FlightRecord => isObject(x) && typeof x.vesselId === 'string' && typeof x.vesselName === 'string' && Array.isArray(x.bodies);
    const record = isRecord(app.record) ? copy(app.record) : null;
    const shelved = Array.isArray(app.shelved) ? app.shelved.filter(isRecord).map(copy) : [];
    return {
      launch: this.readRevertPoint(app.launch),
      preLaunch: this.readRevertPoint(app.preLaunch),
      record,
      tutorial: app.tutorial === undefined ? null : readTutorialState(app.tutorial),
      shelved,
    };
  }

  /** Wave 2 kept `{ launch, preLaunch, record }` of bare version-1 saves under `wexley.session`. */
  private readLegacySession(x: unknown, stats: ProgrammeStats): SessionData {
    if (!isObject(x)) return { launch: null, preLaunch: null, record: null };
    const wrap = (s: unknown) => this.readRevertPoint({ save: s, stats });
    const record = isObject(x.record) && typeof x.record.vesselId === 'string' ? (copy(x.record) as unknown as FlightRecord) : null;
    return { launch: wrap(x.launch), preLaunch: wrap(x.preLaunch), record };
  }

  private sessionData(): SessionData {
    const shelved = this.shelvedRecords();
    return { launch: this.launch, preLaunch: this.preLaunch, record: this.record, ...(this.tutorial ? { tutorial: this.tutorial } : {}), ...(shelved.length ? { shelved } : {}) };
  }

  /** The shelved records whose vessels are still in the world (the rest are dropped). */
  private shelvedRecords(): FlightRecord[] {
    const ids = new Set(this.world.state.vessels.map((v) => v.id));
    this.shelved = this.shelved.filter((r) => ids.has(r.vesselId) && r.vesselId !== this.record?.vesselId);
    return this.shelved;
  }

  /** Put a flight's record aside while its vessel stays in the world unattended. */
  private shelve(rec: FlightRecord): void {
    if (!this.world.state.vessels.some((v) => v.id === rec.vesselId)) return;
    this.shelved = [...this.shelved.filter((r) => r.vesselId !== rec.vesselId), rec];
  }

  /** Take a vessel's shelved record back (null if it has none). */
  private unshelve(id: VesselId): FlightRecord | null {
    const rec = this.shelved.find((r) => r.vesselId === id) ?? null;
    if (rec) this.shelved = this.shelved.filter((r) => r !== rec);
    return rec;
  }

  /**
   * The ledger entries that belong in a flight's memo: everything since its launch charge, or,
   * for a flight picked up again from the tracking station (other flights have been flown since),
   * only the entries about its vessel.
   */
  private flightLedger(rec: FlightRecord | null, from: number): CareerState['ledger'] {
    if (!this.career) return [];
    const all = career.ledgerSince(this.career, from);
    return rec?.resumed ? all.filter((e) => e.vesselId === rec.vesselId) : all;
  }

  /** The running programme as a save. */
  snapshot(label: string): ProgrammeSave | null {
    if (!this.programme) return null;
    return makeProgrammeSave(this.world.state, this.programme, label, this.sessionData(), this.career);
  }

  // --- Saves -------------------------------------------------------------------------------------

  /**
   * Write the autosave. Skipped for a debug world, and (unless `force`) if one was written by an
   * automatic trigger in the last 20 s. Returns an error message, or null.
   */
  autosave(reason: string, force = true): string | null {
    const save = this.snapshot(stamp(`Autosave · ${reason}`));
    if (!save) return null;
    const t = this.now();
    if (!force && t - this.lastAutosave < AUTOSAVE_GAP_MS) return null;
    this.lastAutosave = t;
    const err = this.saves.write('auto', save);
    this.saveError.value = err;
    this.bump();
    return err;
  }

  /** Slot list for the save / load panels (autosave, quicksave, the manual slots). */
  slotList(ids?: SlotId[]): SlotInfo[] {
    void this.revision.value; // re-read when saves change
    return this.saves.list(ids);
  }

  /** What "Continue" would load: the autosave, else a Wave 2 save. */
  continueInfo(): { label: string; programmeName: string } | { error: string } | null {
    const r = this.saves.read('auto');
    if (r.ok) return { label: r.save.label, programmeName: r.save.programme.name };
    if (!('empty' in r)) return { error: r.error };
    const legacy = this.saves.readLegacy();
    if (!legacy) return null;
    if ('error' in legacy) return { error: legacy.error };
    return { label: legacy.save.label, programmeName: legacy.save.programme.name };
  }

  /** Resume the programme from the autosave (or migrate a Wave 2 save). */
  continueProgramme(): Result {
    const r = this.saves.read('auto');
    if (r.ok) {
      const err = this.adopt(r.save);
      if (err) return { ok: false, message: `The autosave could not be read: ${err}` };
      return { ok: true, message: 'Programme resumed. Nobody noticed you were gone.' };
    }
    if (!('empty' in r)) return { ok: false, message: `The autosave could not be read: ${r.error}` };
    const legacy = this.saves.readLegacy();
    if (!legacy) return { ok: false, message: 'No programme on file.' };
    if ('error' in legacy) return { ok: false, message: `The old save could not be read: ${legacy.error}` };
    const err = this.adopt(legacy.save, legacy.session);
    if (err) return { ok: false, message: `The old save could not be read: ${err}` };
    this.autosave('Migrated from an older save');
    return { ok: true, message: 'An older save was migrated to the new filing system.' };
  }

  saveToSlot(id: (typeof MANUAL_SLOTS)[number] | 'quick', label?: string): Result {
    const name = this.programme?.name ?? 'Programme';
    const save = this.snapshot(stamp(label?.trim() || name));
    if (!save) return { ok: false, message: 'Nothing to save: this is a debug world, not a programme.' };
    const err = this.saves.write(id, save);
    this.saveError.value = err;
    this.bump();
    return err ? { ok: false, message: err } : { ok: true, message: `Saved to ${slotName(id)}. Filed in triplicate.` };
  }

  loadSlot(id: SlotId): Result {
    const r = this.saves.read(id);
    if (!r.ok) return { ok: false, message: r.error };
    const err = this.adopt(r.save);
    if (err) return { ok: false, message: err };
    this.autosave(`Loaded ${slotName(id)}`);
    return { ok: true, message: `${slotName(id)} loaded. Previous timeline archived.` };
  }

  /** The running programme as text for a file. */
  exportText(): string | null {
    const save = this.snapshot(stamp(`Export · ${this.programme?.name ?? ''}`));
    return save ? programmeToText(save, true) : null;
  }

  /** Load a programme from exported text (any supported version). Becomes the running programme. */
  importText(text: string): Result {
    const r = this.saves.readText(text);
    if (!r.ok) return { ok: false, message: r.error };
    const err = this.adopt(r.save);
    if (err) return { ok: false, message: err };
    this.autosave('Imported');
    return { ok: true, message: `Imported "${r.save.programme.name}". Compliance has stamped it.` };
  }

  /** Returns a message for the HUD. */
  quicksave(): string {
    if (this.training) return 'Quicksaves are not part of Flight Training. Restart it from the Esc menu instead.';
    const r = this.saveToSlot('quick', 'Quicksave');
    if (!r.ok) return r.message;
    this.autosave('Quicksave');
    return this.persistent ? 'Quicksaved. Filed in triplicate.' : 'Quicksaved, but only until the page closes: browser storage is blocked.';
  }

  /** Returns a message for the HUD. */
  quickload(): string {
    if (this.training) return 'No quickload during Flight Training. Restart it from the Esc menu instead.';
    const r = this.saves.read('quick');
    if (!r.ok) return 'empty' in r ? 'No quicksave on file.' : `No quickload: ${r.error}`;
    const err = this.adopt(r.save);
    if (err) return `No quickload: ${err}`;
    return 'Quickload complete. Previous timeline archived.';
  }

  // --- Launch and revert -------------------------------------------------------------------------

  private revertPoint(label: string): RevertPoint {
    return {
      save: serialize(this.world, label),
      stats: copy(this.programme?.stats ?? newProgrammeMeta('', this.home).stats),
      career: this.career ? career.copyCareer(this.career) : null,
    };
  }

  /** Vessels standing on the launch pad. */
  padOccupants() {
    return padOccupants(this.world.state, this.world.system);
  }

  /**
   * Clear the pad before a launch: 'recover' counts them as recovered (with a memo for a flown
   * one), 'scrap' as terminated. Returns how many were removed.
   */
  clearPad(how: 'recover' | 'scrap'): number {
    const occupants = this.padOccupants();
    for (const v of occupants) {
      if (how === 'recover') this.recoverById(v.id, false);
      else this.terminate(v.id);
    }
    return occupants.length;
  }

  /** In career mode, may this rocket be launched? (Always yes in sandbox.) */
  checkLaunch(blueprint: Blueprint): career.LaunchCheck {
    return this.career ? career.checkLaunch(this.career, blueprint, this.careerCtx) : { ok: true, cost: 0 };
  }

  /**
   * Clear the pad, put the rocket on it, remember both states and autosave. In career mode the
   * rocket is charged for (and refused, changing nothing, if it cannot be afforded).
   */
  launchRocket(blueprint: Blueprint): Result {
    const check = this.checkLaunch(blueprint);
    if (!check.ok) return { ok: false, message: check.reason };
    this.memo.value = null;
    // Leaving whatever was being flown: it stays where it is (the hub flow checks safety first).
    if (this.world.state.activeVesselId !== null) this.world.releaseActiveVessel();
    this.preLaunch = this.revertPoint('Before launch');
    const removed = clearLaunchSite(this.world);
    if (this.programme) this.programme.stats.vesselsTerminated += removed.length;
    // Anything still on the pad is scrapped where it stands: its crew walk back to their desks.
    if (this.career) for (const id of removed) this.toast([...career.standDown(this.career, id), ...career.vesselLost(this.career, id, this.world.state.ut, this.careerCtx)]);
    // The flight being left (if its vessel is still in the world) can be picked up again later.
    if (this.record) this.shelve(this.record);
    const id = this.world.spawnOnPad(blueprint);
    if (this.programme) this.programme.stats.flightsLaunched++;
    const v = this.world.state.vessels.find((x) => x.id === id)!;
    // Charged before the "launch" snapshot, so reverting to launch does not refund it (and
    // reverting to the builder, before the charge, does).
    const ledgerFrom = this.career?.counters.ledgerSeq;
    if (this.career) this.toast(career.launched(this.career, v, blueprint, this.world.state.ut, this.careerCtx));
    this.launch = this.revertPoint(stamp(`On the pad: ${blueprint.name}`));
    this.record = newRecord(v, this.programme?.stats.flightsLaunched);
    if (ledgerFrom !== undefined) this.record.ledgerFrom = ledgerFrom;
    this.autosave(`On the pad: ${blueprint.name}`);
    this.bump();
    return { ok: true, message: check.cost > 0 ? `${blueprint.name} is on the pad. ${career.formatFunds(-check.cost)} charged.` : `${blueprint.name} is on the pad.` };
  }

  get canRevertToLaunch(): boolean {
    return this.launch !== null;
  }

  /** How many vessels "Revert to launch" brings back (null when it is not available). */
  get launchVesselCount(): number | null {
    return this.launch ? this.launch.save.world.vessels.length : null;
  }

  get canRevertToBuilder(): boolean {
    return this.preLaunch !== null;
  }

  private restore(p: RevertPoint): void {
    this.world.state = deserialize(p.save, this.check);
    if (this.programme) this.programme.stats = copy(p.stats);
    if (this.career && p.career) this.career = career.copyCareer(p.career);
    this.careerEvents = [];
    this.crewed.clear();
    this.bump();
  }

  /** Back to the moment the rocket was put on the pad: every vessel and the clock go back too. */
  revertToLaunch(): boolean {
    if (!this.launch) return false;
    this.restore(this.launch);
    const v = this.world.state.vessels.find((x) => x.id === this.world.state.activeVesselId);
    const ledgerFrom = this.record?.ledgerFrom;
    this.record = v ? newRecord(v, this.programme?.stats.flightsLaunched) : null;
    if (this.record && ledgerFrom !== undefined) this.record.ledgerFrom = ledgerFrom;
    this.memo.value = null;
    return true;
  }

  /** Back to just before the launch (the rocket was never built). */
  revertToBuilder(): boolean {
    if (!this.preLaunch) return false;
    this.restore(this.preLaunch);
    this.clearFlight();
    this.memo.value = null;
    this.autosave('Reverted to the builder');
    return true;
  }

  /** Treat the current state as the start of a flight (fixtures, debug). Not a programme. */
  adoptCurrentState(): void {
    this.endTraining();
    this.programme = null;
    this.career = null;
    this.tutorial = null;
    this.hint.value = null;
    this.toasts.value = [];
    this.careerEvents = [];
    this.launch = this.revertPoint('Fixture');
    this.preLaunch = null;
    this.shelved = [];
    const v = this.world.state.vessels.find((x) => x.id === this.world.state.activeVesselId);
    this.record = v ? newRecord(v) : null;
    this.crewed.clear();
    this.bump();
  }

  private clearFlight(): void {
    this.launch = null;
    this.preLaunch = null;
    this.record = null;
  }

  // --- While the world runs --------------------------------------------------------------------

  /** Called after every batch of world steps. */
  observe(): void {
    const s = this.world.state;
    if (this.record && s.vessels.some((x) => x.id === this.record!.vesselId)) {
      const wasOrbit = this.record.reachedOrbit;
      observeRecord(this.record, s, this.world.system);
      // Counted once per launched flight (a vessel picked up again from tracking has no flightNumber).
      if (!wasOrbit && this.record.reachedOrbit && this.programme && this.record.flightNumber) {
        this.programme.stats.orbitsAchieved++;
        this.autosave(`In orbit: ${this.record.vesselName}`, false);
      }
    } else if (!this.record) {
      const v = s.vessels.find((x) => x.id === s.activeVesselId);
      if (v) this.record = newRecord(v);
    }
    if (this.programme) observeStats(this.programme.stats, s, this.world.system, this.world.catalogue);
    if (this.career) {
      const events = this.careerEvents;
      this.careerEvents = [];
      const notices = career.observe(this.career, s, events, this.world.system, this.world.catalogue);
      if (notices.length > 0) {
        this.toast(notices);
        if (notices.some((n) => n.kind === 'contract' || n.kind === 'allocation')) this.autosave(notices[0].text, false);
      }
    } else {
      this.careerEvents = [];
    }
    this.crewed.clear();
    for (const v of s.vessels) if (isCrewed(v, this.world.catalogue)) this.crewed.add(v.id);
    this.updateTutorial();
    this.updateTraining();
    if (this.pendingAutosave) {
      const reason = this.pendingAutosave;
      this.pendingAutosave = null;
      this.autosave(reason);
    }
  }

  /** Sim events, before observe(): losses and the landing autosave. */
  onEvents(events: SimEvent[]): void {
    let changed = false;
    if (this.career) this.careerEvents.push(...events);
    for (const e of events) {
      // In order: a pod staged away takes its crew before a loss in the same batch is counted.
      if (e.type === 'vesselSplit' && this.career) this.toast(career.vesselSplit(this.career, e.vesselId, e.newVesselId, this.world.state, this.careerCtx));
      if (e.type === 'vesselRemoved' && this.career) this.loseVessel(e.vesselId, e.ut);
      if (e.type === 'vesselRemoved' && this.crewed.has(e.vesselId)) {
        this.crewed.delete(e.vesselId);
        if (this.programme) this.programme.stats.vesselsLost++;
        changed = true;
      } else if (e.type === 'landed' && e.vesselId === this.world.state.activeVesselId && (this.record?.maxAltitude ?? 0) > 100) {
        const v = this.world.state.vessels.find((x) => x.id === e.vesselId);
        this.autosave(`Landed: ${v?.name ?? 'vessel'}`, false);
      }
    }
    if (changed) this.bump();
  }

  // --- Flights and the fleet ---------------------------------------------------------------------

  get canRecover(): boolean {
    if (this.training) return false; // there is no programme to recover it to
    const s = this.world.state;
    return canRecover(this.world.system, s.vessels.find((x) => x.id === s.activeVesselId));
  }

  canRecoverVessel(id: VesselId): boolean {
    return canRecover(this.world.system, this.world.state.vessels.find((x) => x.id === id));
  }

  /** Recover the active vessel and post the flight memo. Returns false if it cannot be recovered. */
  recover(): boolean {
    const id = this.world.state.activeVesselId;
    return id !== null && this.recoverById(id);
  }

  /** Recover any vessel landed on the home world (the tracking station's Recover). */
  recoverById(id: VesselId, withMemo = true): boolean {
    const v = this.world.state.vessels.find((x) => x.id === id);
    if (!v) return false;
    const current = this.record?.vesselId === id;
    // Recovered from the tracking station after being left: its shelved record still tells the flight.
    const shelvedRec = current ? undefined : this.shelved.find((r) => r.vesselId === id);
    const rec = current ? this.record : shelvedRec ? { ...shelvedRec, resumed: true } : null;
    if (rec) observeRecord(rec, this.world.state, this.world.system);
    const crewed = isCrewed(v, this.world.catalogue);
    const name = v.name;
    if (!canRecover(this.world.system, v)) return false;
    // The career sees the vessel before it leaves the world (refund, "recover" conditions).
    const before = this.career?.counters.ledgerSeq;
    // A flight picked up again from the tracking station has no launch in this record: the
    // career's flight account still knows what the launch cost.
    const account = this.career?.economy.flights.find((f) => f.vesselId === id);
    const crewNames = this.crewAboard(id).map((n) => n.replace(/ \(.*\)$/, ''));
    if (this.career) this.toast(career.recovered(this.career, v, this.world.state.ut, this.careerCtx));
    if (!recoverVessel(this.world, id)) return false;
    if (this.programme && crewed) this.programme.stats.vesselsRecovered++;
    this.crewed.delete(id);
    if (withMemo) {
      const memo: Memo = rec
        ? flightMemo(rec, this.world.system, { kind: 'recovered' }, this.summaryLine())
        : {
            title: 'Asset recovery',
            subject: `RE: ${name}, returned to inventory`,
            lines: [`${name} has been collected from the field and returned to stores.`, 'Logistics would like it known that they were not consulted.'],
            signoff: 'Facilities Management.',
          };
      if (crewNames.length) memo.lines.push(`Flight crew: ${crewNames.join(', ')}, back on the roster with the flight in their records.`);
      const from = rec?.ledgerFrom ?? before;
      if (this.career && from !== undefined) {
        const entries = this.flightLedger(rec, from);
        if (account && !entries.some((e) => e.kind === 'launch')) memo.lines.push(`Original launch cost: ${career.formatFunds(account.cost)} (charged at launch, not counted again below).`);
        memo.lines.push(...moneyLines(entries), ...scienceLines(entries.filter((e) => e.vesselId === id)));
      }
      this.memo.value = memo;
    }
    if (current) this.clearFlight();
    this.unshelve(id);
    this.autosave(`Recovered: ${name}`);
    return true;
  }

  /** Remove a vessel for good (tracking station). */
  terminate(id: VesselId): boolean {
    const v = this.world.state.vessels.find((x) => x.id === id);
    // Scrapped where it stands on the home world: the crew walk home. Anywhere else they are lost with it.
    const walkHome = !!v && v.situation === 'landed' && v.parentBodyId === this.home;
    // The removal event is not passed on: the career is told below, crew walking home first.
    if (!this.world.removeVessel(id, 'terminated')) return false;
    if (this.career && walkHome) this.toast(career.standDown(this.career, id));
    this.loseVessel(id, this.world.state.ut);
    if (this.programme) this.programme.stats.vesselsTerminated++;
    this.crewed.delete(id);
    if (this.record?.vesselId === id) this.clearFlight();
    this.unshelve(id);
    this.autosave('Vessel terminated');
    return true;
  }

  rename(id: VesselId, name: string): boolean {
    if (!this.world.renameVessel(id, name)) return false;
    if (this.record?.vesselId === id) this.record.vesselName = name.trim().slice(0, VESSEL_NAME_MAX);
    this.autosave('Vessel renamed');
    return true;
  }

  /**
   * Take control of a vessel from the tracking station. A vessel flown this way has no launch
   * to revert to (that flight was filed when the player left it).
   */
  fly(id: VesselId): Result {
    const s = this.world.state;
    const v = s.vessels.find((x) => x.id === id);
    if (!v) return { ok: false, message: 'That vessel is no longer on the books.' };
    if (s.activeVesselId === id) return { ok: true, message: `Resuming ${v.name}.` };
    if (!this.world.switchVessel(id)) return { ok: false, message: 'Switch refused: the current vessel is still in flight.' };
    if (this.record?.vesselId !== id) {
      if (this.record) this.shelve(this.record);
      this.clearFlight();
      const shelved = this.unshelve(id);
      this.record = shelved ? { ...shelved, resumed: true } : newRecord(v);
    }
    this.bump();
    return { ok: true, message: `Now flying ${v.name}.` };
  }

  /**
   * Back to 1x while nothing is being flown (entering a scene with no warp readout). Through the
   * world's own method: with no active vessel, releasing it only resets the warp.
   */
  resetWarp(): void {
    const s = this.world.state;
    if (s.activeVesselId === null && s.warpIndex > 0) this.world.releaseActiveVessel();
  }

  /** What happens to the active vessel if the player leaves the flight now. */
  departure(): Departure {
    return assessDeparture(this.world);
  }

  /**
   * Leave the flight for the hub: the active vessel stays in the world unattended (if it is not
   * stable the world will lose it), the flight's revert snapshots are filed away, and the
   * programme is autosaved.
   */
  leaveFlight(): void {
    const d = this.departure();
    this.world.releaseActiveVessel();
    if (this.record && d.kind === 'safe') this.shelve(this.record);
    this.clearFlight();
    if (d.kind === 'doomed') {
      // The world removes it on the next step; save after that, so the loss is on file.
      this.pendingAutosave = `${d.vessel.name} abandoned`;
    } else {
      this.autosave(d.kind === 'safe' ? `${d.vessel.name} left ${d.how === 'landed' ? 'landed' : 'in orbit'}` : 'Back at the hub');
    }
    this.bump();
  }

  // --- Onboarding memos (career mode) --------------------------------------------------------------

  /** The app says which scene is on screen (the hints depend on it). */
  setScene(name: string | null): void {
    this.sceneName = name;
    this.updateTutorial();
    // Training happens in the flight and map views; going anywhere else ends it.
    if (this.training && name !== 'flight' && name !== 'map') this.endTraining();
  }

  // --- Flight Training -------------------------------------------------------------------------------

  /**
   * Start a Flight Training lesson on a test world (never saved; the programme on file is
   * untouched): lesson 1 puts Intern One on the pad, lesson 2 starts with its upper stage in an
   * 80 km orbit. The caller then opens the flight scene.
   */
  startTraining(lesson = 1): void {
    this.autosave('Flight Training'); // the programme in memory (if any) is about to be put aside
    const l = training.LESSONS[lesson - 1] ?? training.LESSONS[0];
    this.world.state = loadFixture(l.fixture, this.world.system, this.world.catalogue);
    this.adoptCurrentState();
    this.training = training.newTraining(l.number);
    this.trainingCardAway = false;
    this.memo.value = null;
    this.updateTraining();
  }

  /** The lesson running (null when not training). */
  get trainingLesson(): training.TrainingLesson | null {
    return this.training ? training.lessonOf(this.training) : null;
  }

  /** What Restart does, for the menus and the toast ("Back on the pad. ..."). */
  get trainingRestartMessage(): string {
    return `${this.trainingLesson?.restartPlace ?? 'Back on the pad'}. Flight Training resumes from the first control.`;
  }

  /** Back to where the lesson started (the pad, or orbit) and its first action step (the reading is not repeated). */
  restartTraining(): void {
    if (!this.training || !this.revertToLaunch()) return;
    training.restartTraining(this.training);
    this.trainingCardAway = false;
    this.updateTraining();
  }

  /**
   * "Keep flying" once the lesson is over: the card and the voice go, but it stays a training
   * flight (the Esc menu still offers only Restart training and Main menu: there is no programme
   * to go back to).
   */
  putTrainingCardAway(): void {
    if (!this.training) return;
    this.trainingCardAway = true;
    this.trainingView.value = null;
  }

  endTraining(): void {
    this.training = null;
    if (this.trainingView.value) this.trainingView.value = null;
  }

  /** The Continue button on a reading step. */
  continueTraining(): void {
    if (!this.training) return;
    training.continueTraining(this.training);
    this.updateTraining();
  }

  /** Say the current instruction again. */
  repeatTrainingLine(): void {
    if (!this.training) return;
    training.repeatLine(this.training);
    this.updateTraining();
  }

  /** Bring the training up to date with the world (after every batch of steps). */
  updateTraining(): void {
    const t = this.training;
    if (!t || this.trainingCardAway) return;
    const s = this.world.state;
    const rec = this.record;
    const flown = !!rec && rec.vesselId === s.activeVesselId && rec.topSpeed > 5;
    const facts = trainingFacts(s, this.world.system, this.world.catalogue, flown);
    training.stepTraining(t, facts);
    const step = training.currentStep(t);
    const readout = facts.vessel && step.readout ? step.readout(facts.vessel) : null;
    const v = this.trainingView.value;
    if (v && v.step === step && v.advisory?.id === (t.advisory ?? undefined) && v.readout === readout && v.cue === t.cue) return;
    const lesson = training.lessonOf(t);
    this.trainingView.value = {
      step,
      advisory: training.currentAdvisory(t) ?? null,
      readout,
      cue: t.cue,
      number: t.step + 1,
      total: lesson.steps.length,
      lesson: lesson.number,
      nextLesson: training.LESSONS[lesson.number] ? lesson.number + 1 : null,
    };
  }

  /** Bring the onboarding memos up to date with the world. */
  updateTutorial(): void {
    const t = this.tutorial;
    if (!this.career || !t) {
      if (this.hint.value) this.hint.value = null;
      return;
    }
    const s = this.world.state;
    const rec = this.record;
    const flown = !!rec && rec.vesselId === s.activeVesselId && rec.topSpeed > 20;
    const doneBefore = t.done.length;
    stepTutorial(t, tutorialFacts({ state: s, system: this.world.system, catalogue: this.world.catalogue, career: this.career, scene: this.sceneName, flightsLaunched: this.programme?.stats.flightsLaunched ?? 0, flown }));
    const h = hintById(t.showing) ?? null;
    if (h !== this.hint.value) this.hint.value = h;
    if (t.done.length !== doneBefore) this.autosave('Onboarding memo filed', false);
  }

  /** The player closed the onboarding memo: it does not come back. */
  dismissHint(): void {
    if (!this.tutorial?.showing) return;
    dismissHint(this.tutorial);
    this.hint.value = null;
    this.autosave('Onboarding memo filed');
  }

  /** Switch the onboarding memos off (or back on). */
  setOnboarding(on: boolean): void {
    if (!this.tutorial) return;
    setTutorialOff(this.tutorial, !on);
    this.updateTutorial();
    this.autosave(on ? 'Onboarding memos on' : 'Onboarding memos off');
    this.bump();
  }

  /** The memo for a flight that ended with the vessel destroyed. */
  lossMemo(reason: string): Memo | null {
    if (!this.record) return null;
    const memo = flightMemo(this.record, this.world.system, { kind: 'lost', reason }, this.summaryLine());
    const crew = this.lostCrew.get(this.record.vesselId);
    if (crew) memo.lines.push(`Crew lost: ${crew.join(', ')}. Their ${crew.length === 1 ? 'plaque has' : 'plaques have'} been ordered for the memorial wall.`);
    if (this.career && this.record.ledgerFrom !== undefined) {
      const entries = this.flightLedger(this.record, this.record.ledgerFrom);
      memo.lines.push(...moneyLines(entries), ...scienceLines(entries.filter((e) => e.vesselId === this.record!.vesselId)));
    }
    return memo;
  }
}

/** What the Flight Training card draws. */
export interface TrainingView {
  step: training.TrainingStep;
  advisory: training.Advisory | null;
  /** A live figure for this step ("Nose: 12° east"), or null. */
  readout: string | null;
  /** The line the instructor should be saying (the app plays it). */
  cue: training.TrainingCue;
  /** 1-based step number, and how many there are in this lesson. */
  number: number;
  total: number;
  /** The lesson (1-based), and the one after it (null after the last). */
  lesson: number;
  nextLesson: number | null;
}
