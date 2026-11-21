import { batch, computed, signal } from '@preact/signals';
import type { Blueprint, PartCatalogue, StarSystem, Vec2 } from '../../core/types';
import type { CareerPort } from '../../career/port';
import { STARTER_ROCKET } from '../../data/starterRocket';
import {
  browserStore,
  deleteDesign,
  listDesigns,
  loadDesign,
  saveDesign,
  type KeyValueStore,
} from './designs';
import {
  addStage,
  attachAssembly,
  compactStages,
  canStartWith,
  designFromBlueprint,
  emptyDesign,
  findSnap,
  moveToStage,
  newAssembly,
  pickUp,
  placeRoot,
  sizeMismatchNear,
  type SizeMismatch,
  removeStage,
  renameDesign,
  resetStaging,
  toBlueprint,
  type Assembly,
  type Design,
  type Snap,
} from './model';
import { designReport, readoutEnvironments } from './report';

/**
 * The builder's live state, as Preact signals. The UI and the Pixi workspace read these; every
 * change goes through the actions below, which call the pure functions in model.ts.
 *
 * Career mode (S12): `career()` answers prices, funds, locked parts and whether a rocket may
 * launch (it returns null in sandbox, and then nothing about the builder changes). `budget`
 * is the current design's cost against the funds; `launch()` refuses with the career's reason.
 */

/** Where the working design is kept between visits (not one of the named designs). */
const WORKING_KEY = 'wexley.builder.working';
const UNDO_LIMIT = 100;

export type BuilderStore = ReturnType<typeof createBuilderStore>;

