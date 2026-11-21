import type { Signal } from '@preact/signals';
import { useEffect, useState } from 'preact/hooks';
import type { Blueprint } from '../core/types';
import { formatFunds } from '../career';
import { CrewPicker } from '../career/scenes/staff/CrewPicker';
import { PART_CATALOGUE } from '../data/parts';
import { HALDEN_SYSTEM } from '../data/system';
import type { SceneName } from './scene';
import type { GameSession, Toast } from './session';
import { APP_CSS, MemoOverlay, PadPrompt, type PadPromptState } from './ui';

/**
 * Everything the app draws above the scenes (S11, career toasts by S12, crew and onboarding by
 * S15): the post-flight memo, the "pad occupied" question and the crew picker when launching,
 * career notices (contract completed, payment received, allocation issued) as toasts over
 * whatever scene is up, the onboarding memo card, and the funds chip in the flight scene.
 */
export function AppOverlay({
  session,
  scene,
  padPrompt,
  onPadChoice,
  crewPrompt,
  onCrewChoice,
}: {
  session: GameSession;
  scene: Signal<SceneName | null>;
  padPrompt: Signal<PadPromptState | null>;
  onPadChoice: (choice: 'recover' | 'scrap' | 'cancel') => void;
  crewPrompt?: Signal<Blueprint | null>;
  onCrewChoice?: (launch: boolean) => void;
}) {
  const prompt = padPrompt.value;
  const crewFor = crewPrompt?.value ?? null;
  const name = scene.value;
  return (
    <>
      {prompt && (
        <PadPrompt
          prompt={prompt}
          onRecover={() => onPadChoice('recover')}
          onScrap={() => onPadChoice('scrap')}
          onCancel={() => onPadChoice('cancel')}
        />
      )}
      {crewFor && session.career && (
        <CrewPicker
          session={session}
          blueprint={crewFor}
          catalogue={PART_CATALOGUE}
          system={HALDEN_SYSTEM}
          onLaunch={() => onCrewChoice?.(true)}
          onCancel={() => onCrewChoice?.(false)}
        />
      )}
      {name === 'flight' && <FundsChip session={session} />}
      <HintCard session={session} scene={name} />
      <Toasts session={session} />
      <MemoOverlay session={session} />
    </>
  );
}

export const CAREER_OVERLAY_CSS = `
.wxa-fundschip {
  position: absolute; top: 12px; pointer-events: none; z-index: 3; display: flex; flex-direction: column; gap: 3px;
  background: var(--wx-panel); border: 1px solid var(--wx-edge); border-top: 2px solid var(--wx-orange); border-radius: 4px; padding: 6px 9px;
  font: 700 13px/1.1 ui-monospace, Consolas, monospace; color: var(--wx-ink); white-space: nowrap;
}
.wxa-fundschip span { font: 600 9.5px/1 system-ui, 'Segoe UI', sans-serif; letter-spacing: 0.12em; text-transform: uppercase; color: var(--wx-dim); }
.wxa-hintcard {
  position: absolute; z-index: 3; pointer-events: auto; width: min(300px, calc(100vw - 24px)); box-sizing: border-box;
  background: var(--wx-panel); border: 1px solid var(--wx-edge); border-left: 3px solid #6fb3ff; border-radius: 4px;
  padding: 8px 11px 8px; box-shadow: 0 6px 18px rgba(0,0,0,0.35); font-size: 12.5px; line-height: 1.38;
  animation: wxa-hint-in 0.3s ease-out;
}
.wxa-hintcard .wxa-kicker { color: #8fc3ff; font-size: 9.5px; margin-bottom: 2px; }
.wxa-hintcard h3 { margin: 0 0 3px; font-size: 13.5px; }
.wxa-hintcard p { margin: 0; }
.wxa-hintcard .wxa-hint-actions { display: flex; flex-wrap: wrap; gap: 4px 10px; align-items: center; margin-top: 6px; }
.wxa-hintcard button { font: 600 11.5px/1 system-ui, 'Segoe UI', sans-serif; cursor: pointer; border-radius: 3px; padding: 5px 9px; }
.wxa-hintcard .wxa-hint-ok { background: #6fb3ff; color: #12161e; border: 1px solid #6fb3ff; }
.wxa-hintcard .wxa-hint-off { background: none; border: none; color: var(--wx-dim); text-decoration: underline; padding: 5px 0; }
@keyframes wxa-hint-in { from { opacity: 0; transform: translateY(-8px); } to { opacity: 1; transform: none; } }
`;

