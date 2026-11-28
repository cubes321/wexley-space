import type { ComponentChildren } from 'preact';
import { APP_CSS, Buttons } from '../../app/ui';
import { TRACKING_CSS } from '../../ui/tracking/style';
import { formatFunds } from '../economy';
import type { CareerState } from '../types';

/**
 * Shared furniture for the career scenes (S12): a top bar with the way back to the hub, the
 * scene's title, and the programme's funds and science. Mission Control, Research and Staff all
 * use it, so the three look like one building. Styles build on the tracking station's
 * (`.wxt-*`) and the app's (`.wxa-*`).
 */

export const CAREER_CSS = `
.wxc-balance {
  background: var(--wx-panel); border: 1px solid var(--wx-edge); border-radius: 5px; padding: 8px 14px;
  display: flex; gap: 18px; align-items: center; margin-left: auto;
}
.wxc-balance div { display: flex; flex-direction: column; }
.wxc-balance span { font-size: 10.5px; letter-spacing: 0.12em; text-transform: uppercase; color: var(--wx-dim); }
.wxc-balance b { font: 700 16px/1.2 ui-monospace, Consolas, monospace; }
.wxc-main {
  position: absolute; left: 12px; right: 12px; top: 84px; bottom: 12px; display: grid; gap: 12px; pointer-events: none;
  grid-template-columns: repeat(3, minmax(0, 1fr));
}
@media (max-width: 900px) { .wxc-main { grid-template-columns: 1fr; overflow-y: auto; pointer-events: auto; top: 130px; } }
.wxc-col { display: flex; flex-direction: column; min-height: 0; }
.wxc-list { padding: 10px; display: flex; flex-direction: column; gap: 10px; }
.wxc-card { border: 1px solid var(--wx-edge); border-radius: 4px; padding: 10px 12px; background: rgba(255,255,255,0.03); }
.wxc-card h3 { margin: 0 0 2px; font-size: 15px; }
.wxc-from { font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; color: var(--wx-dim); }
.wxc-memo { font-size: 13px; color: var(--wx-ink); margin: 6px 0; font-style: italic; }
.wxc-conds { list-style: none; padding: 0; margin: 6px 0; font-size: 13px; }
.wxc-conds li { display: flex; gap: 7px; align-items: baseline; padding: 1px 0; }
.wxc-tick { width: 14px; flex: none; text-align: center; color: var(--wx-dim); }
.wxc-done .wxc-tick { color: #8fd18f; }
.wxc-done { color: var(--wx-dim); }
.wxc-who { font-size: 11.5px; color: var(--wx-dim); margin-left: auto; white-space: nowrap; }
.wxc-pay { display: flex; gap: 14px; font-size: 12.5px; color: var(--wx-dim); }
.wxc-pay b { color: var(--wx-ink); font-family: ui-monospace, Consolas, monospace; }
.wxc-actions { display: flex; gap: 7px; margin-top: 8px; }
.wxc-actions .wxa-btn { flex: 1; justify-content: center; padding: 8px 10px; }
.wxc-ledger { width: 100%; border-collapse: collapse; font-size: 12.5px; }
.wxc-ledger td { padding: 5px 10px; border-top: 1px solid rgba(233,228,216,0.06); }
.wxc-ledger td.wxc-amt { text-align: right; font-family: ui-monospace, Consolas, monospace; white-space: nowrap; }
.wxc-plus { color: #8fd18f; }
.wxc-minus { color: #ff8f7a; }
.wxc-placeholder { padding: 18px 16px; display: flex; flex-direction: column; gap: 10px; max-width: 620px; }
.wxc-placeholder p { margin: 0; }
.wxc-sub { font-size: 12px; color: var(--wx-dim); }
`;

/** The top bar every career scene shares. */
export function CareerTopBar({ kicker, title, career, onBack }: { kicker: string; title: string; career: CareerState | null; onBack: () => void }) {
  return (
    <div class="wxt-top">
      <div class="wxt-back">
        <Buttons items={[{ label: '‹ Hub', key: 'Esc', onClick: onBack }]} />
      </div>
      <div class="wxt-title">
        <div class="wxt-kicker">{kicker}</div>
        <h1>{title}</h1>
      </div>
      {career && (
        <div class="wxc-balance" data-balance>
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
    </div>
  );
}

/** A career scene's page: house styles, the top bar, and the body. */
export function CareerPage(props: { kicker: string; title: string; career: CareerState | null; onBack: () => void; children?: ComponentChildren }) {
  return (
    <div class="wxa wxt">
      <style>{APP_CSS + TRACKING_CSS + CAREER_CSS}</style>
      <CareerTopBar kicker={props.kicker} title={props.title} career={props.career} onBack={props.onBack} />
      {props.children}
    </div>
  );
}

/** Real seconds between redraws of a career scene while game time moves (countdowns, ages). */
export const CAREER_REDRAW_SECONDS = 0.5;

/**
 * The career scenes keep the world running (`simulates: true`, as the hub does, with flight keys
 * held back) so time does not stand still while the player reads the board. Their panels redraw
 * on career changes; this redraws them a couple of times a second while the clock moves, so
 * deadlines and offer expiries count down. Call `frame(realDt, ut)` from the scene's frame.
 */
export function redrawWhileTimeMoves(draw: () => void): { frame(realDt: number, ut: number): void } {
  let clock = 0;
  let lastUt = Number.NaN;
  return {
    frame(realDt: number, ut: number) {
      clock += realDt;
      if (clock < CAREER_REDRAW_SECONDS || ut === lastUt) return;
      clock = 0;
      if (!Number.isNaN(lastUt)) draw();
      lastUt = ut;
    },
  };
}
