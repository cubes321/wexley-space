import { render } from 'preact';
import { signal } from '@preact/signals';
import type { GameContext, Scene, SceneMount } from '../../app/scene';
import { altitudeAt } from '../../core/bodies/surface';
import type { SimEvent, VesselState, WorldState } from '../../core/types';
import { vesselBounds } from '../../core/vessel/massProps';
import { Camera, MAX_PPM, screenRotation, STAR_UP_OFFSET } from '../../render/camera';
import { PlanetRenderer } from '../../render/flight/planet';
import { SkyRenderer, skyBrightness, skyZoomFade } from '../../render/flight/sky';
import { VesselRenderer } from '../../render/flight/vessels';
import { eventMessage } from '../../ui/hud/events';
import { Hud, type HudEvent, type HudModel } from '../../ui/hud/Hud';
import { activeVessel, computeHud, type DialData, dialData, type HudData } from '../../ui/hud/hudData';
import { createFlightAudio, type FlightAudio } from '../../audio';
import { createFlightFx, type FlightFx, type FlightFrame } from '../../render/fx';
import { FlightMenus, type FlightMenuActions, type FlightMenuModel, type LeaveTarget } from './FlightMenus';
import { cycleTarget } from '../../app/programmeOps';
import { lastSeenAt } from '../../app/flightRecord';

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
 * S11: leaving the flight (Esc menu: Tracking station, Return to hub, Main menu) keeps a landed
 * or orbiting vessel in the world and asks first when the vessel would be lost; `[` and `]`
 * switch to the previous / next vessel within 2 km through `world.switchVessel`; the menus say
 * plainly what "Revert to launch" brings back.
 *
 * Debug (console): `__wexFlight.setZoom(ppm)` sets the zoom instantly (useful when the browser
 * pane is hidden and easing barely advances), `__wexFlight.camera`, `__wexFlight.stats()`.
 */

const HUD_INTERVAL = 0.1;
/** Wall-clock seconds between repeats of the "coasting" (on rails) message. */
const RAILS_MESSAGE_GAP = 20;
/** A landed vessel that has been at least this high (m) is offered for recovery. */
const RECOVER_HINT_MIN_ALTITUDE = 100;
/** Zoom (pixels per metre) for the scene of a crash the flight view did not see happen. */
const LOST_VIEW_PPM = 1.5;

