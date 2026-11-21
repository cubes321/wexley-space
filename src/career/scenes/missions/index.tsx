import { render } from 'preact';
import type { GameContext, Scene, SceneMount } from '../../../app/scene';
import { Backdrop } from '../../../render/tracking/backdrop';
import { generatorDue, refreshGenerated } from '../../contracts';
import { MissionControl } from './MissionControl';

/**
 * Mission Control (S12): the board's contracts. Offered ones can be accepted (the advance is
 * paid) or declined; active ones show their conditions ticking off and which vessel met each;
 * then the completed list and the ledger. Reachable from the hub in career mode.
 *
 * The world is not stepped here (reading contracts takes no game time). Every change goes
 * through `ctx.session.careerAction`, which toasts and autosaves. On entering, a timed refresh of
 * the generated offers that has fallen due is run (S16): the world steps elsewhere, but a deep
 * link or an old save can arrive here first.
 *
 * Debug (console): `__wexMissions.ctx`.
 */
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
      backdrop.draw(ctx.app.screen.width, ctx.app.screen.height);
      const career = ctx.session.career;
      if (career && generatorDue(career, ctx.world.state.ut)) {
        ctx.session.careerAction((c, ut) => ({ ok: refreshGenerated(c, ut), message: '', notices: [] }), 'Mission Control: new contracts');
      }
      const back = () => ctx.scenes.goTo('hub');
      render(<MissionControl ctx={ctx} onBack={back} />, mount.ui);
      offs.push(ctx.input.on('escape', back));
      const w = window as unknown as { __wexMissions?: unknown };
      w.__wexMissions = { ctx };
      offs.push(() => delete w.__wexMissions);
    },
    frame() {
      backdrop.draw(ctx.app.screen.width, ctx.app.screen.height);
    },
    exit() {
      for (const off of offs) off();
      offs.length = 0;
      render(null, mount.ui);
    },
  };
}
