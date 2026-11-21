import { render } from 'preact';
import { signal } from '@preact/signals';
import type { GameContext, Scene, SceneMount } from '../../app/scene';
import { altitudeAt } from '../../core/bodies/surface';
import type { SimEvent, VesselState } from '../../core/types';
import { WARP_RATES } from '../../core/types';
import { WARP_REFUSED_PREFIX } from '../../core/world';
import { vesselBounds } from '../../core/vessel/massProps';
import { Camera, MAX_PPM, screenRotation } from '../../render/camera';
import { PlanetRenderer } from '../../render/flight/planet';
import { SkyRenderer, skyBrightness, skyZoomFade } from '../../render/flight/sky';
import { VesselRenderer } from '../../render/flight/vessels';
import { eventMessage } from '../../ui/hud/events';
import { Hud, type HudEvent, type HudModel } from '../../ui/hud/Hud';
import { activeVessel, computeHud, type DialData, dialData, type HudData } from '../../ui/hud/hudData';
import { createFlightAudio, type FlightAudio } from '../../audio';
import { createFlightFx, type FlightFx, type FlightFrame } from '../../render/fx';
import { FlightMenus, type FlightMenuActions, type FlightMenuModel } from './FlightMenus';

/**
 * The flight scene: sky, the parent body's limb and launch pad, every vessel in this sphere of
 * influence, and the HUD. It only reads `ctx.world.state`; the player's controls reach the
 * world as ControlInput through the app loop.
 *
 * The Pixi view updates every frame. HUD text updates ten times a second; the attitude dial
 * every frame.
 *
 * S5 adds the Esc menu (quicksave / quickload, recover, revert, main menu; the world is paused
 * while it is open), F5 / F9 quicksave / quickload, the flight-ended panel when the vessel is
 * lost, and a recover button once a vessel has landed back on the home world.
 *
 * Debug (console): `__wexFlight.setZoom(ppm)` sets the zoom instantly (useful when the browser
 * pane is hidden and easing barely advances), `__wexFlight.camera`, `__wexFlight.stats()`.
 */

