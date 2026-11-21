import { render } from 'preact';
import type { GameContext, Scene, SceneMount } from '../../../app/scene';
import { Backdrop } from '../../../render/tracking/backdrop';
import { crewSummary } from '../../crew';
import { CareerPage } from '../common';

/**
 * Staff (placeholder by S12; **the Wave 4b "crew and tutorial" session owns this folder** and
 * replaces this scene with the roster: named employees, portraits, hiring). Registered as scene
 * 'staff'; the hub shows its door in career mode.
 *
 * What it has to work with: `ctx.session.career` (read), `src/career/crew.ts` (`hireCrew`,
 * `crewSummary`, the `career.crew` slice), and `ctx.session.careerAction(hireCrew…)` to act
 * (toasts and autosave included). `CareerPage` from `../common` gives the shared top bar.
 */

function Staff({ ctx, onBack }: { ctx: GameContext; onBack: () => void }) {
  void ctx.session.revision.value;
  const career = ctx.session.career;
  return (
    <CareerPage kicker="Wexley Space Corporation" title="Staff" career={career} onBack={onBack}>
      <div class="wxc-main" style={{ gridTemplateColumns: '1fr' }}>
        <div class="wxt-card wxc-placeholder" data-placeholder="staff">
          <div class="wxt-kicker">Internal memo · Human Resources</div>
          <p>
            Flight crew are currently drawn from an unlimited pool of anonymous volunteers, recruited by a sign-up sheet in the
            canteen. HR is preparing a proper roster, with names, photographs and an appraisal process.
          </p>
          <p class="wxa-dim">Roster: {career ? crewSummary(career) : '—'}</p>
          <p class="wxc-sub">Hiring is frozen pending the roster. The freeze has been described internally as "brisk".</p>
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
      render(<Staff ctx={ctx} onBack={back} />, mount.ui);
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
