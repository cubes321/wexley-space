import { render } from 'preact';
import { Graphics } from 'pixi.js';
import type { GameContext, Scene, SceneMount } from '../../app/scene';
import { PlaceholderPanel } from '../../ui/PlaceholderPanel';

/**
 * SESSION 0 PLACEHOLDER for the map scene. Session S6 replaces this whole file (keep the
 * `createScene` export). It draws the active vessel's parent body and the vessel as a dot, to
 * scale, with no orbit lines (the orbit library does not exist yet).
 */
export function createScene(): Scene {
  let ctx: GameContext;
  let mount: SceneMount;
  let g: Graphics;
  let off: (() => void) | null = null;

  return {
    simulates: true,
    enter(c: GameContext, m: SceneMount) {
      ctx = c;
      mount = m;
      g = new Graphics();
      mount.layer.addChild(g);
      off = ctx.input.on('toggleMap', () => ctx.scenes.goTo('flight'));
    },
    frame() {
      const { width, height } = ctx.app.screen;
      const state = ctx.world.state;
      const vessel = state.vessels.find((v) => v.id === state.activeVesselId);
      g.clear();
      if (vessel) {
        const body = ctx.system.bodies[vessel.parentBodyId];
        const reach = Math.max(Math.hypot(vessel.pos.x, vessel.pos.y), body.radius) * 1.3;
        const scale = Math.min(width, height) / 2 / reach;
        const cx = width / 2;
        const cy = height / 2;
        g.circle(cx, cy, body.radius * scale).fill(body.colour);
        g.circle(cx + vessel.pos.x * scale, cy - vessel.pos.y * scale, 4).fill(0xf28c28);
      }
      render(
        <PlaceholderPanel title="MAP" owner="S6">
          <div>{vessel ? `${vessel.name} around ${ctx.system.bodies[vessel.parentBodyId].name}` : 'No active vessel.'}</div>
          <div style={{ opacity: 0.7, marginTop: '6px' }}>Press M to return to flight.</div>
        </PlaceholderPanel>,
        mount.ui,
      );
    },
    exit() {
      off?.();
    },
  };
}
