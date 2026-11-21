import type { Signal } from '@preact/signals';
import { useState } from 'preact/hooks';
import { APP_CSS, Buttons, ConfirmDialog } from '../../app/ui';
import type { OrbitSchematic } from '../../render/tracking/schematic';
import { TimeBar } from './TimeBar';
import { TRACKING_CSS } from './style';
import {
  filterRows,
  formatAltitude,
  formatMet,
  formatOrbitSummary,
  formatPeriod,
  sortRows,
  type SortKey,
  type TrackingRow,
} from './trackingData';

/**
 * The tracking station's panels (S11): the vessel list (sortable, debris hidden by default),
 * the selected vessel's schematic and facts, and Fly / Rename / Recover / Terminate. The scene
 * owns the data (signals refreshed a few times a second) and does the actions.
 */

export interface TrackingPicture {
  pic: OrbitSchematic;
  bodyColour: string;
  atmosphereColour: string | null;
}

export interface TrackingModel {
  rows: Signal<TrackingRow[]>;
  ut: Signal<number>;
  warpIndex: Signal<number>;
  /** The world's last warp message ("held at 100×: ..."). */
  notice: Signal<string | null>;
  selected: Signal<string | null>;
  picture: Signal<TrackingPicture | null>;
  /** Feedback from the last action. */
  message: Signal<string | null>;
}

export interface TrackingActions {
  back(): void;
  warp(step: number): void;
  select(id: string): void;
  fly(id: string): void;
  rename(id: string, name: string): void;
  recover(id: string): void;
  canRecover(id: string): boolean;
  /** Career mode: what recovering it now would pay ("§12,000 (on the range, 90%)"); null in sandbox or when it cannot be recovered. (S12) */
  recoveryEstimate(id: string): string | null;
  terminate(id: string): void;
}

const COLUMNS: { key: SortKey; label: string }[] = [
  { key: 'name', label: 'Vessel' },
  { key: 'status', label: 'Situation' },
  { key: 'body', label: 'Body' },
  { key: 'met', label: 'Mission time' },
];

function Picture({ p }: { p: TrackingPicture }) {
  const { pic } = p;
  const c = pic.centre;
  return (
    <svg class="wxt-pic" viewBox={`0 0 ${pic.size} ${pic.size}`} role="img" aria-label="Schematic orbit">
      {pic.atmosphereR !== null && <circle cx={c.x} cy={c.y} r={pic.atmosphereR} fill={p.atmosphereColour ?? '#6fb4e8'} opacity={0.22} />}
      {pic.path && (
        <path
          d={pic.path}
          fill="none"
          stroke={pic.suborbital ? '#ffb27a' : '#f28c28'}
          stroke-width={1.6}
          stroke-dasharray={pic.closed ? undefined : '5 4'}
        />
      )}
      <circle cx={c.x} cy={c.y} r={pic.bodyR} fill={p.bodyColour} />
      {pic.ap && (
        <g>
          <circle cx={pic.ap.x} cy={pic.ap.y} r={3} fill="#e9e4d8" />
          <text x={pic.ap.x + 5} y={pic.ap.y - 5} fill="#e9e4d8" font-size="10">
            Ap
          </text>
        </g>
      )}
      {pic.pe && (
        <g>
          <circle cx={pic.pe.x} cy={pic.pe.y} r={3} fill="#e9e4d8" />
          <text x={pic.pe.x + 5} y={pic.pe.y - 5} fill="#e9e4d8" font-size="10">
            Pe
          </text>
        </g>
      )}
      <circle cx={pic.vessel.x} cy={pic.vessel.y} r={4.5} fill="#ffffff" stroke="#f28c28" stroke-width={2} />
    </svg>
  );
}