/** Real seconds the crash of a vessel the player switched to is shown before control returns. */
const RESUME_AFTER = 2;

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
    onWarpTo: (kind) => ctx.input.queueWarpTo(kind),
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
    leaving: signal(null),
  };
  let pausedBeforeMenu = false;
  let lastRailsMessage = -Infinity;
  /** The body the camera was last at: drawn on after the active vessel is gone. */
  let lastBodyId: string | null = null;
  /** Real seconds without an active vessel while one left in flight could take over. */
  let noVesselFor = 0;

  /**
   * A vessel the player switched away from in flight (`leftInFlight`, set by the world) that can
   * be flown again now that the active vessel is gone: the flight's own vessel first.
   */
  const resumable = (state: WorldState): VesselState | undefined => {
    const left = state.vessels.filter((x) => x.leftInFlight && x.situation === 'flight');
    const rec = ctx.session.record;
    return left.find((x) => x.id === rec?.vesselId) ?? left[0];
  };

  const say = (text: string) => {
    model.event.value = { text, seq: ++eventSeq };
  };

  /** HUD wording (warp changes through the HUD's shared warpMessage), with fewer repeats of the rails message. */
  const message = (e: SimEvent): string | null => {
    if (e.type === 'situationChanged' && e.to === 'rails') {
      const now = performance.now() / 1000;
      if (now - lastRailsMessage < RAILS_MESSAGE_GAP) return null;
      lastRailsMessage = now;
    }
    return eventMessage(e, ctx.world.state.activeVesselId, ctx.system, ctx.catalogue, ctx.world.state);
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
  const leave = (to: 'flight' | 'builder' | 'start' | 'hub' | 'tracking', params: Record<string, unknown> = {}) => {
    if (menus.leaving.value) ctx.paused = pausedBeforeLeave; // e.g. "Revert to launch instead"
    menus.leaving.value = null;
    setMenu(false);
    ctx.scenes.goTo(to, params);
  };

  /** Stop flying: the vessel stays in the world (released), then go to the hub, tracking or menu. */
  const leaveFlight = (to: LeaveTarget) => {
    const d = ctx.session.departure();
    const name = d.kind === 'none' ? '' : d.vessel.name;
    ctx.session.leaveFlight();
    const message =
      d.kind === 'safe'
        ? `${name} is ${d.how === 'landed' ? 'parked on the ground' : d.how === 'escape' ? 'on an escape trajectory' : 'in orbit'} and remains under management.`
        : d.kind === 'doomed'
          ? `${name} was left to its fate. A memo has been drafted.`
          : undefined;
    leave(to, { message, select: d.kind === 'none' ? undefined : d.vessel.id });
  };

  /** `[` / `]`: the previous / next vessel within 2 km, through the world's own switch rule. */
  const switchVessel = (dir: 1 | -1) => {
    if (menus.menuOpen.value || menus.ended.value || menus.leaving.value) return;
    const state = ctx.world.state;
    const from = state.vessels.find((v) => v.id === state.activeVesselId);
    if (!from) return;
    const target = cycleTarget(state, dir);
    if (!target) {
      say('No other vessel within 2 km to switch to.');
      return;
    }
    if (ctx.world.switchVessel(target.id)) {
      say(`Now flying ${target.name}.${from.situation === 'flight' ? ` ${from.name}'s throttle was cut.` : ''}`);
      hudClock = Infinity;
    } else {
      say(`Switch to ${target.name} refused by Flight Operations.`);
    }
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
      else leave(ctx.world.state.activeVesselId ? 'flight' : 'hub', { message: text });
    },
    revertToLaunch: () => {
      if (ctx.session.revertToLaunch()) leave('flight', { message: 'Reverted to launch. The previous attempt has been minuted.' });
    },
    revertToBuilder: () => {
      if (ctx.session.revertToBuilder()) leave('builder');
    },
    recover: () => {
      if (ctx.session.recover()) leave('hub');
    },
    leave: (to) => {
      const d = ctx.session.departure();
      // A training vehicle is a test world's: nothing to keep, nothing to ask.
      if (d.kind === 'doomed' && !ctx.session.training) {
        setMenu(false);
        pausedBeforeLeave = ctx.paused;
        ctx.paused = true;
        menus.leaving.value = { to, vesselName: d.vessel.name, reason: d.reason };
        return;
      }
      leaveFlight(to);
    },
    abandon: () => {
      const l = menus.leaving.value;
      if (!l) return;
      ctx.paused = pausedBeforeLeave;
      menus.leaving.value = null;
      leaveFlight(l.to);
    },
    cancelLeave: () => {
      if (!menus.leaving.value) return;
      ctx.paused = pausedBeforeLeave;
      menus.leaving.value = null;
    },
    training: () => ctx.session.training !== null,
    trainingRestartPlace: () => ctx.session.trainingLesson?.restartPlace ?? 'Back on the pad',
    restartTraining: () => {
      ctx.session.restartTraining();
      leave('flight', { message: ctx.session.trainingRestartMessage });
    },
    canRevertToLaunch: () => ctx.session.canRevertToLaunch,
    canRevertToBuilder: () => ctx.session.canRevertToBuilder,
    canRecover: () => ctx.session.canRecover,
    revertNote: () => {
      const n = ctx.session.launchVesselCount;
      if (n === null) return null;
      const others = n - 1;
      return `Revert to launch puts the clock and every vessel back as they were at lift-off${others > 0 ? ` (${others} other vessel${others === 1 ? '' : 's'} included)` : ''}.`;
    },
  };
  let pausedBeforeLeave = false;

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
          if (menus.leaving.value) actions.cancelLeave();
          else if (!menus.ended.value) setMenu(!menus.menuOpen.value);
        }),
      );
      offs.push(ctx.input.on('prevVessel', () => switchVessel(-1)));
      offs.push(ctx.input.on('nextVessel', () => switchVessel(1)));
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
        // The vessel the player switched to is gone (a dropped stage crashed) but the one they
        // left in flight is still flying: after a moment to watch the crash, hand control back.
        const resume = menus.ended.value ? undefined : resumable(state);
        if (resume) {
          noVesselFor += realDt;
          if (noVesselFor >= RESUME_AFTER && ctx.world.switchVessel(resume.id)) {
            noVesselFor = 0;
            hudClock = Infinity;
            say(`Control returned to ${resume.name}. Its throttle was cut when you left it.`);
          }
        } else if (!menus.ended.value) {
          // A flight recorded for a vessel that no longer exists ended while this scene was not
          // up (for example in the map view).
          const rec = ctx.session.record;
          const lost = !!rec && !state.vessels.some((x) => x.id === rec.vesselId);
          menus.ended.value = { memo: lost ? ctx.session.lossMemo('lost') : null };
          setMenu(false);
        }
        fx.frame(fxFrame);
        audio.frame(fxFrame);
        // Keep the world where the camera last was (the crash plays out against the ground, not
        // a black void), and keep the effects' shake. Opened with no vessel (it was lost while the
        // map was up): look at the place the flight's vessel was last seen.
        if (!lastBodyId) {
          const seen = lastSeenAt(ctx.session.record, ctx.system, state.ut);
          if (seen) {
            lastBodyId = seen.body.id;
            camera.upOffset = seen.body.parent === null ? STAR_UP_OFFSET : 0;
            camera.width = width;
            camera.height = height;
            camera.reset(seen.pos, LOST_VIEW_PPM);
          }
        }
        const last = lastBodyId ? ctx.system.bodies[lastBodyId] : undefined;
        if (last) {
          camera.width = width;
          camera.height = height;
          const rot = screenRotation(camera);
          const brightness = skyBrightness(last, altitudeAt(last, camera.centre)) * skyZoomFade(last, height / 2 / camera.ppm);
          sky.draw(width, height, last, brightness, rot);
          planet.container.visible = true;
          planet.draw(camera, last, state.ut, ctx.system.launchSite, 1 - brightness);
          vessels.container.visible = true;
          vessels.draw(camera, state.vessels, null, last, realDt);
        } else {
          sky.draw(width, height, null, 0, 0);
          planet.container.visible = false;
          vessels.container.visible = false;
        }
        mount.layer.position.set(fx.shake.x, fx.shake.y);
        model.data.value = null;
        model.dial.value = null;
        return;
      }
      lastBodyId = body.id;
      noVesselFor = 0;
      planet.container.visible = true;
      vessels.container.visible = true;

      // Follow the active vessel's centre of mass. Snap (no easing) when it changes.
      const followKey = `${v.id}@${body.id}`;
      camera.upOffset = body.parent === null ? STAR_UP_OFFSET : 0;
      if (followKey !== followed) {
        followed = followKey;
        camera.width = width;
        camera.height = height;
        camera.reset(v.pos, fitZoom(v, ctx, height));
      }
      camera.update(v.pos, body.radius, width, height, ctx.input.consumeWheel(), realDt);

      const rot = screenRotation(camera);
      const brightness = skyBrightness(body, altitudeAt(body, camera.centre)) * skyZoomFade(body, height / 2 / camera.ppm);
      sky.draw(width, height, body, brightness, rot);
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
      if (menus.leaving.value) ctx.paused = pausedBeforeLeave;
      for (const off of offs) off();
      offs.length = 0;
      render(null, mount.ui);
      vessels.destroy();
      fx.dispose();
      audio.dispose();
    },
  };
}