export function createBuilderStore(
  catalogue: PartCatalogue,
  system: StarSystem,
  launch: (bp: Blueprint) => void,
  storage: KeyValueStore | null = browserStore(),
  career: () => CareerPort | null = () => null,
) {
  const design = signal<Design>(initialDesign());
  const held = signal<Assembly | null>(null);
  const symmetry = signal(true);
  /** Parts to highlight in the workspace (hovered staging entry). */
  const highlight = signal<string[]>([]);
  const message = signal<{ text: string; kind: 'info' | 'error' } | null>(null);
  const savedNames = signal<string[]>(listDesigns(storage));
  /** Bumped when the workspace should re-frame the camera on the rocket. */
  const fitRequest = signal(0);
  /** Where the per-stage readouts are worked out (S9): a body's surface, or 'vacuum'. */
  const envs = readoutEnvironments(system);
  const readoutEnv = signal<string>(envs[0]?.id ?? 'vacuum');
  const undoStack: Design[] = [];
  /** The design as it was before the held assembly was picked up off it (for cancel). */
  let pickedFrom: Design | null = null;

  const blueprint = computed(() => toBlueprint(design.value));
  const report = computed(() => designReport(blueprint.value, catalogue, system, readoutEnv.value));
  /** Career mode: what the design costs, what is left after it, and whether it may launch. null in sandbox. */
  const budget = computed(() => {
    const c = career();
    if (!c) return null;
    const bp = blueprint.value;
    const check = bp ? c.checkLaunch(bp) : { ok: false as const, cost: 0, reason: 'Nothing to launch.' };
    return { funds: c.funds, cost: check.cost, left: c.funds - check.cost, ok: check.ok, reason: check.ok ? null : check.reason };
  });

  function initialDesign(): Design {
    try {
      const raw = storage?.getItem(WORKING_KEY);
      if (raw) return designFromBlueprint(JSON.parse(raw) as Blueprint, catalogue);
    } catch {
      // Stale or corrupt working copy: fall through to the reference rocket.
    }
    return designFromBlueprint(STARTER_ROCKET, catalogue);
  }

  function persistWorking(d: Design): void {
    try {
      const bp = toBlueprint(d);
      if (bp) storage?.setItem(WORKING_KEY, JSON.stringify(bp));
      else storage?.removeItem(WORKING_KEY);
    } catch {
      // Storage full or blocked: the working copy is a convenience only.
    }
  }

  /** Replace the design, remembering the old one for undo. */
  function commit(next: Design, undoable = true): void {
    const prev = design.value;
    if (next === prev) return;
    if (undoable) {
      undoStack.push(prev);
      if (undoStack.length > UNDO_LIMIT) undoStack.shift();
    }
    design.value = next;
    persistWorking(next);
  }

  function loadBlueprint(bp: Blueprint): void {
    batch(() => {
      held.value = null;
      pickedFrom = null;
      commit(designFromBlueprint(bp, catalogue));
      fitRequest.value++;
    });
  }

  /** Throw the held assembly away and close any stage gaps it left. */
  function binHeld(): void {
    batch(() => {
      held.value = null;
      pickedFrom = null;
      const d = design.value;
      if (!d.autoStaging) commit(compactStages(d), false);
    });
  }

  function say(text: string, kind: 'info' | 'error' = 'info'): void {
    message.value = { text, kind };
  }

  return {
    catalogue,
    design,
    held,
    symmetry,
    highlight,
    message,
    savedNames,
    fitRequest,
    blueprint,
    report,
    budget,
    career,
    envs,
    readoutEnv,

    // --- Parts ---------------------------------------------------------------------------------
    /** Take a fresh part from the palette (replacing anything held). */
    pickFromPalette(defId: string): void {
      if (held.value && !held.value.fresh) binHeld();
      held.value = newAssembly(defId, catalogue);
      pickedFrom = null;
      message.value = null;
    },
    /** Bin whatever is held (dropped on the palette or on empty space). */
    discardHeld: binHeld,
    /** Cancel (Esc, right-click): a picked-up assembly goes back where it was; a new part is dropped. */
    cancelHeld(): void {
      const h = held.value;
      if (h && !h.fresh && pickedFrom) {
        const restore = pickedFrom;
        batch(() => {
          held.value = null;
          pickedFrom = null;
          if (undoStack[undoStack.length - 1] === restore) undoStack.pop();
          commit(restore, false);
        });
        return;
      }
      held.value = null;
      pickedFrom = null;
    },
    /** Where the held assembly would go with its root centre at `point` (null: nowhere). */
    snapFor(point: Vec2, maxDist: number): Snap | null {
      const h = held.value;
      if (!h) return null;
      return findSnap(design.value, catalogue, h, point, maxDist, symmetry.value);
    },
    /** A stack node near `point` the held part would fit but for its size (for the ghost hint). */
    mismatchFor(point: Vec2, maxDist: number): SizeMismatch | null {
      const h = held.value;
      if (!h) return null;
      return sizeMismatchNear(design.value, catalogue, h, point, maxDist, symmetry.value);
    },
    /** Can the held assembly start the (empty) design? */
    canStart(): boolean {
      const h = held.value;
      return !!h && canStartWith(design.value, catalogue, h);
    },
    /**
     * Drop the held assembly with its centre at `point`: attach it if it snaps, start the design
     * if it is empty and this is a command part, otherwise delete it. Returns what happened.
     */
    dropAt(point: Vec2, maxDist: number): 'placed' | 'deleted' | 'none' {
      const h = held.value;
      if (!h) return 'none';
      const d = design.value;
      if (d.parts.length === 0) {
        if (canStartWith(d, catalogue, h)) {
          commit(placeRoot(d, catalogue, h));
          held.value = null;
          pickedFrom = null;
          return 'placed';
        }
        say('The first part must be a command pod or probe core.', 'error');
        binHeld();
        return 'deleted';
      }
      const snap = findSnap(d, catalogue, h, point, maxDist, symmetry.value);
      if (!snap) {
        binHeld();
        return 'deleted';
      }
      held.value = null;
      pickedFrom = null;
      commit(attachAssembly(d, catalogue, h, snap));
      return 'placed';
    },
    /** Pick up a placed part with its subtree (and its mirror partner's, with symmetry on). */
    pickUpPart(partId: string): boolean {
      const r = pickUp(design.value, catalogue, partId, symmetry.value);
      if (!r) return false;
      pickedFrom = design.value;
      batch(() => {
        commit(r.design);
        held.value = r.held;
        message.value = null;
      });
      return true;
    },
    /** Choose where the per-stage readouts are worked out. */
    setReadoutEnv(id: string): void {
      if (envs.some((e) => e.id === id)) readoutEnv.value = id;
    },
    toggleSymmetry(): void {
      symmetry.value = !symmetry.value;
    },
    undo(): void {
      const prev = undoStack.pop();
      if (!prev) return;
      batch(() => {
        held.value = null;
        pickedFrom = null;
        commit(prev, false);
      });
    },
    canUndo: () => undoStack.length > 0,

    // --- Staging -------------------------------------------------------------------------------
    moveToStage(ids: string[], stage: number): void {
      commit(moveToStage(design.value, ids, stage));
    },
    addStage(): void {
      commit(addStage(design.value));
    },
    removeStage(k: number): void {
      commit(removeStage(design.value, k));
    },
    resetStaging(): void {
      commit(resetStaging(design.value, catalogue));
    },

    // --- Designs -------------------------------------------------------------------------------
    rename(name: string): void {
      commit(renameDesign(design.value, name), false);
    },
    newDesign(): void {
      batch(() => {
        held.value = null;
        pickedFrom = null;
        commit(emptyDesign());
        fitRequest.value++;
        say('New initiative opened. Requisition a command part to begin.');
      });
    },
    loadBlueprint,
    loadInternOne(): void {
      loadBlueprint(STARTER_ROCKET);
      say('Loaded the reference rocket, Intern One.');
    },
    save(): boolean {
      const bp = blueprint.value;
      if (!bp) {
        say('Nothing to save yet.', 'error');
        return false;
      }
      const ok = saveDesign(storage, bp);
      savedNames.value = listDesigns(storage);
      if (ok) say(`Saved "${bp.name}". Filed in triplicate.`);
      else say('Could not save: storage is unavailable or full.', 'error');
      return ok;
    },
    load(name: string): boolean {
      const r = loadDesign(storage, name, catalogue);
      if ('error' in r) {
        say(r.error, 'error');
        return false;
      }
      loadBlueprint(r.blueprint);
      say(`Loaded "${name}".`);
      return true;
    },
    deleteSaved(name: string): void {
      deleteDesign(storage, name);
      savedNames.value = listDesigns(storage);
      say(`Deleted "${name}". It never happened.`);
    },

    // --- Launch --------------------------------------------------------------------------------
    launch(): boolean {
      const bp = blueprint.value;
      const errors = report.value.errors;
      if (!bp || errors.length) {
        say(errors[0] ?? 'Nothing to launch.', 'error');
        return false;
      }
      const b = budget.value;
      if (b && !b.ok) {
        say(b.reason ?? 'Launch refused.', 'error');
        return false;
      }
      held.value = null;
      launch(structuredClone(bp));
      return true;
    },
  };
}
