import { render } from 'preact';
import { Container, Graphics } from 'pixi.js';
import type { GameContext, Scene, SceneMount } from '../../app/scene';
import { altitudeAt, surfaceVelocityAt } from '../../core/bodies/surface';
import { WARP_RATES } from '../../core/types';
import { vesselMassProps } from '../../core/vessel/massProps';
import { buildVesselContainer } from '../../render/parts';
import { PlaceholderPanel } from '../../ui/PlaceholderPanel';

/**
 * SESSION 0 PLACEHOLDER for the flight scene. Session S3 replaces this whole file (keep the
 * `createScene` export). It draws the active vessel upright in the middle of the screen with a
 * flat ground line when landed, and prints raw state. No camera, planet or HUD.
 */
export function createScene(): Scene {
  let ctx: GameContext;
  let mount: SceneMount;
  let vesselLayer: Container | null = null;
  let drawnKey = '';
  let ground: Graphics;
  let off: (() => void) | null = null;

  return {
    simulates: true,
    enter(c: GameContext, m: SceneMount) {
      ctx = c;
      mount = m;
      ground = new Graphics();
      mount.layer.addChild(ground);
      off = ctx.input.on('toggleMap', () => ctx.scenes.goTo('map'));
    },
    frame() {
      const { width, height } = ctx.app.screen;
      const state = ctx.world.state;
      const vessel = state.vessels.find((v) => v.id === state.activeVesselId);
      ground.clear();
      if (!vessel) {
        render(<PlaceholderPanel title="FLIGHT" owner="S3">No active vessel.</PlaceholderPanel>, mount.ui);
        return;
      }
      // Rebuild the picture only when the set of parts changes.
      const key = vessel.id + ':' + vessel.parts.map((p) => p.id).join(',');
      if (key !== drawnKey) {
        vesselLayer?.destroy({ children: true });
        const { com } = vesselMassProps(vessel.parts, ctx.catalogue);
        vesselLayer = buildVesselContainer(vessel.parts, ctx.catalogue, com);
        mount.layer.addChild(vesselLayer);
        drawnKey = key;
      }
      const ppm = Math.min(height / 20, 50);
      vesselLayer!.scale.set(ppm);
      vesselLayer!.position.set(width / 2, height / 2);
      // Placeholder camera: "up" (away from the planet) is always the top of the screen.
      const up = Math.atan2(vessel.pos.y, vessel.pos.x) - Math.PI / 2;
      vesselLayer!.rotation = -(vessel.angle - up);

      const body = ctx.system.bodies[vessel.parentBodyId];
      const surf = surfaceVelocityAt(body, vessel.pos);
      const surfaceSpeed = Math.hypot(vessel.vel.x - surf.x, vessel.vel.y - surf.y);
      render(
        <PlaceholderPanel title="FLIGHT" owner="S3">
          <div>Vessel: {vessel.name} ({vessel.situation})</div>
          <div>UT: {state.ut.toFixed(1)} s, warp {WARP_RATES[state.warpIndex]}x</div>
          <div>Altitude: {Math.round(altitudeAt(body, vessel.pos))} m</div>
          <div>Surface speed: {surfaceSpeed.toFixed(1)} m/s</div>
          <div>Orbital speed: {Math.hypot(vessel.vel.x, vessel.vel.y).toFixed(1)} m/s</div>
          <div>Throttle: {Math.round(vessel.throttle * 100)}% | SAS: {vessel.sasMode} | next stage: {vessel.nextStage}</div>
          <div style={{ opacity: 0.7, marginTop: '6px' }}>
            Controls register but nothing moves yet: physics arrives with S2. Press M for the map.
          </div>
        </PlaceholderPanel>,
        mount.ui,
      );
    },
    exit() {
      off?.();
    },
  };
}
