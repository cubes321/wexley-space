import { render } from 'preact';
import { signal, type Signal } from '@preact/signals';
import { useState } from 'preact/hooks';
import { WARP_RATES } from '../core/types';
import { WARP_REFUSED_PREFIX } from '../core/world';
import { Backdrop } from '../render/tracking/backdrop';
import { TimeBar } from '../ui/tracking/TimeBar';
import { TRACKING_CSS } from '../ui/tracking/style';
import { isCrewed } from '../core/save';
import { crewSummary, formatFunds } from '../career';
import { CAREER_CSS } from '../career/scenes/common';
import type { Memo } from './flightRecord';
import type { GameContext, Scene, SceneMount } from './scene';
import { HintCard } from './overlay';
import { SavesPanel } from './savesUI';
import { census } from './stats';
import { APP_CSS, Buttons, ConfirmDialog, MemoBody, Panel } from './ui';

/**
 * The programme hub (S11): three doors (Vehicle Assembly, Tracking Station, the launch pad),
 * the programme's standing report, and the save slots. In career mode (S12) the header shows
 * funds and science, and three more doors lead to Mission Control, Research and Staff. Time keeps running here with warp; the
 * world gets neutral flight input apart from warp (`flightInput: false`).
 *
 * Params: `{ message?: string }` shown once at the top.
 */

interface HubView {
  ut: number;
  warpIndex: number;
  programmeName: string | null;
  memo: Memo | null;
  pad: { id: string; name: string }[];
  vessels: number;
  inOrbit: number;
  debris: number;
}

interface HubModel {
  view: Signal<HubView>;
  notice: Signal<string | null>;
  message: Signal<string | null>;
}

