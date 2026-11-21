import { useEffect, useState } from 'preact/hooks';
import type { PartDef } from '../../core/types';
import type { BuilderStore } from '../../scenes/builder/store';
import { Palette } from './Palette';
import { StagingPanel } from './StagingPanel';
import { BUILDER_CSS } from './styles';
import { fmtFunds } from './format';

/** The rocket builder's overlay: top bar, part palette (left), forecast and staging (right). */
export function BuilderUI(props: {
  store: BuilderStore;
  parts: PartDef[];
  onGrab: (defId: string, clientX: number, clientY: number) => void;
  /** Leave the Vehicle Assembly building for the programme hub (the design is kept). */
  onExit: () => void;
}) {
  const { store } = props;
  return (
    <div class="wxb-root">
      <style>{BUILDER_CSS}</style>
      <TopBar store={store} onExit={props.onExit} />
      <Palette store={store} parts={props.parts} onGrab={props.onGrab} />
      <StagingPanel store={store} />
      <Footer store={store} />
    </div>
  );
}

function TopBar(props: { store: BuilderStore; onExit: () => void }) {
  const { store } = props;
  const design = store.design.value;
  const report = store.report.value;
  const budget = store.budget.value;
  const [filesOpen, setFilesOpen] = useState(false);
  const blocked = report.errors.length > 0 || (!!budget && !budget.ok);
  const why = report.errors[0] ?? budget?.reason ?? null;

  return (
    <div class="wxb-panel wxb-top">
      <button type="button" class="wxb-btn" onClick={props.onExit} title="Back to the programme hub (the design is kept)" data-action="hub">
        ‹ Hub
      </button>
      <span class="wxb-brand">WEXLEY · Vehicle Assembly</span>
      <input
        class="wxb-name"
        aria-label="Design name"
        value={design.name}
        maxLength={60}
        onInput={(e) => store.rename((e.target as HTMLInputElement).value)}
      />
      <button type="button" class="wxb-btn" onClick={store.newDesign}>New</button>
      <button type="button" class="wxb-btn" onClick={() => store.save()} data-action="save">Save</button>
      <span class="wxb-files">
        <button type="button" class="wxb-btn" onClick={() => setFilesOpen(!filesOpen)} data-action="files">
          Load ▾
        </button>
        {filesOpen && (
          <div class="wxb-panel wxb-dropdown">
            <button
              type="button"
              class="wxb-file wxb-file-ref"
              onClick={() => {
                store.loadInternOne();
                setFilesOpen(false);
              }}
            >
              Intern One <span class="wxb-muted">(reference rocket)</span>
            </button>
            {store.savedNames.value.length === 0 && <div class="wxb-empty">No saved designs on file.</div>}
            {store.savedNames.value.map((name) => (
              <div class="wxb-file-row" key={name}>
                <button
                  type="button"
                  class="wxb-file"
                  data-load={name}
                  onClick={() => {
                    store.load(name);
                    setFilesOpen(false);
                  }}
                >
                  {name}
                </button>
                <button type="button" class="wxb-x" title={`Delete "${name}"`} onClick={() => store.deleteSaved(name)}>
                  ×
                </button>
              </div>
            ))}
          </div>
        )}
      </span>
      <button type="button" class="wxb-btn" onClick={store.loadInternOne} title="Load the reference rocket">
        Intern One
      </button>
      <span class="wxb-sep" />
      <button
        type="button"
        class={'wxb-btn' + (store.symmetry.value ? ' wxb-on' : '')}
        onClick={store.toggleSymmetry}
        title="Side-mounted parts are placed in mirrored pairs"
        data-action="symmetry"
      >
        Symmetry: {store.symmetry.value ? 'pairs' : 'single'}
      </button>
      <button type="button" class="wxb-btn" onClick={store.undo} title="Undo (Ctrl+Z)">Undo</button>
      <span class="wxb-grow" />
      {budget && (
        <span class={'wxb-budget' + (budget.left < 0 ? ' wxb-bad' : '')} data-readout="budget" title={`Funds on hand: ${fmtFunds(budget.funds)}`}>
          <span class="wxb-muted">Cost</span> <b data-readout="cost">{fmtFunds(budget.cost)}</b>
          <span class="wxb-muted"> · left after launch</span> <b data-readout="left">{fmtFunds(budget.left)}</b>
        </span>
      )}
      <button
        type="button"
        class="wxb-btn wxb-launch"
        disabled={blocked}
        title={blocked ? (why ?? '') :report.warnings.join('\n') || 'Cleared for launch'}
        onClick={() => store.launch()}
        data-action="launch"
      >
        Launch
      </button>
    </div>
  );
}

function Footer(props: { store: BuilderStore }) {
  const { store } = props;
  const msg = store.message.value;
  useEffect(() => {
    if (!msg) return;
    const t = setTimeout(() => {
      if (store.message.value === msg) store.message.value = null;
    }, 4000);
    return () => clearTimeout(t);
  }, [msg, store]);
  return (
    <div class="wxb-footer">
      {msg && <div class={'wxb-toast' + (msg.kind === 'error' ? ' wxb-toast-bad' : '')}>{msg.text}</div>}
      <div class="wxb-hint">
        {store.held.value
          ? 'Click near a green node or a side to attach · click empty space or the palette to bin · right-click or Esc to cancel'
          : 'Pick a part from the palette · click a part to pick it up with everything below it · drag empty space to pan · wheel to zoom'}
      </div>
    </div>
  );
}
