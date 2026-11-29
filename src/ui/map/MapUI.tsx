import type { Signal } from '@preact/signals';
import { formatDistance, formatSpeed, formatWarp } from '../hud/format';
import { HUD_CSS } from '../hud/style';
import { WarpButton, WarpToButton } from '../hud/Hud';
import type { WarpToOffer } from '../hud/hudData';
import type { WarpToKind } from '../../core/types';
import { formatDuration, formatEccentricity, formatUt } from './format';
import type { MapInfo, NodePanelData } from './mapData';
import { MAP_CSS } from './style';

/**
 * The map's overlay: clock and warp, the orbit readout, the focus list, and a tooltip for the
 * marker under the mouse. Rendered once by the map scene; re-renders when its signals change
 * (info and tooltip about ten times a second, the focus list on change).
 */

export interface FocusItem {
  key: string;
  kind: 'body' | 'vessel';
  id: string;
  label: string;
  /** Indent level (moons under planets). */
  depth: number;
  colour: string;
  sub?: string;
}

export interface MapTooltip {
  x: number;
  y: number;
  title: string;
  rows: [string, string][];
  colour: string;
}

export interface MapUiModel {
  info: Signal<MapInfo | null>;
  focusItems: Signal<FocusItem[]>;
  focusKey: Signal<string | null>;
  tooltip: Signal<MapTooltip | null>;
  /** Which patch colours to show in the legend (CSS colours, one per patch drawn). */
  legend: Signal<{ colour: string; label: string }[]>;
  onFocus(item: FocusItem): void;
  /** The selected manoeuvre node (S7); null when the vessel has none. */
  node: Signal<NodePanelData | null>;
  /** Can the active vessel plan burns at all (it has an orbit)? */
  canPlan: Signal<boolean>;
  /** A one-line message (warp drops and the like), restarted by `seq`. */
  event: Signal<{ text: string; seq: number } | null>;
  nodeActions: NodeActions;
  /** The warp-to buttons' state, and what pressing one asks for (null stops). */
  warpTo: Signal<WarpToOffer | null>;
  onWarpTo(kind: WarpToKind | null): void;
}

/** What the node panel can ask of the scene; all changes go through world.setManeuverNodes. */
export interface NodeActions {
  /** Select the previous / next node. */
  cycle(step: 1 | -1): void;
  remove(): void;
  /** Change the selected node: delta-v components (m/s) or time (s). */
  adjust(change: { prograde?: number; radial?: number; ut?: number }): void;
}

export function MapUI({ model }: { model: MapUiModel }) {
  return (
    <div class="wx-hud wx-map">
      <style>{HUD_CSS + MAP_CSS}</style>
      <TopBar model={model} />
      <InfoPanel model={model} />
      <FocusPanel model={model} />
      <NodePanel model={model} />
      <Tooltip model={model} />
      <div class="wx-map-keys wx-panel">
        <b>wheel</b> zoom · <b>drag</b> pan · <b>Tab</b> / double-click focus (recentres) · <b>, .</b> warp · <b>M</b> / <b>Esc</b> flight
        <br />
        <b>click</b> trajectory: add node · <b>drag</b> handles or node · <b>wheel</b> on handle: fine ·{' '}
        <b>right-click</b> / <b>Del</b> delete
      </div>
    </div>
  );
}

function TopBar({ model }: { model: MapUiModel }) {
  const d = model.info.value;
  const ev = model.event.value;
  return (
    <div class="wx-top">
      <div class="wx-top-card wx-panel">
        <div class="wx-brand">Wexley Space Corporation · Orbital Planning</div>
        <div class="wx-clock">{d ? formatUt(d.ut) : 'Day - · --:--:--'}</div>
        <div class="wx-sub">
          <WarpButton code="Comma" label="◀" title="Slower time warp ( , )" disabled={!d || d.warpIndex === 0} />
          <span class={`wx-warp ${d && d.warpRate > 1 ? 'wx-warp-on' : ''}`}>{formatWarp(d?.warpRate ?? 1)}</span>
          <WarpButton code="Period" label="▶" title="Faster time warp ( . )" disabled={!d || d.warpIndex >= d.maxWarpIndex} />
          <span>{d?.vesselName ?? 'No active vessel'}</span>
          {d?.bodyName && <span class="wx-dim">{d.bodyName}</span>}
        </div>
      </div>
      {ev && (
        <div key={ev.seq} class="wx-event">
          {ev.text}
        </div>
      )}
    </div>
  );
}

