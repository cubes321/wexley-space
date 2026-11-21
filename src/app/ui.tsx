import type { ComponentChildren } from 'preact';
import type { Blueprint, VesselState } from '../core/types';
import type { GameSession } from './session';
import type { Memo } from './flightRecord';

/**
 * App-level UI (S5): the start screen, the post-flight memo, and the building blocks the flight
 * scene's Esc menu and flight-ended panel are made of. Wexley house style, matching the HUD:
 * charcoal panels, off-white text, orange accent.
 */

export const APP_CSS = `
.wxa {
  --wx-ink: #e9e4d8;
  --wx-dim: #9aa0aa;
  --wx-orange: #f28c28;
  --wx-panel: rgba(30, 33, 41, 0.94);
  --wx-edge: rgba(233, 228, 216, 0.14);
  color: var(--wx-ink);
  font: 14px/1.45 system-ui, 'Segoe UI', sans-serif;
}
.wxa-backdrop {
  position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
  pointer-events: auto; background: rgba(5, 7, 13, 0.55);
}
.wxa-backdrop.wxa-clear { background: transparent; pointer-events: none; }
.wxa-panel {
  pointer-events: auto; background: var(--wx-panel); border: 1px solid var(--wx-edge);
  border-top: 3px solid var(--wx-orange); border-radius: 5px; padding: 18px 22px 16px;
  box-shadow: 0 12px 40px rgba(0,0,0,0.5); width: min(420px, calc(100vw - 32px));
  max-height: calc(100vh - 32px); overflow-y: auto; box-sizing: border-box;
}
.wxa-kicker {
  font-size: 10.5px; font-weight: 700; letter-spacing: 0.16em; text-transform: uppercase;
  color: var(--wx-orange); margin-bottom: 4px;
}
.wxa-heading { font-size: 20px; font-weight: 650; margin: 0 0 10px; }
.wxa-dim { color: var(--wx-dim); }
.wxa-small { font-size: 12px; }
.wxa-memo p { margin: 0 0 7px; }
.wxa-memo .wxa-subject { font-weight: 600; margin-bottom: 10px; }
.wxa-signoff { margin-top: 12px; font-style: italic; color: var(--wx-dim); }
.wxa-buttons { display: flex; flex-direction: column; gap: 7px; margin-top: 14px; }
.wxa-buttons.wxa-row { flex-direction: row; flex-wrap: wrap; }
.wxa-btn {
  font: 600 13.5px/1 system-ui, 'Segoe UI', sans-serif; color: var(--wx-ink); cursor: pointer;
  background: rgba(255,255,255,0.05); border: 1px solid var(--wx-edge); border-radius: 4px;
  padding: 10px 14px; text-align: left; display: flex; justify-content: space-between; gap: 12px;
}
.wxa-row .wxa-btn { flex: 1 1 auto; justify-content: center; }
.wxa-btn:hover:not(:disabled) { border-color: var(--wx-orange); background: rgba(242,140,40,0.12); }
.wxa-btn:focus-visible { outline: 2px solid var(--wx-orange); outline-offset: 1px; }
.wxa-btn:disabled { opacity: 0.4; cursor: default; }
.wxa-btn.wxa-primary { background: var(--wx-orange); color: #1d2028; border-color: var(--wx-orange); }
.wxa-btn.wxa-primary:hover:not(:disabled) { background: #ff9f45; }
.wxa-key { font: 600 11px/1 ui-monospace, Consolas, monospace; color: var(--wx-dim); align-self: center; }
.wxa-primary .wxa-key { color: #1d2028; opacity: 0.7; }
.wxa-title-screen {
  position: absolute; left: 50%; top: 46%; transform: translate(-50%, -50%);
  width: min(460px, calc(100vw - 32px)); text-align: left;
}
.wxa-logo { font-size: 11px; letter-spacing: 0.32em; text-transform: uppercase; color: var(--wx-dim); }
.wxa-game-title { font-size: clamp(30px, 6vw, 44px); font-weight: 750; line-height: 1.05; margin: 6px 0 8px; letter-spacing: -0.01em; }
.wxa-game-title span { color: var(--wx-orange); }
.wxa-tagline { color: var(--wx-dim); margin-bottom: 18px; }
.wxa-hint {
  position: absolute; left: 50%; bottom: 150px; transform: translateX(-50%);
  pointer-events: auto; display: flex; gap: 12px; align-items: center; padding: 8px 10px 8px 14px;
  background: var(--wx-panel); border: 1px solid var(--wx-edge); border-top: 2px solid var(--wx-orange);
  border-radius: 4px; box-shadow: 0 6px 18px rgba(0,0,0,0.35); white-space: nowrap;
}
.wxa-hint .wxa-btn { padding: 7px 12px; }
.wxa-note { font-size: 12px; color: var(--wx-dim); margin: -2px 0 2px 2px; }
.wxa-warn { color: #ffb27a; }
.wxa-error { color: #ff8f7a; font-size: 12.5px; margin-top: 8px; }
.wxa-input {
  font: 14px/1.2 system-ui, 'Segoe UI', sans-serif; color: var(--wx-ink); background: rgba(0,0,0,0.3);
  border: 1px solid var(--wx-edge); border-radius: 4px; padding: 8px 10px; width: 100%; box-sizing: border-box;
}
.wxa-input:focus { outline: none; border-color: var(--wx-orange); }
.wxa-slots { display: flex; flex-direction: column; gap: 6px; margin-top: 8px; }
.wxa-slot {
  display: grid; grid-template-columns: 1fr auto; gap: 4px 10px; align-items: center;
  padding: 8px 10px; border: 1px solid var(--wx-edge); border-radius: 4px; background: rgba(255,255,255,0.03);
}
.wxa-slot-name { font-weight: 650; font-size: 13px; }
.wxa-slot-label { font-size: 12px; color: var(--wx-dim); grid-column: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wxa-slot-actions { grid-row: 1 / span 2; grid-column: 2; display: flex; gap: 6px; }
.wxa-slot-actions .wxa-btn { padding: 7px 10px; }
.wxa-mini { padding: 6px 10px !important; font-size: 12.5px !important; }
.wxa-toast {
  position: absolute; left: 50%; top: 70px; transform: translateX(-50%); pointer-events: none;
  background: var(--wx-panel); border: 1px solid var(--wx-edge); border-left: 3px solid var(--wx-orange);
  border-radius: 4px; padding: 8px 14px; font-size: 13px; box-shadow: 0 6px 18px rgba(0,0,0,0.35);
}
.wxa-corner { position: absolute; left: 50%; transform: translateX(-50%); bottom: 46px; pointer-events: auto; }
.wxa-corner .wxa-btn { padding: 8px 12px; background: var(--wx-panel); }
`;