function Hub({ ctx, model }: { ctx: GameContext; model: HubModel }) {
  const v = model.view.value;
  const [renaming, setRenaming] = useState<string | null>(null);
  const [scrap, setScrap] = useState(false);
  void ctx.session.revision.value; // re-render when saves or the fleet change
  const session = ctx.session;
  const padNames = v.pad.map((p) => p.name).join(', ');
  const career = session.career;
  const offered = career ? career.contracts.list.filter((c) => c.status === 'offered').length : 0;
  const active = career ? career.contracts.list.filter((c) => c.status === 'active').length : 0;
  const warp = (step: number) => {
    for (let i = 0; i < Math.abs(step); i++) ctx.input.queueWarp(step > 0 ? 1 : -1);
  };
  const flyPad = () => {
    const r = session.fly(v.pad[0].id);
    if (r.ok) ctx.scenes.goTo('flight', { message: r.message });
    else model.message.value = r.message;
  };
  const recoverPad = () => {
    session.clearPad('recover');
    model.message.value = 'The pad has been cleared and the vessel returned to stores.';
  };
  return (
    <div class="wxa wxt">
      <style>{APP_CSS + TRACKING_CSS + CAREER_CSS}</style>
      <div class="wxt-top">
        <div class="wxt-back">
          <Buttons items={[{ label: '‹ Main menu', onClick: () => ctx.scenes.goTo('start') }]} />
        </div>
        <div class="wxt-title" style={{ flex: '0 1 auto' }}>
          <div class="wxt-kicker">Programme hub</div>
          {renaming === null ? (
            <h1 title="Click to rename the programme" style={{ cursor: 'text' }} onClick={() => v.programmeName && setRenaming(v.programmeName)}>
              {v.programmeName ?? 'Unfiled test world'}
            </h1>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                session.renameProgramme(renaming);
                setRenaming(null);
              }}
            >
              <input
                class="wxa-input"
                aria-label="Programme name"
                maxLength={60}
                value={renaming}
                ref={(el) => el?.focus()}
                onInput={(e) => setRenaming((e.target as HTMLInputElement).value)}
                onBlur={() => {
                  session.renameProgramme(renaming);
                  setRenaming(null);
                }}
              />
            </form>
          )}
        </div>
        {career && (
          <div class="wxc-balance" data-balance title="Career mode: the programme's budget and science">
            <div>
              <span>Funds</span>
              <b data-funds>{formatFunds(career.funds)}</b>
            </div>
            <div>
              <span>Science</span>
              <b data-science>{career.science.toLocaleString('en-GB')}</b>
            </div>
          </div>
        )}
        <TimeBar ut={v.ut} warpIndex={v.warpIndex} notice={model.notice.value} onWarp={warp} />
      </div>
      <div class="wxh-wrap">
        {model.message.value && (
          <div class="wxa-panel" style={{ width: 'auto', marginBottom: '12px', padding: '10px 14px', borderTopWidth: '1px' }}>
            {model.message.value}
          </div>
        )}
        <HintCard session={session} scene="hub" inline />
        <div class="wxh-doors">
          <button type="button" class="wxh-door" data-door="builder" onClick={() => ctx.scenes.goTo('builder')}>
            <span class="wxt-kicker">Door 1</span>
            <h2>Vehicle Assembly</h2>
            <p>Design rockets from approved parts, then roll them out to the pad.</p>
            <span class="wxh-status">Open for business. Hard hats optional.</span>
          </button>
          <button type="button" class="wxh-door" data-door="tracking" onClick={() => ctx.scenes.goTo('tracking')}>
            <span class="wxt-kicker">Door 2</span>
            <h2>Tracking Station</h2>
            <p>Every vessel under management: orbits, mission times, and the Terminate button.</p>
            <span class="wxh-status">
              {v.vessels === 0
                ? 'Nothing to track yet.'
                : `${v.vessels} vessel${v.vessels === 1 ? '' : 's'}, ${v.inOrbit} in orbit${v.debris ? `, ${v.debris} debris` : ''}.`}
            </span>
          </button>
          <div class="wxh-door" data-door="pad" style={{ cursor: 'default' }}>
            <span class="wxt-kicker">Door 3</span>
            <h2>Launch Pad</h2>
            {v.pad.length === 0 ? (
              <>
                <p>Clear and swept. Launches from the Vehicle Assembly building roll out here.</p>
                <span class="wxh-status">Status: clear.</span>
              </>
            ) : (
              <>
                <p>
                  Occupied by <b>{padNames}</b>. A new launch must recover or scrap it first.
                </p>
                <div class="wxh-pad-actions">
                  <button type="button" class="wxa-btn wxa-mini wxa-primary" onClick={flyPad}>
                    Fly
                  </button>
                  <button type="button" class="wxa-btn wxa-mini" onClick={recoverPad}>
                    Recover
                  </button>
                  <button type="button" class="wxa-btn wxa-mini" onClick={() => setScrap(true)}>
                    Scrap
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
        {career && (
          <div class="wxh-doors" style={{ marginTop: '12px' }}>
            <button type="button" class="wxh-door" data-door="missions" onClick={() => ctx.scenes.goTo('missions')}>
              <span class="wxt-kicker">Door 4</span>
              <h2>Mission Control</h2>
              <p>Contracts from the board: an advance on signing, the rest on delivery.</p>
              <span class="wxh-status">
                {offered} on offer, {active} active.
              </span>
            </button>
            <button type="button" class="wxh-door" data-door="research" onClick={() => ctx.scenes.goTo('research')}>
              <span class="wxt-kicker">Door 5</span>
              <h2>Research &amp; Development</h2>
              <p>Where science becomes approved parts. Under construction.</p>
              <span class="wxh-status">Science on file: {career.science.toLocaleString('en-GB')}.</span>
            </button>
            <button type="button" class="wxh-door" data-door="staff" onClick={() => ctx.scenes.goTo('staff')}>
              <span class="wxt-kicker">Door 6</span>
              <h2>Staff</h2>
              <p>The people who sit on top of the rockets: ID cards, recruitment, the memorial wall.</p>
              <span class="wxh-status">{crewSummary(career)}</span>
            </button>
          </div>
        )}
        {career && session.tutorial && (
          <label class="wxt-check" style={{ marginTop: '8px', pointerEvents: 'auto', width: 'fit-content' }} data-onboarding-toggle>
            <input type="checkbox" checked={!session.tutorial.off} onChange={(e) => session.setOnboarding((e.currentTarget as HTMLInputElement).checked)} />
            Onboarding memos from Flight Operations
          </label>
        )}
        <div class="wxh-cols">
          <Panel kicker="Internal memo · Office of the Programme Director" heading={v.memo?.title ?? 'Programme status'}>
            {v.memo ? (
              <MemoBody memo={v.memo} />
            ) : (
              <p class="wxa-dim">This is a test world loaded for inspection. Nothing here is filed or saved.</p>
            )}
          </Panel>
          <Panel kicker="Records management" heading="Saved programmes">
            {session.saveError.value && <div class="wxa-error">Last autosave failed: {session.saveError.value}</div>}
            {session.active ? (
              <SavesPanel
                session={session}
                mode="hub"
                onLoaded={(r) => ctx.scenes.goTo(ctx.world.state.activeVesselId ? 'flight' : 'hub', { message: r.message })}
              />
            ) : (
              <p class="wxa-dim">Saving is disabled for test worlds. Start or continue a programme from the main menu.</p>
            )}
          </Panel>
        </div>
      </div>
      {scrap && (
        <div class="wxa" style={{ position: 'fixed', inset: 0, zIndex: 5 }}>
          <ConfirmDialog
            kicker="Launch Operations · Pad 1"
            heading={`Scrap ${padNames}?`}
            onCancel={() => setScrap(false)}
            items={[
              {
                label: 'Scrap it',
                primary: true,
                onClick: () => {
                  setScrap(false);
                  session.clearPad('scrap');
                  model.message.value = 'Scrapped. The parts have been reclassified as "learnings".';
                },
              },
            ]}
          >
            <p>The vessel will be written off and removed from the pad.</p>
          </ConfirmDialog>
        </div>
      )}
    </div>
  );
}