function Row({ label, value, strong, action }: { label: string; value: string; strong?: boolean; action?: preact.ComponentChildren }) {
  return (
    <div class={`wx-row ${strong ? 'wx-strong' : ''}`}>
      <span class="wx-label">{label}</span>
      <span class="wx-value">
        {value}
        {action}
      </span>
    </div>
  );
}

function InfoPanel({ model }: { model: MapUiModel }) {
  const d = model.info.value;
  if (!d || !d.vesselName) {
    return (
      <div class="wx-map-info wx-panel">
        <div class="wx-title">Orbit</div>
        <div class="wx-dim">No active vessel. The Board has been informed.</div>
      </div>
    );
  }
  const landed = d.situation === 'landed';
  return (
    <div class="wx-map-info wx-panel">
      <div class="wx-title">Orbit · {d.bodyName}</div>
      <Row label="Altitude" value={formatDistance(d.altitude)} strong />
      <Row label="Orbital speed" value={d.speed === null ? '—' : formatSpeed(d.speed)} />
      {landed ? (
        <div class="wx-note">Landed. Orbital figures resume after launch.</div>
      ) : (
        <>
          <div class="wx-sep" />
          <Row label="Apoapsis" value={d.hyperbolic ? 'escape' : formatDistance(d.apAltitude)} strong />
          <Row
            label="  time to Ap"
            value={formatDuration(d.timeToAp)}
            action={<WarpToButton kind="apoapsis" offer={model.warpTo.value} onWarpTo={model.onWarpTo} />}
          />
          <Row label="Periapsis" value={formatDistance(d.peAltitude)} strong />
          <Row
            label="  time to Pe"
            value={formatDuration(d.timeToPe)}
            action={<WarpToButton kind="periapsis" offer={model.warpTo.value} onWarpTo={model.onWarpTo} />}
          />
          <div class="wx-sep" />
          <Row label="Period" value={d.hyperbolic ? 'open' : formatDuration(d.period)} />
          <Row label="Eccentricity" value={formatEccentricity(d.eccentricity)} />
          <div class="wx-sep" />
          <Row
            label={d.nextSoi ? (d.nextSoi.kind === 'enter' ? `${d.nextSoi.bodyName} encounter` : `Into ${d.nextSoi.bodyName} SOI`) : 'Next SOI change'}
            value={d.nextSoi ? `in ${formatDuration(d.nextSoi.timeTo)}` : 'none'}
          />
          {d.trajectoryEnd && (
            <Row
              label={d.trajectoryEnd.kind === 'impact' ? 'Impact' : 'Atmosphere entry'}
              value={`in ${formatDuration(d.trajectoryEnd.timeTo)}`}
            />
          )}
        </>
      )}
      <Legend model={model} />
    </div>
  );
}

function Legend({ model }: { model: MapUiModel }) {
  const items = model.legend.value;
  if (items.length < 2) return null;
  return (
    <>
      <div class="wx-sep" />
      <div class="wx-legend">
        {items.map((it) => (
          <span key={it.label}>
            <i style={{ background: it.colour }} />
            {it.label}
          </span>
        ))}
      </div>
    </>
  );
}

function FocusPanel({ model }: { model: MapUiModel }) {
  const items = model.focusItems.value;
  const on = model.focusKey.value;
  return (
    <div class="wx-map-focus wx-panel">
      <div class="wx-title">Focus</div>
      {items.map((it) => (
        <button
          key={it.key}
          class={`wx-focus-item ${on === it.key ? 'wx-focus-on' : ''}`}
          style={{ paddingLeft: `${6 + it.depth * 12}px` }}
          onClick={() => model.onFocus(it)}
        >
          <span class={it.kind === 'body' ? 'wx-swatch' : 'wx-diamond'} style={{ background: it.colour }} />
          <span>{it.label}</span>
          {it.sub && <span class="wx-focus-sub">{it.sub}</span>}
        </button>
      ))}
    </div>
  );
}

/** A -/+ pair: plain click is `step`, shift-click ten times that. */
function Nudge({ onStep, step, title }: { onStep: (amount: number) => void; step: number; title: string }) {
  return (
    <span class="wx-nudge">
      <button title={`${title} -${step} (shift: -${step * 10})`} onClick={(e) => onStep(-step * (e.shiftKey ? 10 : 1))}>
        −
      </button>
      <button title={`${title} +${step} (shift: +${step * 10})`} onClick={(e) => onStep(step * (e.shiftKey ? 10 : 1))}>
        +
      </button>
    </span>
  );
}

