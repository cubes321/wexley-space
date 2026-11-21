import type { Signal } from '@preact/signals';
import { formatDistance, formatSpeed, formatWarp } from '../hud/format';
import { HUD_CSS } from '../hud/style';
import { formatDuration, formatEccentricity, formatUt } from './format';
import type { MapInfo } from './mapData';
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
}

export function MapUI({ model }: { model: MapUiModel }) {
  return (
    <div class="wx-hud wx-map">
      <style>{HUD_CSS + MAP_CSS}</style>
      <TopBar model={model} />
      <InfoPanel model={model} />
      <FocusPanel model={model} />
      <Tooltip model={model} />
      <div class="wx-map-keys wx-panel">
        <b>wheel</b> zoom · <b>Tab</b> / double-click focus · <b>, .</b> warp · <b>M</b> / <b>Esc</b> flight
      </div>
    </div>
  );
}

function TopBar({ model }: { model: MapUiModel }) {
  const d = model.info.value;
  return (
    <div class="wx-top">
      <div class="wx-top-card wx-panel">
        <div class="wx-brand">Wexley Space Corporation · Orbital Planning</div>
        <div class="wx-clock">{d ? formatUt(d.ut) : 'Day - · --:--:--'}</div>
        <div class="wx-sub">
          <span class={`wx-warp ${d && d.warpRate > 1 ? 'wx-warp-on' : ''}`}>{formatWarp(d?.warpRate ?? 1)}</span>
          <span>{d?.vesselName ?? 'No active vessel'}</span>
          {d?.bodyName && <span class="wx-dim">{d.bodyName}</span>}
        </div>
      </div>
    </div>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div class={`wx-row ${strong ? 'wx-strong' : ''}`}>
      <span class="wx-label">{label}</span>
      <span class="wx-value">{value}</span>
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
          <Row label="  time to Ap" value={formatDuration(d.timeToAp)} />
          <Row label="Periapsis" value={formatDistance(d.peAltitude)} strong />
          <Row label="  time to Pe" value={formatDuration(d.timeToPe)} />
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
