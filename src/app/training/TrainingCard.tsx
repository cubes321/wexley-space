import { signal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import type { SceneName } from '../scene';
import type { GameSession } from '../session';
import { APP_CSS } from '../ui';
import { HINT_AVOID, hintPlace, useHudBoxes, type Box } from '../hudBoxes';
import { LESSONS, type HudTarget } from './steps';

/**
 * The Flight Training card (the steps are in `steps.ts`): the current instruction, a live figure
 * to watch, any correction in amber, and outlines round the HUD panels it talks about. Like the
 * onboarding memo it never takes keyboard focus (Space must still stage) and hides under dialogs.
 */

/** The instructor's voice on or off (for this page). */
export const trainingVoiceOn = signal(true);

const CSS = `
.wxa-train {
  position: absolute; z-index: 3; pointer-events: auto; box-sizing: border-box;
  background: var(--wx-panel); border: 1px solid var(--wx-edge); border-left: 3px solid #8fd18f; border-radius: 4px;
  padding: 0 0 9px; box-shadow: 0 6px 18px rgba(0,0,0,0.4); font-size: 12.5px; line-height: 1.4;
}
.wxa-train-bar { height: 3px; background: rgba(255,255,255,0.08); border-radius: 4px 4px 0 0; overflow: hidden; }
.wxa-train-bar > div { height: 100%; background: #8fd18f; transition: width 0.4s ease-out; }
.wxa-train-body { padding: 7px 11px 0; }
.wxa-train-head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
.wxa-train .wxa-kicker { color: #a8dca8; font-size: 9.5px; margin-bottom: 2px; }
.wxa-train h3 { margin: 0 0 4px; font-size: 14px; }
.wxa-train p { margin: 0; }
.wxa-train-step { animation: wxa-train-in 0.3s ease-out; }
.wxa-train kbd {
  font: 700 11px/1 ui-monospace, Consolas, monospace; color: var(--wx-ink); background: rgba(255,255,255,0.1);
  border: 1px solid var(--wx-edge); border-bottom-width: 2px; border-radius: 3px; padding: 1px 5px; white-space: nowrap;
}
.wxa-train-readout {
  margin-top: 7px; padding: 5px 8px; border-radius: 3px; background: rgba(143,209,143,0.1);
  font: 600 12px/1.3 ui-monospace, Consolas, monospace; color: #c8eec8;
}
.wxa-train-adv {
  margin-top: 7px; padding: 6px 8px; border-radius: 3px; background: rgba(242,140,40,0.16); border-left: 3px solid var(--wx-orange);
  animation: wxa-train-in 0.25s ease-out;
}
.wxa-train-actions { display: flex; flex-wrap: wrap; gap: 5px 8px; align-items: center; margin-top: 8px; }
.wxa-train button { font: 600 11.5px/1 system-ui, 'Segoe UI', sans-serif; cursor: pointer; border-radius: 3px; padding: 5px 9px; color: var(--wx-ink); background: rgba(255,255,255,0.06); border: 1px solid var(--wx-edge); }
.wxa-train button:hover { border-color: #8fd18f; }
.wxa-train button.wxa-train-go { background: #8fd18f; color: #12161e; border-color: #8fd18f; }
.wxa-train button.wxa-train-link { background: none; border: none; color: var(--wx-dim); text-decoration: underline; padding: 5px 0; }
.wxa-train button.wxa-train-voice { font-size: 10.5px; color: var(--wx-dim); cursor: pointer; background: none; border: none; padding: 0; text-decoration: underline dotted; white-space: nowrap; flex: none; }
.wxa-train-ring {
  position: absolute; z-index: 2; pointer-events: none; border: 2px solid #8fd18f; border-radius: 6px;
  box-shadow: 0 0 0 3px rgba(143,209,143,0.18); animation: wxa-train-pulse 1.6s ease-in-out infinite;
}
@keyframes wxa-train-in { from { opacity: 0; transform: translateY(-6px); } to { opacity: 1; transform: none; } }
@keyframes wxa-train-pulse { 0%, 100% { opacity: 0.95; } 50% { opacity: 0.35; } }
`;

/** Text with `[Key]` drawn as key caps. */
function Keyed({ text }: { text: string }) {
  const parts: ComponentChildren[] = [];
  const re = /\[([^\]]+)\]/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index > last) parts.push(text.slice(last, m.index));
    parts.push(<kbd key={m.index}>{m[1]}</kbd>);
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return <>{parts}</>;
}

/** HUD selectors for the panels a step outlines (`row:<label>` is a telemetry row). */
const TARGETS: Record<HudTarget, string[]> = {
  telemetry: ['.wx-telemetry'],
  staging: ['.wx-staging'],
  instruments: ['.wx-instruments'],
  apsides: ['row:Apoapsis', 'row:Periapsis'],
};

