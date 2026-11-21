import { render } from 'preact';
import { Graphics } from 'pixi.js';
import { makeRng } from '../core/math/rng';
import type { GameContext, Scene, SceneMount } from './scene';
import { APP_CSS, Buttons } from './ui';

/**
 * The start screen (S5): title, "New rocket" (to the builder) and "Continue" (the newest save).
 * Behind it, a still picture of Brindle's limb under a starfield.
 */

function StartScreen({ ctx }: { ctx: GameContext }) {
  const label = ctx.session.continueLabel;
  const cont = () => {
    if (!ctx.session.continueGame()) return;
    ctx.scenes.goTo(ctx.world.state.activeVesselId ? 'flight' : 'builder');
  };
  return (
    <div class="wxa">
      <style>{APP_CSS}</style>
      <div class="wxa-title-screen wxa-panel">
        <div class="wxa-logo">Wexley Space Corporation</div>
        <h1 class="wxa-game-title">
          Space Programme<span>.</span>
        </h1>
        <div class="wxa-tagline">Leveraging verticality since the last reorganisation.</div>
        <Buttons
          items={[
            { label: 'New rocket', primary: true, onClick: () => ctx.scenes.goTo('builder') },
            {
              label: 'Continue',
              disabled: !label,
              title: label ?? 'Nothing on file yet',
              onClick: cont,
            },
          ]}
        />
        <div class="wxa-small wxa-dim" style={{ marginTop: '10px' }}>
          {label ? `On file: ${label}` : 'No saved flights on file.'}
        </div>
      </div>
    </div>
  );
}

export function createStartScene(): Scene {
  let ctx: GameContext;
  let mount: SceneMount;
  let g: Graphics;
  let drawnFor = '';

  const draw = () => {
    const { width, height } = ctx.app.screen;
    const key = `${width}x${height}`;
    if (key === drawnFor) return;
    drawnFor = key;
    g.clear();
    const rng = makeRng(4242);
    for (let i = 0; i < 260; i++) {
      const x = rng() * width;
      const y = rng() * height;
      const r = rng() < 0.08 ? 1.6 : 0.9;
      g.circle(x, y, r).fill({ color: 0xe9e4d8, alpha: 0.25 + 0.6 * rng() });
    }
    const brindle = ctx.system.bodies[ctx.system.launchSite.bodyId];
    const R = Math.max(width, height) * 1.6;
    const cx = width * 0.62;
    const cy = height + R - height * 0.2;
    g.circle(cx, cy, R + 26).fill({ color: brindle.atmosphere?.colour ?? 0x6fb4e8, alpha: 0.18 });
    g.circle(cx, cy, R + 10).fill({ color: brindle.atmosphere?.colour ?? 0x6fb4e8, alpha: 0.3 });
    g.circle(cx, cy, R).fill(brindle.terrain?.colour ?? brindle.colour);
  };

  return {
    simulates: false,
    enter(c: GameContext, m: SceneMount) {
      ctx = c;
      mount = m;
      g = new Graphics();
      mount.layer.addChild(g);
      draw();
      render(<StartScreen ctx={ctx} />, mount.ui);
    },
    frame() {
      draw();
    },
    exit() {
      render(null, mount.ui);
    },
  };
}
