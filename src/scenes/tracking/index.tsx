import { render } from 'preact';
import { signal } from '@preact/signals';
import type { GameContext, Scene, SceneMount } from '../../app/scene';
import { WARP_RATES } from '../../core/types';
import { WARP_REFUSED_PREFIX } from '../../core/world';
import { formatFunds } from '../../career/economy';
import { Backdrop } from '../../render/tracking/backdrop';
import { cssColour, orbitSchematic } from '../../render/tracking/schematic';
import { trackingRows } from '../../ui/tracking/trackingData';
import { TrackingUI, type TrackingActions, type TrackingModel } from '../../ui/tracking/TrackingUI';

/**
 * The tracking station (S11): every vessel in the world, with a schematic of the selected one's
 * orbit, and Fly / Rename / Recover / Terminate. Time keeps running here, with warp, so the
 * player can wait for a transfer window. The world gets neutral flight input apart from warp
 * (`flightInput: false`), so no key here can throttle or stage a vessel unseen.
 *
 * In career mode (S12) the details show what recovering a landed vessel would pay, and Recover
 * pays it (through the session, like any other recovery).
 *
 * Params: `{ select?: vesselId }`. Debug (console): `__wexTracking.model`.
 */

const REFRESH = 0.2;
const PICTURE_SIZE = 240;

export function createScene(): Scene {
  let ctx: GameContext;
  let mount: SceneMount;
  let backdrop: Backdrop;
  let clock = Infinity;
  let noticeAge = 0;
  const offs: (() => void)[] = [];
  const model: TrackingModel = {
    rows: signal([]),
    ut: signal(0),
    warpIndex: signal(0),
    notice: signal(null),
    selected: signal(null),
    picture: signal(null),
    message: signal(null),
  };

  const refresh = () => {
    const state = ctx.world.state;
    model.rows.value = trackingRows(state, ctx.system, ctx.catalogue);
    model.ut.value = state.ut;
    model.warpIndex.value = state.warpIndex;
    if (model.selected.value && !state.vessels.some((v) => v.id === model.selected.value)) model.selected.value = null;
    if (!model.selected.value && model.rows.value.length > 0) {
      model.selected.value = (model.rows.value.find((r) => r.active) ?? model.rows.value.find((r) => r.crewed) ?? model.rows.value[0]).id;
    }
    const v = state.vessels.find((x) => x.id === model.selected.value);
    const body = v && ctx.system.bodies[v.parentBodyId];
    model.picture.value =
      v && body
        ? {
            pic: orbitSchematic(v, body, state.ut, PICTURE_SIZE),
            bodyColour: cssColour(body.terrain?.colour ?? body.colour),
            atmosphereColour: body.atmosphere ? cssColour(body.atmosphere.colour) : null,
          }
        : null;
  };

  const say = (text: string) => {
    model.message.value = text;
  };

  const actions: TrackingActions = {
    back: () => ctx.scenes.goTo('hub'),
    warp: (step) => {
      for (let i = 0; i < Math.abs(step); i++) ctx.input.queueWarp(step > 0 ? 1 : -1);
    },
    select: (id) => {
      model.selected.value = id;
      model.message.value = null;
      clock = Infinity;
    },
    fly: (id) => {
      const r = ctx.session.fly(id);
      if (r.ok) ctx.scenes.goTo('flight', { message: r.message });
      else say(r.message);
    },
    rename: (id, name) => {
      if (ctx.session.rename(id, name)) say('Renamed. Branding have been notified.');
      clock = Infinity;
    },
    recover: (id) => {
      const refund = ctx.career?.recoveryEstimate(id)?.refund;
      if (ctx.session.recoverById(id)) say(refund !== undefined ? `Recovered and returned to stores. ${formatFunds(refund)} refunded.` : 'Recovered and returned to stores.');
      else say('Recovery refused: only vessels landed on the home world can be collected.');
      clock = Infinity;
    },
    canRecover: (id) => ctx.session.canRecoverVessel(id),
    recoveryEstimate: (id) => {
      const e = ctx.career?.recoveryEstimate(id);
      return e ? `${formatFunds(e.refund)} (${e.label}, ${Math.round(e.fraction * 100)}%)` : null;
    },
    terminate: (id) => {
      const name = ctx.world.state.vessels.find((v) => v.id === id)?.name ?? 'Vessel';
      if (ctx.session.terminate(id)) say(`${name} terminated. A strongly worded memo has been filed.`);
      clock = Infinity;
    },
  };

  return {
    simulates: true,
    flightInput: false,

    enter(c: GameContext, m: SceneMount, params: Record<string, unknown>) {
      ctx = c;
      mount = m;
      backdrop = new Backdrop(ctx.system, 'grid');
      mount.layer.addChild(backdrop.graphics);
      if (typeof params.select === 'string') model.selected.value = params.select;
      refresh();
      render(<TrackingUI model={model} actions={actions} />, mount.ui);
      offs.push(ctx.input.on('escape', () => actions.back()));
      offs.push(
        ctx.onSimEvent((e) => {
          if (e.type === 'warpChanged' && e.reason !== 'player') {
            const rate = WARP_RATES[e.warpIndex] ?? 1;
            model.notice.value = e.reason.startsWith(WARP_REFUSED_PREFIX)
              ? `Warp held at ${rate}×: ${e.reason.slice(WARP_REFUSED_PREFIX.length)}`
              : `Warp reduced to ${rate}×: ${e.reason}`;
            noticeAge = 0;
          } else if (e.type === 'vesselRemoved') {
            say(`A vessel was lost (${e.reason}).`);
          }
          clock = Infinity;
        }),
      );
      const debug = { model, refresh };
      (window as unknown as { __wexTracking?: typeof debug }).__wexTracking = debug;
      offs.push(() => delete (window as unknown as { __wexTracking?: typeof debug }).__wexTracking);
    },

    frame(realDt: number) {
      backdrop.draw(ctx.app.screen.width, ctx.app.screen.height);
      clock += realDt;
      if (clock >= REFRESH) {
        clock = 0;
        refresh();
      }
      if (model.notice.value) {
        noticeAge += realDt;
        if (noticeAge > 6) model.notice.value = null;
      }
    },

    exit() {
      for (const off of offs) off();
      offs.length = 0;
      render(null, mount.ui); // the backdrop goes with the layer
    },
  };
}