function Detail({ row, model, actions }: { row: TrackingRow; model: TrackingModel; actions: TrackingActions }) {
  const [renaming, setRenaming] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const pic = model.picture.value;
  const canRecover = actions.canRecover(row.id);
  const estimate = canRecover ? actions.recoveryEstimate(row.id) : null;
  const submitRename = () => {
    if (renaming !== null) actions.rename(row.id, renaming);
    setRenaming(null);
  };
  return (
    <div class="wxt-detail">
      <div>
        <div class="wxt-kicker">{row.crewed ? 'Vessel' : 'Debris'}</div>
        {renaming === null ? (
          <h2 class="wxa-heading" style={{ margin: 0 }}>
            {row.name}
          </h2>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              submitRename();
            }}
          >
            <input
              class="wxa-input"
              aria-label="New name"
              value={renaming}
              maxLength={40}
              ref={(el) => el?.focus()}
              onInput={(e) => setRenaming((e.target as HTMLInputElement).value)}
              onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), setRenaming(null))}
              onBlur={submitRename}
            />
          </form>
        )}
      </div>
      {pic && <Picture p={pic} />}
      <dl class="wxt-facts">
        <dt>Situation</dt>
        <dd>
          {row.status}, {row.bodyName}
        </dd>
        {row.situation === 'landed' || row.status === 'In flight' ? (
          <>
            <dt>Altitude</dt>
            <dd>{formatAltitude(row.altitude)}</dd>
          </>
        ) : (
          <>
            <dt>Apoapsis</dt>
            <dd>{row.ap === null ? 'none (escaping)' : formatAltitude(row.ap)}</dd>
            <dt>Periapsis</dt>
            <dd>{row.pe === null ? '—' : formatAltitude(row.pe)}</dd>
            <dt>Period</dt>
            <dd>{formatPeriod(row.period)}</dd>
            <dt>Altitude now</dt>
            <dd>{formatAltitude(row.altitude)}</dd>
          </>
        )}
        <dt>Mission time</dt>
        <dd>{formatMet(row.met)}</dd>
        {estimate && (
          <>
            <dt>Recovery value</dt>
            <dd data-readout="recovery">{estimate}</dd>
          </>
        )}
      </dl>
      <div class="wxt-actions">
        <button type="button" class="wxa-btn wxa-primary" data-action="Fly" onClick={() => actions.fly(row.id)}>
          Fly
        </button>
        <button type="button" class="wxa-btn" data-action="Rename" onClick={() => setRenaming(row.name)}>
          Rename
        </button>
        <button
          type="button"
          class="wxa-btn"
          data-action="Recover"
          disabled={!canRecover}
          title={canRecover ? (estimate ? `Refund ${estimate}` : undefined) : 'Only a vessel landed on the home world can be recovered'}
          onClick={() => actions.recover(row.id)}
        >
          Recover
        </button>
        <button type="button" class="wxa-btn" data-action="Terminate" onClick={() => setConfirm(true)}>
          Terminate
        </button>
      </div>
      {model.message.value && <div class="wxt-message">{model.message.value}</div>}
      {confirm && (
        <div class="wxa" style={{ position: 'fixed', inset: 0, zIndex: 5 }}>
          <ConfirmDialog
            kicker="Asset management"
            heading={`Terminate ${row.name}?`}
            onCancel={() => setConfirm(false)}
            items={[
              {
                label: 'Terminate',
                primary: true,
                onClick: () => {
                  setConfirm(false);
                  actions.terminate(row.id);
                },
              },
            ]}
          >
            <p>The vessel will be removed from the books and from the sky. This cannot be undone, only regretted.</p>
          </ConfirmDialog>
        </div>
      )}
    </div>
  );
}

export function TrackingUI({ model, actions }: { model: TrackingModel; actions: TrackingActions }) {
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'met', desc: true });
  const [hideDebris, setHideDebris] = useState(true);
  const all = model.rows.value;
  const rows = sortRows(filterRows(all, { hideDebris }), sort.key, sort.desc);
  const debris = all.filter((r) => !r.crewed).length;
  const selected = all.find((r) => r.id === model.selected.value) ?? null;
  const header = (key: SortKey) => setSort((s) => ({ key, desc: s.key === key ? !s.desc : key === 'met' }));
  return (
    <div class="wxa wxt">
      <style>{APP_CSS + TRACKING_CSS}</style>
      <div class="wxt-top">
        <div class="wxt-back">
          <Buttons items={[{ label: '‹ Hub', key: 'Esc', onClick: actions.back }]} />
        </div>
        <div class="wxt-title">
          <div class="wxt-kicker">Wexley Space Corporation</div>
          <h1>Tracking Station</h1>
        </div>
        <TimeBar ut={model.ut.value} warpIndex={model.warpIndex.value} notice={model.notice.value} onWarp={actions.warp} />
      </div>
      <div class="wxt-main">
        <div class="wxt-card">
          <div class="wxt-card-head">
            <h2>
              Vessels under management <span class="wxa-dim">({rows.length})</span>
            </h2>
            <label class="wxt-check">
              <input type="checkbox" checked={hideDebris} onChange={(e) => setHideDebris((e.target as HTMLInputElement).checked)} />
              Hide debris{debris > 0 ? ` (${debris})` : ''}
            </label>
          </div>
          <div class="wxt-scroll">
            {rows.length === 0 ? (
              <div class="wxt-empty">
                Nothing is currently under management. The sky remains, regrettably, unmonetised. Launch something
                from the Vehicle Assembly building.
              </div>
            ) : (
              <table class="wxt-table">
                <thead>
                  <tr>
                    {COLUMNS.map((c) => (
                      <th key={c.key} onClick={() => header(c.key)} aria-sort={sort.key === c.key ? (sort.desc ? 'descending' : 'ascending') : undefined}>
                        {c.label} {sort.key === c.key ? (sort.desc ? '▾' : '▴') : ''}
                      </th>
                    ))}
                    <th style={{ cursor: 'default' }}>Orbit / altitude</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id} data-vessel={r.id} aria-selected={r.id === model.selected.value} onClick={() => actions.select(r.id)} onDblClick={() => actions.fly(r.id)}>
                      <td class={`wxt-name ${r.crewed ? '' : 'wxt-debris'}`}>
                        {r.name}
                        {r.active && <span class="wxt-tag">active</span>}
                      </td>
                      <td class={`wxt-status-${r.status.replace(' ', '.')}`}>{r.status}</td>
                      <td>{r.bodyName}</td>
                      <td>{formatMet(r.met)}</td>
                      <td>{formatOrbitSummary(r)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
        <div class="wxt-card">
          {selected ? (
            <Detail key={selected.id} row={selected} model={model} actions={actions} />
          ) : (
            <div class="wxt-empty">Select a vessel to see its orbit. Double-click to fly it.</div>
          )}
        </div>
      </div>
    </div>
  );
}