/** Rectangles of telemetry rows by label (the HUD's rows have no ids of their own). */
function useRowBoxes(active: boolean, labels: string[]): Box[] {
  const [boxes, setBoxes] = useState<Box[]>([]);
  const key = labels.join('|');
  useEffect(() => {
    if (!active || labels.length === 0) {
      setBoxes([]);
      return;
    }
    let raf = 0;
    let last = '';
    const tick = () => {
      const out: Box[] = [];
      for (const row of document.querySelectorAll('[data-scene="flight"] .wx-telemetry .wx-row')) {
        const label = row.querySelector('.wx-label')?.textContent ?? '';
        if (!labels.includes(label)) continue;
        const r = row.getBoundingClientRect();
        if (r.width > 0) out.push({ left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom) });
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
  }, [active, key]);
  return boxes;
}

const noFocus = (e: MouseEvent) => e.preventDefault();

export function TrainingCard({
  session,
  scene,
  onRestart,
  onLeave,
  onNext,
}: {
  session: GameSession;
  scene: SceneName | null;
  onRestart: () => void;
  onLeave: () => void;
  /** Start the next lesson (offered at the end of one that has a next). */
  onNext: (lesson: number) => void;
}) {
  const view = session.trainingView.value;
  const floating = !!view && (scene === 'flight' || scene === 'map');
  const targets = floating && scene === 'flight' ? (view.step.highlight ?? []).flatMap((t) => TARGETS[t]) : [];
  const panels = targets.filter((t) => !t.startsWith('row:'));
  const boxes = useHudBoxes(floating ? scene : null, [...HINT_AVOID, ...panels]);
  const rows = useRowBoxes(targets.length > 0, targets.filter((t) => t.startsWith('row:')).map((t) => t.slice(4)));
  if (!view || !floating || boxes['doc:.wxa-backdrop']) return null;

  const place = hintPlace(boxes);
  const { step, advisory, readout } = view;
  const rings = [...panels.map((p) => boxes[p]).filter((b): b is Box => !!b), ...rows];
  const end = step.kind === 'end';
  const voiceOn = trainingVoiceOn.value;
  return (
    <div class="wxa">
      <style>{APP_CSS + CSS}</style>
      {rings.map((b, i) => (
        <div key={`${step.id}-${i}`} class="wxa-train-ring" style={{ left: `${b.left - 4}px`, top: `${b.top - 4}px`, width: `${b.right - b.left + 8}px`, height: `${b.bottom - b.top + 8}px` }} />
      ))}
      <div class="wxa-train" role="region" aria-label="Flight Training" aria-live="polite" data-training-step={step.id} data-training-advisory={advisory?.id ?? ''} style={place}>
        <div class="wxa-train-bar">
          <div style={{ width: `${(100 * view.number) / view.total}%` }} />
        </div>
        <div class="wxa-train-body">
          <div class="wxa-train-head">
            <div class="wxa-kicker">
              Flight Training · Lesson {view.lesson} · {view.number}/{view.total}
            </div>
            <button
              type="button"
              class="wxa-train-voice"
              tabIndex={-1}
              onMouseDown={noFocus}
              title={voiceOn ? 'Mute the training officer' : 'Unmute the training officer'}
              onClick={() => (trainingVoiceOn.value = !voiceOn)}
              data-training-voice
            >
              {voiceOn ? 'Voice on' : 'Voice off'}
            </button>
          </div>
          <div class="wxa-train-step" key={step.id}>
            <h3>{step.title}</h3>
            <p>
              <Keyed text={step.text} />
            </p>
          </div>
          {readout && <div class="wxa-train-readout">{readout}</div>}
          {advisory && (
            <div class="wxa-train-adv" role="alert" key={advisory.id}>
              <Keyed text={advisory.text} />
            </div>
          )}
          <div class="wxa-train-actions">
            {step.kind === 'read' && (
              <button type="button" class="wxa-train-go" tabIndex={-1} onMouseDown={noFocus} onClick={() => session.continueTraining()} data-training-continue>
                Continue
              </button>
            )}
            {end ? (
              <>
                {view.nextLesson !== null && (
                  <button type="button" class="wxa-train-go" tabIndex={-1} onMouseDown={noFocus} onClick={() => onNext(view.nextLesson!)} data-training-next>
                    Lesson {view.nextLesson}: {LESSONS[view.nextLesson - 1].title.toLowerCase()}
                  </button>
                )}
                <button type="button" class={view.nextLesson === null ? 'wxa-train-go' : undefined} tabIndex={-1} onMouseDown={noFocus} onClick={onLeave} data-training-leave>
                  Main menu
                </button>
                <button type="button" tabIndex={-1} onMouseDown={noFocus} onClick={() => session.putTrainingCardAway()} data-training-keep>
                  Keep flying
                </button>
              </>
            ) : (
              <>
                {voiceOn && (
                  <button type="button" tabIndex={-1} onMouseDown={noFocus} onClick={() => session.repeatTrainingLine()} data-training-repeat>
                    Repeat
                  </button>
                )}
                {step.kind !== 'read' && (
                  <button type="button" tabIndex={-1} onMouseDown={noFocus} onClick={onRestart} data-training-restart>
                    Restart
                  </button>
                )}
                <button type="button" class="wxa-train-link" tabIndex={-1} onMouseDown={noFocus} onClick={onLeave} data-training-leave>
                  Leave training
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