type Box = { left: number; top: number; right: number; bottom: number };

/**
 * Rectangles of the scene's HUD panels (`[data-scene=…] <selector>`; a `doc:` prefix looks in the
 * whole page), re-measured every animation frame and handed back only when they change. The HUD
 * belongs to the flight and map scenes, so the app looks at it rather than reaching into it: the
 * overlay places itself around the panels.
 */
function useHudBoxes(scene: SceneName | null, selectors: string[]): Record<string, Box | null> {
  const [boxes, setBoxes] = useState<Record<string, Box | null>>({});
  const key = selectors.join('|');
  useEffect(() => {
    let raf = 0;
    let last = '';
    const tick = () => {
      const out: Record<string, Box | null> = {};
      for (const s of selectors) {
        const el = !scene ? null : s.startsWith('doc:') ? document.querySelector(s.slice(4)) : document.querySelector(`[data-scene="${scene}"] ${s}`);
        const r = el && getComputedStyle(el).display !== 'none' ? el.getBoundingClientRect() : null;
        out[s] = r && r.width > 0 ? { left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom) } : null;
      }
      const sig = JSON.stringify(out);
      if (sig !== last) {
        last = sig;
        setBoxes(out);
      }
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [scene, key]);
  return boxes;
}

/**
 * What an onboarding card keeps clear of: the top-left readouts, the bottom-left key help, the
 * navball, the flight scene's own recover prompt (`.wxa-hint`); and it hides under any dialog
 * (`.wxa-backdrop`: the Esc menu, the incident report, the post-flight memo, the launch prompts).
 */
const HINT_AVOID = ['.wx-telemetry', '.wx-keys', '.wx-instruments', '.wxa-hint', 'doc:.wxa-backdrop'];

/**
 * Where an onboarding card sits over the flight and map scenes: bottom left, above the key help
 * (shown on large windows), below the telemetry panel, left of the navball; the toasts are bottom
 * right. At 800 x 450 that is x 12-302, y 225-438 (telemetry ends at 215, the navball starts at 314).
 */
function hintPlace(b: Record<string, Box | null>): Record<string, string> {
  const h = window.innerHeight;
  const keys = b['.wx-keys'];
  const bottom = keys ? h - keys.top + 8 : 12;
  const navLeft = b['.wx-instruments']?.left ?? window.innerWidth / 2 - 86;
  const teleBottom = b['.wx-telemetry']?.bottom ?? 0;
  let width = Math.max(180, Math.min(300, navLeft - 12 - 12));
  // The recover prompt is centred 150 px up and can be wide: stay left of it.
  const prompt = b['.wxa-hint'];
  if (prompt && prompt.left < 12 + width + 8) width = Math.max(160, prompt.left - 12 - 10);
  const maxHeight = Math.max(140, h - bottom - teleBottom - 10);
  return { left: '12px', bottom: `${bottom}px`, width: `${width}px`, maxHeight: `${maxHeight}px`, overflowY: 'auto', ...(width < 240 ? { fontSize: '11.5px', lineHeight: '1.3' } : {}) };
}

/** Keep keyboard focus off the card, so Space still stages and never "clicks" it. */
const noFocus = (e: MouseEvent) => e.preventDefault();

/**
 * The onboarding memo on screen (career mode). Never blocks input; dismissing files it for good.
 * Floats over the flight and map scenes; the hub shows it `inline`, in the page above the doors.
 */
export function HintCard({ session, scene, inline = false }: { session: GameSession; scene: SceneName | null; inline?: boolean }) {
  const hint = session.hint.value;
  const floating = !inline && (scene === 'flight' || scene === 'map');
  const boxes = useHudBoxes(floating && hint ? scene : null, HINT_AVOID);
  const place = inline ? { position: 'static', width: 'auto', marginBottom: '12px' } : floating ? hintPlace(boxes) : undefined;
  if (!hint || !place || (floating && boxes['doc:.wxa-backdrop'])) return null;
  return (
    <div class="wxa">
      <style>{APP_CSS + CAREER_OVERLAY_CSS}</style>
      <div class="wxa-hintcard" role="note" data-hint={hint.id} style={place}>
        <div class="wxa-kicker">Flight Operations Onboarding</div>
        <h3>{hint.title}</h3>
        <p>{hint.text}</p>
        <div class="wxa-hint-actions">
          <button type="button" class="wxa-hint-ok" tabIndex={-1} onMouseDown={noFocus} onClick={() => session.dismissHint()} data-hint-ok>
            Noted
          </button>
          <button type="button" class="wxa-hint-off" tabIndex={-1} onMouseDown={noFocus} onClick={() => session.setOnboarding(false)} data-hint-off>
            Stop onboarding memos
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * The programme's funds over the flight scene in career mode (the HUD is not the app's). It sits
 * at the top, just right of the HUD's mission-clock card (`.wx-top-card`, which widens with a long
 * vessel name), following its right edge; 116 px right of centre until it is measured. At
 * 800 x 450 that is x 517-587 between the clock (ends 509) and the staging panel (starts 606).
 */
export function FundsChip({ session }: { session: GameSession }) {
  void session.revision.value;
  const boxes = useHudBoxes('flight', ['.wx-top-card', 'doc:.wxa-backdrop']);
  const clock = boxes['.wx-top-card'];
  const left = clock ? `${clock.right + 8}px` : 'calc(50% + 116px)';
  const c = session.career;
  // Out of the way while a dialog is up (the Esc menu, the incident report, the post-flight memo).
  if (!c || boxes['doc:.wxa-backdrop']) return null;
  return (
    <div class="wxa">
      <style>{APP_CSS + CAREER_OVERLAY_CSS}</style>
      <div class="wxa-fundschip" data-funds-chip style={{ left }}>
        <span>Funds</span>
        {formatFunds(c.funds)}
      </div>
    </div>
  );
}

/** Seconds a toast stays up (wall clock; it is only a notice, nothing in the game waits on it). */
const TOAST_SECONDS = 7;

export const TOAST_CSS = `
.wxa-toasts { position: absolute; right: 12px; bottom: 12px; display: flex; flex-direction: column; gap: 6px; align-items: flex-end; pointer-events: none; z-index: 4; max-width: min(380px, calc(100vw - 24px)); }
.wxa-toastc {
  pointer-events: auto; cursor: pointer; background: var(--wx-panel); border: 1px solid var(--wx-edge);
  border-left: 3px solid var(--wx-orange); border-radius: 4px; padding: 7px 12px; font-size: 13px;
  box-shadow: 0 6px 18px rgba(0,0,0,0.35); display: flex; gap: 10px; align-items: baseline;
  animation: wxa-in 0.25s ease-out;
}
.wxa-toastc[data-kind='payment'], .wxa-toastc[data-kind='allocation'] { border-left-color: #8fd18f; }
.wxa-toastc[data-kind='charge'] { border-left-color: #ff8f7a; }
.wxa-toastc[data-kind='contract'] { border-left-color: var(--wx-orange); }
.wxa-toast-amt { font: 700 12.5px/1 ui-monospace, Consolas, monospace; white-space: nowrap; }
.wxa-toast-amt.wxa-plus { color: #8fd18f; }
.wxa-toast-amt.wxa-minus { color: #ff8f7a; }
@keyframes wxa-in { from { opacity: 0; transform: translateX(16px); } to { opacity: 1; transform: none; } }
`;

function ToastItem({ toast, onDone }: { toast: Toast; onDone: () => void }) {
  useEffect(() => {
    const t = setTimeout(onDone, TOAST_SECONDS * 1000);
    return () => clearTimeout(t);
  }, [toast.id]);
  const f = toast.funds;
  return (
    <div class="wxa-toastc" data-kind={toast.kind} role="status" title="Dismiss" onClick={onDone}>
      <span>{toast.text}</span>
      {f !== undefined && f !== 0 && <span class={`wxa-toast-amt ${f > 0 ? 'wxa-plus' : 'wxa-minus'}`}>{formatFunds(f, true)}</span>}
    </div>
  );
}

/** Career notices, newest at the bottom; each goes after a few seconds or when clicked. */
export function Toasts({ session }: { session: GameSession }) {
  const list = session.toasts.value;
  if (list.length === 0) return null;
  return (
    <div class="wxa">
      <style>{APP_CSS + TOAST_CSS}</style>
      <div class="wxa-toasts" data-toasts>
        {list.map((t) => (
          <ToastItem key={t.id} toast={t} onDone={() => session.dismissToast(t.id)} />
        ))}
      </div>
    </div>
  );
}