export function createHubScene(): Scene {
  let ctx: GameContext;
  let mount: SceneMount;
  let backdrop: Backdrop;
  let clock = Infinity;
  let noticeAge = 0;
  const offs: (() => void)[] = [];
  const model: HubModel = {
    view: signal({ ut: 0, warpIndex: 0, programmeName: null, memo: null, pad: [], vessels: 0, inOrbit: 0, debris: 0 }),
    notice: signal(null),
    message: signal(null),
  };

  const refresh = () => {
    const s = ctx.world.state;
    const c = census(s, ctx.system, ctx.catalogue);
    model.view.value = {
      ut: s.ut,
      warpIndex: s.warpIndex,
      programmeName: ctx.session.programme?.name ?? null,
      memo: ctx.session.programmeMemo(),
      pad: ctx.session.padOccupants().map((v) => ({ id: v.id, name: v.name })),
      vessels: s.vessels.filter((v) => isCrewed(v, ctx.catalogue)).length,
      inOrbit: c.inOrbit,
      debris: c.debris,
    };
  };

  return {
    simulates: true,
    flightInput: false,
    enter(c: GameContext, m: SceneMount, params: Record<string, unknown>) {
      ctx = c;
      mount = m;
      backdrop = new Backdrop(ctx.system, 'limb');
      mount.layer.addChild(backdrop.graphics);
      model.message.value = typeof params.message === 'string' ? params.message : null;
      ctx.session.autosave('At the hub'); // a no-op for a test world
      refresh();
      render(<Hub ctx={ctx} model={model} />, mount.ui);
      offs.push(
        ctx.onSimEvent((e) => {
          if (e.type === 'warpChanged' && e.reason !== 'player') {
            const rate = WARP_RATES[e.warpIndex] ?? 1;
            model.notice.value = e.reason.startsWith(WARP_REFUSED_PREFIX)
              ? `Warp held at ${rate}×: ${e.reason.slice(WARP_REFUSED_PREFIX.length)}`
              : `Warp reduced to ${rate}×: ${e.reason}`;
            noticeAge = 0;
          }
          clock = Infinity;
        }),
      );
      // Re-read the view when the session changes (pad cleared, programme renamed, save loaded).
      offs.push(ctx.session.revision.subscribe(() => (clock = Infinity)));
    },
    frame(realDt: number) {
      backdrop.draw(ctx.app.screen.width, ctx.app.screen.height);
      clock += realDt;
      if (clock >= 0.25) {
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
      render(null, mount.ui);
    },
  };
}
