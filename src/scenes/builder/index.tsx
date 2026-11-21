import { render } from 'preact';
import type { GameContext, Scene, SceneMount } from '../../app/scene';
import { ALL_PARTS } from '../../data/parts';
import { BuilderUI } from '../../ui/builder/BuilderUI';
import { createBuilderStore, type BuilderStore } from './store';
import { createWorkspace, type Workspace } from './workspace';

/**
 * The rocket builder (S4). State logic lives in model.ts (pure, unit-tested) behind the signal
 * store in store.ts; workspace.ts draws the rocket with Pixi and turns pointer input into store
 * actions; src/ui/builder holds the Preact panels.
 *
 * Debug handle: `window.__builder` = { store, workspace } while the builder is showing.
 */
export function createScene(): Scene {
  let ctx: GameContext;
  let mount: SceneMount;
  let store: BuilderStore;
  let workspace: Workspace;
  const cleanup: (() => void)[] = [];

  return {
    simulates: false,
    enter(c: GameContext, m: SceneMount) {
      ctx = c;
      mount = m;
      store = createBuilderStore(ctx.catalogue, ctx.system, (bp) => ctx.scenes.launch(bp), undefined, () => ctx.career);
      workspace = createWorkspace(ctx.app, mount.layer, store);
      const parts = ALL_PARTS.filter((p) => ctx.catalogue[p.id]);
      render(<BuilderUI store={store} parts={parts} onGrab={workspace.beginPaletteDrag} onExit={() => ctx.scenes.goTo('hub')} />, mount.ui);

      cleanup.push(ctx.input.on('escape', () => store.cancelHeld()));
      const onKey = (e: KeyboardEvent) => {
        const t = e.target as HTMLElement | null;
        if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
        if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ') {
          e.preventDefault();
          store.undo();
        }
      };
      window.addEventListener('keydown', onKey);
      cleanup.push(() => window.removeEventListener('keydown', onKey));

      const w = window as unknown as { __builder?: unknown };
      w.__builder = { store, workspace };
      cleanup.push(() => delete w.__builder);
    },
    frame() {
      // The builder zooms with its own canvas wheel listener; drop the shared wheel total so it
      // does not leak into the next scene.
      ctx.input.consumeWheel();
      workspace.frame();
    },
    exit() {
      for (const fn of cleanup.splice(0)) fn();
      workspace.destroy();
      render(null, mount.ui);
    },
  };
}
