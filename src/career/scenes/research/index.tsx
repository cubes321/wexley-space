import { render } from 'preact';
import type { GameContext, Scene, SceneMount } from '../../../app/scene';
import { Backdrop } from '../../../render/tracking/backdrop';
import { Research } from './Research';
import { redrawWhileTimeMoves } from '../common';

/**
 * Research & Development (S14): the tech tree, a node's details with Buy, and the science
 * archive. Registered as scene 'research'; the hub shows its door in career mode.
 */
export function createScene(): Scene {
  let ctx: GameContext;
  let mount: SceneMount;
  let backdrop: Backdrop;
  const offs: (() => void)[] = [];
  let redraw: ReturnType<typeof redrawWhileTimeMoves>;
  return {
    // The world keeps running, as at the hub (flight keys held back), so time does not stand still.
    simulates: true,
    flightInput: false,
    timeWarp: false,
    enter(c: GameContext, m: SceneMount) {
      ctx = c;
      mount = m;
      backdrop = new Backdrop(ctx.system, 'grid');
      mount.layer.addChild(backdrop.graphics);
      const back = () => ctx.scenes.goTo('hub');
      const draw = () => render(<Research ctx={ctx} onBack={back} />, mount.ui);
      draw();
      redraw = redrawWhileTimeMoves(draw);
      offs.push(ctx.input.on('escape', back));
    },
    frame(realDt: number) {
      backdrop.draw(ctx.app.screen.width, ctx.app.screen.height);
      redraw.frame(realDt, ctx.world.state.ut);
    },
    exit() {
      for (const off of offs.splice(0)) off();
      render(null, mount.ui);
    },
  };
}