export interface MenuItem {
  label: string;
  key?: string;
  disabled?: boolean;
  primary?: boolean;
  title?: string;
  onClick: () => void;
}

export function Buttons({ items, row = false }: { items: MenuItem[]; row?: boolean }) {
  return (
    <div class={`wxa-buttons ${row ? 'wxa-row' : ''}`}>
      {items.map((it) => (
        <button
          key={it.label}
          type="button"
          class={`wxa-btn ${it.primary ? 'wxa-primary' : ''}`}
          disabled={it.disabled}
          title={it.title}
          data-action={it.label}
          onClick={it.onClick}
        >
          <span>{it.label}</span>
          {it.key && <span class="wxa-key">{it.key}</span>}
        </button>
      ))}
    </div>
  );
}

export function Panel({ kicker, heading, children }: { kicker: string; heading: string; children?: ComponentChildren }) {
  return (
    <div class="wxa-panel" role="dialog" aria-label={heading}>
      <div class="wxa-kicker">{kicker}</div>
      <h2 class="wxa-heading">{heading}</h2>
      {children}
    </div>
  );
}

export function MemoBody({ memo }: { memo: Memo }) {
  return (
    <div class="wxa-memo">
      <p class="wxa-subject">{memo.subject}</p>
      {memo.lines.map((l) => (
        <p key={l}>{l}</p>
      ))}
      <p class="wxa-signoff">{memo.signoff}</p>
    </div>
  );
}

/** The post-flight memo, shown over whatever scene is up until dismissed. */
export function MemoOverlay({ session }: { session: GameSession }) {
  const memo = session.memo.value;
  if (!memo) return null;
  const close = () => (session.memo.value = null);
  return (
    <div class="wxa">
      <style>{APP_CSS}</style>
      <div class="wxa-backdrop" onClick={(e) => e.target === e.currentTarget && close()}>
        <Panel kicker="Internal memo · Wexley Space Corporation" heading={memo.title}>
          <MemoBody memo={memo} />
          <Buttons items={[{ label: 'File it', primary: true, onClick: close }]} />
        </Panel>
      </div>
    </div>
  );
}

/** A yes / no question over everything (the caller owns the state). */
export function ConfirmDialog({
  kicker,
  heading,
  children,
  items,
  onCancel,
}: {
  kicker: string;
  heading: string;
  children?: ComponentChildren;
  items: MenuItem[];
  onCancel: () => void;
}) {
  return (
    <div class="wxa-backdrop" onClick={(e) => e.target === e.currentTarget && onCancel()}>
      <Panel kicker={kicker} heading={heading}>
        {children}
        <Buttons items={[...items, { label: 'Cancel', onClick: onCancel }]} />
      </Panel>
    </div>
  );
}

/** The launch pad is taken: recover or scrap what is on it before launching. */
export interface PadPromptState {
  blueprint: Blueprint;
  occupants: VesselState[];
}

export function PadPrompt({
  prompt,
  onRecover,
  onScrap,
  onCancel,
}: {
  prompt: PadPromptState;
  onRecover: () => void;
  onScrap: () => void;
  onCancel: () => void;
}) {
  const names = prompt.occupants.map((v) => v.name).join(', ');
  return (
    <div class="wxa">
      <style>{APP_CSS}</style>
      <ConfirmDialog
        kicker="Launch Operations · Pad 1"
        heading="The pad is occupied"
        onCancel={onCancel}
        items={[
          { label: `Recover and launch ${prompt.blueprint.name}`, primary: true, onClick: onRecover },
          { label: 'Scrap it and launch', onClick: onScrap },
        ]}
      >
        <p>
          {names} {prompt.occupants.length === 1 ? 'is' : 'are'} still standing on the pad. Facilities cannot
          stack two rockets in one place, despite a memo requesting it.
        </p>
        <p class="wxa-dim wxa-small">Recover returns it to stores; scrapping writes it off.</p>
      </ConfirmDialog>
    </div>
  );
}
