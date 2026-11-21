import { useState } from 'preact/hooks';
import type { GameSession, Result } from './session';
import { MANUAL_SLOTS, type SlotId, type SlotInfo } from './saves';
import { Buttons } from './ui';

/**
 * The save / load panel (S11), on the hub (save and load) and the start screen (load only):
 * the autosave, the quicksave and three labelled manual slots, plus export to and import from a
 * text file. Unreadable saves are listed with the reason, never fatal.
 */

/** Offer `text` to the browser as a file download. */
export function downloadText(filename: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Ask the player for a text file; resolves with its text, or null if cancelled or unreadable. */
export function pickTextFile(): Promise<string | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,.txt,.wexley,application/json,text/plain';
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return resolve(null);
      file.text().then(resolve, () => resolve(null));
    };
    input.click();
  });
}

export function exportFilename(programmeName: string): string {
  const slug =
    programmeName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .replace(/^wexley-/, '') || 'programme';
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `wexley-${slug}-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.json`;
}

function describe(s: SlotInfo): string {
  if (s.status === 'empty') return 'Empty';
  if (s.status === 'error') return `Unreadable: ${s.error}`;
  return `${s.label}${s.vessels !== undefined ? ` · ${s.vessels} vessel${s.vessels === 1 ? '' : 's'}` : ''}`;
}

export function SavesPanel({
  session,
  mode,
  onLoaded,
}: {
  session: GameSession;
  mode: 'hub' | 'start';
  /** Called after a successful load or import (the world has been replaced). */
  onLoaded: (r: Result) => void;
}) {
  const [label, setLabel] = useState('');
  const [armed, setArmed] = useState<string | null>(null);
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);
  const slots = session.slotList();
  const show = (r: Result) => setMessage({ text: r.message, ok: r.ok });
  const isManual = (id: SlotId): id is (typeof MANUAL_SLOTS)[number] => typeof id === 'number';

  /** Two-step buttons for anything that discards something. */
  const guarded = (key: string, needed: boolean, run: () => void) => () => {
    if (needed && armed !== key) {
      setArmed(key);
      return;
    }
    setArmed(null);
    run();
  };

  const load = (id: SlotId) => {
    const r = session.loadSlot(id);
    show(r);
    if (r.ok) onLoaded(r);
  };

  const doImport = async () => {
    const text = await pickTextFile();
    if (text === null) return;
    const r = session.importText(text);
    show(r);
    if (r.ok) onLoaded(r);
  };

  const doExport = () => {
    const text = session.exportText();
    if (!text) return show({ ok: false, message: 'Nothing to export: no programme is running.' });
    downloadText(exportFilename(session.programme?.name ?? 'programme'), text);
    show({ ok: true, message: 'Exported. Keep it somewhere Legal cannot find it.' });
  };

  const inHub = mode === 'hub';
  // Loading or importing replaces the running programme (hub) or the autosave behind "Continue".
  const replaces = inHub || session.continueInfo() !== null;
  const replaceLabel = inHub ? 'Discard current?' : 'Replace autosave?';
  return (
    <div class="wxa-saves">
      {!session.persistent && (
        <div class="wxa-error" style={{ marginTop: 0, marginBottom: '8px' }}>
          Browser storage is blocked: saves last only until this page closes. Export to keep them.
        </div>
      )}
      {inHub && (
        <input
          class="wxa-input"
          placeholder={`Label for a manual save (default: ${session.programme?.name ?? 'programme'})`}
          aria-label="Save label"
          maxLength={60}
          value={label}
          onInput={(e) => setLabel((e.target as HTMLInputElement).value)}
        />
      )}
      <div class="wxa-slots">
        {slots.map((s) => {
          const key = String(s.id);
          const items = [];
          if (inHub && isManual(s.id)) {
            const id = s.id;
            items.push({
              label: armed === `save-${key}` ? 'Overwrite?' : 'Save',
              onClick: guarded(`save-${key}`, s.status !== 'empty', () => show(session.saveToSlot(id, label))),
            });
          }
          items.push({
            label: armed === `load-${key}` ? replaceLabel : 'Load',
            disabled: s.status !== 'ok',
            onClick: guarded(`load-${key}`, replaces && (inHub || s.id !== 'auto'), () => load(s.id)),
          });
          return (
            <div class="wxa-slot" key={key} data-slot={key}>
              <div class="wxa-slot-name">{s.name}</div>
              <div class="wxa-slot-actions">
                {items.map((it) => (
                  <button key={it.label} type="button" class="wxa-btn wxa-mini" disabled={it.disabled} data-action={it.label} onClick={it.onClick}>
                    {it.label}
                  </button>
                ))}
              </div>
              <div class={`wxa-slot-label ${s.status === 'error' ? 'wxa-warn' : ''}`} title={describe(s)}>
                {describe(s)}
              </div>
            </div>
          );
        })}
      </div>
      <Buttons
        row
        items={[
          ...(inHub ? [{ label: 'Export to file', onClick: doExport }] : []),
          {
            label: armed === 'import' ? replaceLabel : 'Import from file',
            onClick: guarded('import', replaces, () => void doImport()),
          },
        ]}
      />
      {message && <div class={message.ok ? 'wxa-note' : 'wxa-error'} style={{ marginTop: '8px' }}>{message.text}</div>}
    </div>
  );
}
