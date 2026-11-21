import { render } from 'preact';
import type { Container } from 'pixi.js';
import type { GameContext, Scene, SceneMount } from '../../app/scene';
import { stageStats, totalDeltaVVac } from '../../core/vessel/massProps';
import { STARTER_ROCKET } from '../../data/starterRocket';
import { buildVesselContainer } from '../../render/parts';
import { PlaceholderPanel } from '../../ui/PlaceholderPanel';

/**
 * SESSION 0 PLACEHOLDER for the rocket builder. Session S4 replaces this whole file (keep the
 * `createScene` export). It shows the starter rocket and a Launch button so the scene flow works.
 */
export function createScene(): Scene {
  let ctx: GameContext;
  let rocket: Container;

  return {
    simulates: false,
    enter(c: GameContext, mount: SceneMount) {
      ctx = c;
      rocket = buildVesselContainer(STARTER_ROCKET.parts, ctx.catalogue, { x: 0, y: -5.2 });
      mount.layer.addChild(rocket);
      const stats = stageStats(STARTER_ROCKET, ctx.catalogue);
      render(
        <PlaceholderPanel title="ROCKET BUILDER" owner="S4">
          <div>Blueprint: {STARTER_ROCKET.name}</div>
          <div>Delta-v (vacuum): {Math.round(totalDeltaVVac(stats))} m/s</div>
          <div>Liftoff thrust-to-weight: {stats[0].twr.toFixed(2)}</div>
          <button
            id="launch"
            style={{ marginTop: '10px', padding: '6px 14px', cursor: 'pointer' }}
            onClick={() => ctx.scenes.launch(STARTER_ROCKET)}
          >
            Launch
          </button>
        </PlaceholderPanel>,
        mount.ui,
      );
    },
    frame() {
      const { width, height } = ctx.app.screen;
      rocket.scale.set(Math.min(height / 18, 60));
      rocket.position.set(width / 2, height / 2);
    },
    exit() {},
  };
}