function nextLabel(kind: 'enter' | 'exit' | 'impact' | 'atmosphere', name: string): string {
  if (kind === 'enter') return `${name} encounter`;
  if (kind === 'exit') return `Into ${name} orbit`;
  if (kind === 'impact') return `Impact on ${name}`;
  return 'Atmosphere entry';
}

function NodePanel({ model }: { model: MapUiModel }) {
  const n = model.node.value;
  const act = model.nodeActions;
  if (!n) {
    if (!model.canPlan.value) return null;
    return (
      <div class="wx-map-node wx-panel wx-map-node-empty">
        <div class="wx-title">Manoeuvre planning</div>
        <div class="wx-dim wx-small">Click your trajectory to schedule a burn. The Board loves a plan.</div>
      </div>
    );
  }
  const r = n.result;
  return (
    <div class="wx-map-node wx-panel">
      <div class="wx-node-head">
        <div class="wx-title">
          Manoeuvre node {n.number} of {n.count}
        </div>
        {n.count > 1 && (
          <span class="wx-nudge">
            <button title="Previous node" onClick={() => act.cycle(-1)}>
              &lsaquo;
            </button>
            <button title="Next node" onClick={() => act.cycle(1)}>
              &rsaquo;
            </button>
          </span>
        )}
      </div>
      <Row label="Δv" value={formatSpeed(n.deltaV)} strong />
      <div class="wx-row">
        <span class="wx-label">Prograde</span>
        <Nudge title="Prograde" step={1} onStep={(x) => act.adjust({ prograde: x })} />
        <span class="wx-value">{formatSpeed(n.prograde)}</span>
      </div>
      <div class="wx-row">
        <span class="wx-label">Radial</span>
        <Nudge title="Radial" step={1} onStep={(x) => act.adjust({ radial: x })} />
        <span class="wx-value">{formatSpeed(n.radial)}</span>
      </div>
      <div class="wx-row">
        <span class="wx-label">{n.timeToNode >= 0 ? 'Node in' : 'Node passed'}</span>
        <Nudge title="Node time (s)" step={10} onStep={(x) => act.adjust({ ut: x })} />
        <span class="wx-value">{formatDuration(Math.abs(n.timeToNode))}</span>
      </div>
      <div class="wx-sep" />
      <Row label="Burn time" value={n.burnTime === null ? 'no engine lit' : formatDuration(n.burnTime)} />
      <Row
        label="Start burn in"
        value={n.startBurnIn > 0 ? formatDuration(n.startBurnIn) : 'now'}
        strong={n.startBurnIn <= 0}
        action={n.number === 1 && n.startBurnIn > 0 ? <WarpToButton kind="node" offer={model.warpTo.value} onWarpTo={model.onWarpTo} /> : undefined}
      />
      <div class="wx-sep" />
      {n.unreachable || !r ? (
        <div class="wx-note">This node cannot be reached on the current plan.</div>
      ) : (
        <>
          <div class="wx-small wx-dim">After the burn · {r.bodyName}</div>
          <Row label="Apoapsis" value={r.apAltitude === null ? 'escape' : formatDistance(r.apAltitude)} strong />
          <Row label="Periapsis" value={formatDistance(r.peAltitude)} strong />
          {r.next && <Row label={nextLabel(r.next.kind, r.next.bodyName)} value={`in ${formatDuration(r.next.timeTo)}`} />}
          {n.closest && <Row label={`Closest to ${n.closest.bodyName}`} value={formatDistance(n.closest.distance)} />}
        </>
      )}
      <button class="wx-node-delete" onClick={() => act.remove()}>
        Delete node
      </button>
    </div>
  );
}

function Tooltip({ model }: { model: MapUiModel }) {
  const t = model.tooltip.value;
  if (!t) return null;
  return (
    <div class="wx-tip wx-panel" style={{ left: `${t.x}px`, top: `${t.y}px`, borderTopColor: t.colour }}>
      <div class="wx-title" style={{ color: t.colour }}>
        {t.title}
      </div>
      {t.rows.map(([k, v]) => (
        <Row key={k} label={k} value={v} />
      ))}
    </div>
  );
}