const HUD_INTERVAL = 0.1;
/** Wall-clock seconds between repeats of the "coasting" (on rails) message. */
const RAILS_MESSAGE_GAP = 20;
/** A landed vessel that has been at least this high (m) is offered for recovery. */
const RECOVER_HINT_MIN_ALTITUDE = 100;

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
  let fx: FlightFx;
  let audio: FlightAudio;
  let hudClock = Infinity;
  let eventSeq = 0;
  let followed = '';
  let frameMs = 0;
  const offs: (() => void)[] = [];
  const menus: FlightMenuModel = {
    menuOpen: signal(false),
    ended: signal(null),
    recoverHint: signal(null),
  };
  let pausedBeforeMenu = false;
  let lastRailsMessage = -Infinity;

  const say = (text: string) => {
    model.event.value = { text, seq: ++eventSeq };
  };

  /** HUD wording, with S5's warp reasons and fewer repeats of the rails message. */
  const message = (e: SimEvent): string | null => {
    if (e.type === 'warpChanged' && e.reason !== 'player') {
      const rate = WARP_RATES[e.warpIndex] ?? 1;
      if (e.reason.startsWith(WARP_REFUSED_PREFIX)) return `Time warp held at ${rate}×: ${e.reason.slice(WARP_REFUSED_PREFIX.length)}`;
      return `Time warp reduced to ${rate}×: ${e.reason}`;
    }
    if (e.type === 'situationChanged' && e.to === 'rails') {
      const now = performance.now() / 1000;
      if (now - lastRailsMessage < RAILS_MESSAGE_GAP) return null;
      lastRailsMessage = now;
    }
    return eventMessage(e, ctx.world.state.activeVesselId, ctx.system, ctx.catalogue);
  };

  const setMenu = (open: boolean) => {
    if (open === menus.menuOpen.value) return;
    if (open) {
      pausedBeforeMenu = ctx.paused;
      ctx.paused = true;
    } else {
      ctx.paused = pausedBeforeMenu;
    }
    menus.menuOpen.value = open;
  };

  /** Leave the scene: close the menu (restoring the pause flag) first. */
  const leave = (to: 'flight' | 'builder' | 'start', params: Record<string, unknown> = {}) => {
    setMenu(false);
    ctx.scenes.goTo(to, params);
  };

  const actions: FlightMenuActions = {
    resume: () => setMenu(false),
    quicksave: () => {
      say(ctx.session.quicksave());
      setMenu(false);
    },
    quickload: () => {
      const text = ctx.session.quickload();
      if (text.startsWith('No ')) say(text);
      else leave('flight', { message: text });
    },
    revertToLaunch: () => {
      if (ctx.session.revertToLaunch()) leave('flight', { message: 'Reverted to launch. The previous attempt has been minuted.' });
    },
    revertToBuilder: () => {
      if (ctx.session.revertToBuilder()) leave('builder');
    },
    recover: () => {
      if (ctx.session.recover()) leave('builder');
    },
    mainMenu: () => leave('start'),
    toBuilder: () => leave('builder'),
    canRevertToLaunch: () => ctx.session.canRevertToLaunch,
    canRevertToBuilder: () => ctx.session.canRevertToBuilder,
    canRecover: () => ctx.session.canRecover,
  };

  const onKey = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.code === 'F5') {
      e.preventDefault();
      if (!e.repeat) actions.quicksave();
    } else if (e.code === 'F9') {
      e.preventDefault();
      if (!e.repeat) actions.quickload();
    }
  };

  return {
    simulates: true,

    enter(c: GameContext, m: SceneMount, params: Record<string, unknown>) {
      ctx = c;
      mount = m;
      sky = new SkyRenderer(ctx.system);
      planet = new PlanetRenderer(ctx.system);
      vessels = new VesselRenderer(ctx.catalogue);
      // Effects and audio are plug-ins owned by S10 (src/render/fx, src/audio); the scene hosts them.
      fx = createFlightFx(ctx);
      audio = createFlightAudio(ctx);
      mount.layer.addChild(sky.container, planet.container, fx.behind, vessels.container, fx.front);
      render(
        <>
          <Hud model={model} />
          <FlightMenus model={menus} actions={actions} />
        </>,
        mount.ui,
      );
      if (typeof params.message === 'string') say(params.message);
      offs.push(
        ctx.input.on('escape', () => {
          if (!menus.ended.value) setMenu(!menus.menuOpen.value);
        }),
      );
      window.addEventListener('keydown', onKey);
      offs.push(() => window.removeEventListener('keydown', onKey));

      ctx.input.consumeWheel(); // drop wheel movement from the previous scene
      offs.push(ctx.input.on('toggleMap', () => ctx.scenes.goTo('map')));
      offs.push(
        ctx.onSimEvent((e) => {
          fx.onEvent(e);
          audio.onEvent(e);
          const text = message(e);
          if (text) say(text);
          hudClock = Infinity; // refresh the HUD on the next frame
          if (e.type === 'vesselRemoved' && e.vesselId === ctx.session.record?.vesselId && !menus.ended.value) {
            menus.ended.value = { memo: ctx.session.lossMemo(e.reason) };
          }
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
      const fxFrame: FlightFrame = {
        camera,
        state,
        vessel: v && body ? v : null,
        body: v && body ? body : null,
        realDt,
        paused: ctx.paused,
        width,
        height,
      };

      if (!v || !body) {
        if (!menus.ended.value) {
          // A flight recorded for a vessel that no longer exists ended while this scene was not
          // up (for example in the map view).
          const rec = ctx.session.record;
          const lost = !!rec && !state.vessels.some((x) => x.id === rec.vesselId);
          menus.ended.value = { memo: lost ? ctx.session.lossMemo('lost') : null };
          setMenu(false);
        }
        fx.frame(fxFrame);
        audio.frame(fxFrame);
        mount.layer.position.set(0, 0);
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
      fx.frame(fxFrame);
      audio.frame(fxFrame);
      mount.layer.position.set(fx.shake.x, fx.shake.y);

      model.dial.value = dialData(v, body, rot);
      hudClock += realDt;
      if (hudClock >= HUD_INTERVAL) {
        hudClock = 0;
        model.data.value = computeHud(state, ctx.system, ctx.catalogue);
        const rec = ctx.session.record;
        const hint =
          ctx.session.canRecover && rec?.vesselId === v.id && rec.maxAltitude > RECOVER_HINT_MIN_ALTITUDE
            ? `Landed on ${body.name}. Ready for recovery.`
            : null;
        if (hint !== menus.recoverHint.value) menus.recoverHint.value = hint;
      }
      frameMs = performance.now() - t0;
    },

    exit() {
      if (menus.menuOpen.value) ctx.paused = pausedBeforeMenu;
      for (const off of offs) off();
      offs.length = 0;
      render(null, mount.ui);
      vessels.destroy();
      fx.dispose();
      audio.dispose();
    },
  };
}
