import { render } from 'preact';
import { signal } from '@preact/signals';
import type { GameContext, Scene, SceneMount } from '../../app/scene';
import { altitudeAt } from '../../core/bodies/surface';
import type { VesselState } from '../../core/types';
import { vesselBounds } from '../../core/vessel/massProps';
import { Camera, MAX_PPM, screenRotation } from '../../render/camera';
import { PlanetRenderer } from '../../render/flight/planet';
import { SkyRenderer, skyBrightness, skyZoomFade } from '../../render/flight/sky';
import { VesselRenderer } from '../../render/flight/vessels';
import { eventMessage } from '../../ui/hud/events';
import { Hud, type HudEvent, type HudModel } from '../../ui/hud/Hud';
import { activeVessel, computeHud, type DialData, dialData, type HudData } from '../../ui/hud/hudData';

/**
 * The flight scene: sky, the parent body's limb and launch pad, every vessel in this sphere of
 * influence, and the HUD. It only reads `ctx.world.state`; the player's controls reach the
 * world as ControlInput through the app loop.
 *
 * The Pixi view updates every frame. HUD text updates ten times a second; the attitude dial
 * every frame.
 *
 * Debug (console): `__wexFlight.setZoom(ppm)` sets the zoom instantly (useful when the browser
 * pane is hidden and easing barely advances), `__wexFlight.camera`, `__wexFlight.stats()`.
 */

const HUD_INTERVAL = 0.1;

/** Zoom that shows the whole vessel at a comfortable size. */
function fitZoom(v: VesselState, ctx: GameContext, height: number): number {
  const b = vesselBounds(v.parts, ctx.catalogue);
  const size = Math.max(b.maxY - b.minY, b.maxX - b.minX, 1);
  return Math.min(MAX_PPM, (0.42 * height) / size);
}

export function createScene(): Scene {
  let ctx: GameContext;
  let mount: SceneMount;
  const camera = new Camera();
  let sky: SkyRenderer;
  let planet: PlanetRenderer;
  let vessels: VesselRenderer;
  const model: HudModel = {
    data: signal<HudData | null>(null),
    dial: signal<DialData | null>(null),
    event: signal<HudEvent | null>(null),
  };
  let hudClock = Infinity;
  let eventSeq = 0;
  let followed = '';
  let frameMs = 0;
  const offs: (() => void)[] = [];

  return {
    simulates: true,

    enter(c: GameContext, m: SceneMount) {
      ctx = c;
      mount = m;
      sky = new SkyRenderer();
      planet = new PlanetRenderer();
      vessels = new VesselRenderer(ctx.catalogue);
      mount.layer.addChild(sky.container, planet.container, vessels.container);
      render(<Hud model={model} />, mount.ui);

      ctx.input.consumeWheel(); // drop wheel movement from the previous scene
      offs.push(ctx.input.on('toggleMap', () => ctx.scenes.goTo('map')));
      offs.push(
        ctx.onSimEvent((e) => {
          const text = eventMessage(e, ctx.world.state.activeVesselId, ctx.system, ctx.catalogue);
          if (text) model.event.value = { text, seq: ++eventSeq };
          hudClock = Infinity; // refresh the HUD on the next frame
        }),
      );

      const debug = {
        camera,
        setZoom: (ppm: number) => camera.setZoom(ppm),
        stats: () => ({ ppm: camera.ppm, upAngle: camera.upAngle, terrainSamples: planet.samples, frameMs }),
      };
      (window as unknown as { __wexFlight?: typeof debug }).__wexFlight = debug;
      offs.push(() => delete (window as unknown as { __wexFlight?: typeof debug }).__wexFlight);
    },

    frame(realDt: number) {
      const t0 = performance.now();
      const { width, height } = ctx.app.screen;
      const state = ctx.world.state;
      const v = activeVessel(state);
      const body = v ? ctx.system.bodies[v.parentBodyId] : undefined;

      if (!v || !body) {
        sky.draw(width, height, 0, 0, 0);
        planet.container.visible = false;
        vessels.container.visible = false;
        model.data.value = null;
        model.dial.value = null;
        return;
      }
      planet.container.visible = true;
      vessels.container.visible = true;

      // Follow the active vessel's centre of mass. Snap (no easing) when it changes.
      const followKey = `${v.id}@${body.id}`;
      if (followKey !== followed) {
        followed = followKey;
        camera.width = width;
        camera.height = height;
        camera.reset(v.pos, fitZoom(v, ctx, height));
      }
      camera.update(v.pos, body.radius, width, height, ctx.input.consumeWheel(), realDt);

      const rot = screenRotation(camera);
      const brightness = skyBrightness(body, altitudeAt(body, camera.centre)) * skyZoomFade(body, height / 2 / camera.ppm);
      sky.draw(width, height, body.atmosphere?.colour ?? 0, brightness, rot);
      planet.draw(camera, body, state.ut, ctx.system.launchSite, 1 - brightness);
      vessels.draw(camera, state.vessels, state.activeVesselId, body, realDt);

      model.dial.value = dialData(v, body, rot);
      hudClock += realDt;
      if (hudClock >= HUD_INTERVAL) {
        hudClock = 0;
        model.data.value = computeHud(state, ctx.system, ctx.catalogue);
      }
      frameMs = performance.now() - t0;
    },

    exit() {
      for (const off of offs) off();
      offs.length = 0;
      render(null, mount.ui);
      vessels.destroy();
    },
  };
}
