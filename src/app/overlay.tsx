import type { Signal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import { formatFunds } from '../career';
import type { SceneName } from './scene';
import type { GameSession, Toast } from './session';
import { APP_CSS, MemoOverlay, PadPrompt, type PadPromptState } from './ui';

/**
 * Everything the app draws above the scenes (S11, career toasts by S12): the post-flight memo,
 * the "pad occupied" question when launching, and career notices (contract completed, payment
 * received, allocation issued) as toasts over whatever scene is up.
 */
export function AppOverlay({
  session,
  scene,
  padPrompt,
  onPadChoice,
}: {
  session: GameSession;
  scene: Signal<SceneName | null>;
  padPrompt: Signal<PadPromptState | null>;
  onPadChoice: (choice: 'recover' | 'scrap' | 'cancel') => void;
}) {
  const prompt = padPrompt.value;
  void scene.value;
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
      <Toasts session={session} />
      <MemoOverlay session={session} />
    </>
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
