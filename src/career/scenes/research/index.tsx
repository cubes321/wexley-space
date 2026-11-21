import { render } from 'preact';
import type { GameContext, Scene, SceneMount } from '../../../app/scene';
import { Backdrop } from '../../../render/tracking/backdrop';
import { availableTech, TECH_TREE } from '../../tech';
import { CareerPage } from '../common';

/**
 * Research & Development (placeholder by S12; **the Wave 4b "tech and science" session owns this
 * folder** and replaces this scene with the tech tree). Registered as scene 'research'; the hub
 * shows its door in career mode.
 *
 * What it has to work with: `ctx.session.career` (read), `TECH_TREE` / `availableTech` /
 * `buyTech` in `src/career/tech.ts`, and `ctx.session.careerAction(buyTech…)` to buy (toasts and
 * autosave included). `CareerPage` from `../common` gives the shared top bar.
 */

function Research({ ctx, onBack }: { ctx: GameContext; onBack: () => void }) {
  void ctx.session.revision.value;
  const career = ctx.session.career;
  const offers = career ? availableTech(career) : [];
  return (
    <CareerPage kicker="Wexley Space Corporation" title="Research & Development" career={career} onBack={onBack}>
      <div class="wxc-main" style={{ gridTemplateColumns: '1fr' }}>
        <div class="wxt-card wxc-placeholder" data-placeholder="research">
          <div class="wxt-kicker">Internal memo · R&amp;D</div>
          <p>
            Research &amp; Development is still being assembled. Until the department has a tree to put proposals on, every part
            in the catalogue is approved for use.
          </p>
          <p class="wxa-dim">
            Science points: {career ? career.science.toLocaleString('en-GB') : '—'}. Proposals on file: {TECH_TREE.length}. Awaiting
            approval: {offers.length}.
          </p>
          <p class="wxc-sub">Facilities expect the lab benches before the end of the quarter. Facilities always expect this.</p>
        </div>
      </div>
    </CareerPage>
  );
}

export function createScene(): Scene {
  let ctx: GameContext;
  let mount: SceneMount;
  let backdrop: Backdrop;
  const offs: (() => void)[] = [];
  return {
    simulates: false,
    enter(c: GameContext, m: SceneMount) {
      ctx = c;
      mount = m;
      backdrop = new Backdrop(ctx.system, 'grid');
      mount.layer.addChild(backdrop.graphics);
      const back = () => ctx.scenes.goTo('hub');
      render(<Research ctx={ctx} onBack={back} />, mount.ui);
      offs.push(ctx.input.on('escape', back));
    },
    frame() {
      backdrop.draw(ctx.app.screen.width, ctx.app.screen.height);
    },
    exit() {
      for (const off of offs.splice(0)) off();
      render(null, mount.ui);
    },
  };
}
