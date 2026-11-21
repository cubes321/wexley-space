import { useState } from 'preact/hooks';
import { stageEntries } from '../../scenes/builder/model';
import type { BuilderStore } from '../../scenes/builder/store';
import { fmtKg, fmtMs, fmtTime, fmtTwr } from './format';
import { PartIcon } from './PartIcon';

/**
 * Readouts and the staging editor. Stages are listed last-to-fire at the top, stage 0 (liftoff)
 * at the bottom, like the rocket. Entries can be dragged between stages or nudged with the
 * arrow buttons; ▼ on a stage-0 entry inserts a new first stage.
 */
export function StagingPanel(props: { store: BuilderStore }) {
  const { store } = props;
  const design = store.design.value;
  const report = store.report.value;
  const rows = stageEntries(design, store.catalogue);
  const [dragOver, setDragOver] = useState<number | null>(null);

  const order = rows.map((_, i) => i).reverse();
  const onDrop = (k: number) => (e: DragEvent) => {
    e.preventDefault();
    setDragOver(null);
    const ids = e.dataTransfer?.getData('text/plain');
    if (ids) store.moveToStage(ids.split(','), k);
  };

  return (
    <aside class="wxb-panel wxb-staging">
      <header class="wxb-title">Performance Forecast</header>
      <div class="wxb-summary">
        <div><span>Mass</span><b data-readout="mass">{fmtKg(report.wetMass)}</b></div>
        <div><span>Δv vacuum</span><b data-readout="dv-vac">{fmtMs(report.totalDeltaVVac)}</b></div>
        <div><span>Δv sea level</span><b data-readout="dv-sl">{fmtMs(report.totalDeltaVSL)}</b></div>
        <div>
          <span>Liftoff TWR</span>
          <b data-readout="twr" class={report.rows[0] && report.rows[0].sl.twr < 1 ? 'wxb-bad' : ''}>
            {report.rows[0] ? fmtTwr(report.rows[0].sl.twr) : '–'}
          </b>
        </div>
        <div><span>Parts</span><b>{report.partCount}</b></div>
        <div><span>Stages</span><b>{report.rows.length}</b></div>
      </div>
      {(report.errors.length > 0 || report.warnings.length > 0) && (
        <ul class="wxb-warnings" data-readout="warnings">
          {report.errors.map((w) => <li key={w} class="wxb-error">{w}</li>)}
          {report.warnings.map((w) => <li key={w}>{w}</li>)}
        </ul>
      )}
      <div class="wxb-staging-head">
        <span class="wxb-title wxb-sub">Staging Schedule</span>
        <span class="wxb-staging-tools">
          {!design.autoStaging && (
            <button type="button" class="wxb-btn wxb-small" onClick={store.resetStaging} title="Recompute the default staging">
              Auto
            </button>
          )}
          <button type="button" class="wxb-btn wxb-small" onClick={store.addStage} title="Add an empty stage at the end">
            + Stage
          </button>
        </span>
      </div>
      <div class="wxb-scroll wxb-stages">
        {rows.length === 0 && <div class="wxb-empty">No engines, decouplers or parachutes yet.</div>}
        {order.map((k) => {
          const stat = report.rows[k];
          return (
            <section
              key={k}
              class={'wxb-stage' + (dragOver === k ? ' wxb-drop' : '')}
              data-stage={k}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(k);
              }}
              onDragLeave={() => setDragOver((cur) => (cur === k ? null : cur))}
              onDrop={onDrop(k)}
            >
              <div class="wxb-stage-head">
                <b>Stage {k}</b>
                {k === 0 && <span class="wxb-muted"> · liftoff</span>}
                <button
                  type="button"
                  class="wxb-x"
                  title="Remove this stage (its parts join the stage before)"
                  disabled={rows.length <= 1}
                  onClick={() => store.removeStage(k)}
                >
                  ×
                </button>
              </div>
              {stat && stat.vac.thrustVac > 0 && (
                <div class="wxb-stage-stats" data-stage-stats={k}>
                  Δv {fmtMs(stat.vac.deltaVVac)} vac / {fmtMs(stat.sl.deltaVAtPressure)} SL
                  <br />
                  TWR {fmtTwr(stat.sl.twr)} SL / {fmtTwr(stat.vac.twr)} vac · burn {fmtTime(stat.vac.burnTime)}
                  <br />
                  {fmtKg(stat.sl.startMass)} → {fmtKg(stat.sl.endMass)}
                </div>
              )}
              {rows[k].length === 0 && <div class="wxb-empty">Empty stage. Drag parts here.</div>}
              {rows[k].map((entry) => {
                const def = store.catalogue[entry.defId];
                return (
                  <div
                    key={entry.ids.join()}
                    class="wxb-entry"
                    draggable
                    data-entry={entry.defId}
                    onDragStart={(e) => e.dataTransfer?.setData('text/plain', entry.ids.join(','))}
                    onPointerEnter={() => (store.highlight.value = entry.ids)}
                    onPointerLeave={() => (store.highlight.value = [])}
                  >
                    <PartIcon def={def} size={26} />
                    <span class="wxb-entry-name">
                      {def.name}
                      {entry.ids.length > 1 && <b> ×{entry.ids.length}</b>}
                    </span>
                    <button type="button" class="wxb-arrow" title="Fire later" onClick={() => store.moveToStage(entry.ids, k + 1)}>
                      ▲
                    </button>
                    <button type="button" class="wxb-arrow" title="Fire earlier" onClick={() => store.moveToStage(entry.ids, k - 1)}>
                      ▼
                    </button>
                  </div>
                );
              })}
            </section>
          );
        })}
      </div>
    </aside>
  );
}
