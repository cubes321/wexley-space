import type { Signal } from '@preact/signals';
import type { PartCategory, WarpToKind } from '../../core/types';
import { WARP_TO_LEAD } from '../../core/world';
import {
  formatDistance,
  formatMass,
  formatMissionClock,
  formatSpeed,
  formatVerticalSpeed,
  formatWarp,
} from './format';
import type { DialData, HudData, HudNode, WarpToOffer } from './hudData';
import { formatDuration } from '../map/format';
import { HUD_CSS } from './style';

/**
 * The flight HUD. Rendered once by the flight scene; it re-renders only when its signals change:
 * `data` about ten times a second (text), `dial` every frame (a few SVG nodes), `event` on
 * simulation events.
 */

export interface HudEvent {
  text: string;
  /** Increments per message so the same text twice still restarts the fade. */
  seq: number;
}

export interface HudModel {
  data: Signal<HudData | null>;
  dial: Signal<DialData | null>;
  event: Signal<HudEvent | null>;
  /** Warp to just before the next apoapsis, periapsis or node burn; null stops. */
  onWarpTo?: (kind: WarpToKind | null) => void;
}

export function Hud({ model }: { model: HudModel }) {
  return (
    <div class="wx-hud">
      <style>{HUD_CSS}</style>
      <TopBar model={model} />
      <Telemetry model={model} />
      <Staging model={model} />
      <Instruments model={model} />
      <div class="wx-keys wx-panel">
        <b>W/S</b> throttle · <b>Z/X</b> full/cut · <b>A/D</b> rotate · <b>Space</b> stage · <b>T</b> SAS ·{' '}
        <b>, .</b> warp · <b>M</b> map · wheel zoom · <b>[ ]</b> switch vessel · <b>Esc</b> menu · <b>F5</b>/<b>F9</b> quicksave/load
      </div>
    </div>
  );
}

function TopBar({ model }: { model: HudModel }) {
  const d = model.data.value;
  const ev = model.event.value;
  return (
    <div class="wx-top">
      <div class="wx-top-card wx-panel">
        <div class="wx-brand">Wexley Space Corporation · Flight Operations</div>
        <div class="wx-clock">{d ? formatMissionClock(d.missionTime) : 'T+ --:--:--'}</div>
        <div class="wx-sub">
          <WarpButton code="Comma" label="◀" title="Slower time warp ( , )" disabled={!d || d.warpIndex === 0} />
          <span class={`wx-warp ${d && d.warpRate > 1 ? 'wx-warp-on' : ''}`}>{formatWarp(d?.warpRate ?? 1)}</span>
          <WarpButton code="Period" label="▶" title="Faster time warp ( . )" disabled={!d || d.warpIndex >= d.maxWarpIndex} />
          <span>{d ? d.vesselName : 'No active vessel'}</span>
          {d && <span class="wx-dim">{situationLabel(d.situation)} · {d.bodyName}</span>}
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

function situationLabel(s: HudData['situation']): string {
  return s === 'landed' ? 'Landed' : s === 'flight' ? 'In flight' : 'Coasting';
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

function Telemetry({ model }: { model: HudModel }) {
  const d = model.data.value;
  if (!d) return null;
  return (
    <div class="wx-telemetry wx-panel">
      <div class="wx-title">Telemetry</div>
      <Row label="Altitude" value={formatDistance(d.altitude)} strong />
      <Row label="Above terrain" value={formatDistance(d.radarAltitude)} />
      <Row label="Vertical speed" value={formatVerticalSpeed(d.verticalSpeed)} />
      <Row label="Surface speed" value={formatSpeed(d.surfaceSpeed)} strong={d.velocityFrame === 'surface'} />
      <Row label="Orbital speed" value={formatSpeed(d.orbitalSpeed)} strong={d.velocityFrame === 'orbit'} />
      <div class="wx-sep" />
      <Row label="Apoapsis" value={formatDistance(d.apoapsis)} action={<WarpToButton kind="apoapsis" offer={d.warpTo} onWarpTo={model.onWarpTo} />} />
      <Row label="Periapsis" value={formatDistance(d.periapsis)} action={<WarpToButton kind="periapsis" offer={d.warpTo} onWarpTo={model.onWarpTo} />} />
      <Row label={d.next ? `${d.next.label} in` : 'Next event'} value={d.next ? formatDuration(d.next.timeTo) : '—'} strong={!!d.next && d.next.timeTo < 30} />
      <Row label="Mass" value={formatMass(d.mass)} />
      <div class="wx-sep" />
      <Row label="Dynamic pressure" value={d.inAir ? `${(d.dynamicPressure / 1000).toFixed(1)} kPa` : '—'} strong={d.dynamicPressure > 20_000} />
      <Row label="Skin temperature" value={d.inAir ? `${Math.round(d.skinTemp - 273.15)} °C` : '—'} strong={d.skinTemp > 900} />
    </div>
  );
}

/**
 * An on-screen time-warp button. It presses the same key the keyboard would, so the request
 * reaches the world through the normal input path (ControlInput.warpStep).
 */
export function WarpButton(props: { code: 'Comma' | 'Period'; label: string; title: string; disabled: boolean }) {
  const press = () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { code: props.code }));
    window.dispatchEvent(new KeyboardEvent('keyup', { code: props.code }));
  };
  return (
    <button
      type="button"
      title={props.title}
      disabled={props.disabled}
      onClick={(e) => {
        press();
        (e.currentTarget as HTMLButtonElement).blur();
      }}
      style={{
        pointerEvents: 'auto',
        cursor: props.disabled ? 'default' : 'pointer',
        opacity: props.disabled ? 0.35 : 1,
        background: 'transparent',
        color: 'inherit',
        border: '1px solid currentColor',
        borderRadius: '3px',
        font: 'inherit',
        lineHeight: 1,
        padding: '2px 6px',
      }}
    >
      {props.label}
    </button>
  );
}

const WARP_TO_TARGET: Record<WarpToKind, string> = {
  apoapsis: 'apoapsis',
  periapsis: 'periapsis',
  node: 'the burn start',
};

/**
 * A small "»" after a readout: warp until WARP_TO_LEAD seconds before that apsis or burn start.
 * While that warp runs it shows "■" and stops it. Shared with the map. Hidden without a handler.
 */
export function WarpToButton(props: { kind: WarpToKind; offer: WarpToOffer | null; onWarpTo?: (kind: WarpToKind | null) => void }) {
  const { kind, offer, onWarpTo } = props;
  if (!onWarpTo) return null;
  const on = offer?.active === kind;
  const enabled = on || !!offer?.[kind];
  const title = on
    ? 'Stop warping (back to 1×)'
    : enabled
      ? `Warp to ${WARP_TO_LEAD} s before ${WARP_TO_TARGET[kind]}`
      : `Warp to ${WARP_TO_TARGET[kind]}: not available`;
  return (
    <button
      type="button"
      class={`wx-warpto ${on ? 'wx-warpto-on' : ''}`}
      title={title}
      aria-label={title}
      disabled={!enabled}
      onClick={(e) => {
        onWarpTo(on ? null : kind);
        // Keep keyboard focus off the button, or Space (stage) would press it again.
        (e.currentTarget as HTMLButtonElement).blur();
      }}
      style={{
        pointerEvents: 'auto',
        cursor: enabled ? 'pointer' : 'default',
        opacity: enabled ? 1 : 0.3,
        background: 'transparent',
        color: 'inherit',
        border: '1px solid currentColor',
        borderRadius: '3px',
        font: 'inherit',
        fontSize: '0.85em',
        lineHeight: 1,
        padding: '1px 4px',
        marginLeft: '6px',
        verticalAlign: 'middle',
      }}
    >
      {on ? '■' : '»'}
    </button>
  );
}

const CATEGORY_GLYPH: Record<PartCategory, string> = {
  command: '◆',
  tank: '▮',
  engine: '▼',
  decoupler: '═',
  structural: '▭',
  aero: '◢',
  landing: '⊥',
  utility: '☂',
};

function Staging({ model }: { model: HudModel }) {
  const d = model.data.value;
  if (!d) return null;
  return (
    <div class="wx-staging wx-panel">
      <div class="wx-title">Staging</div>
      {d.stages.length === 0 && <div class="wx-dim wx-small">All stages fired. No further initiatives.</div>}
      {d.stages.map((s) => (
        <div key={s.stage} class={`wx-stage ${s.next ? 'wx-stage-next' : ''}`}>
          <div class="wx-stage-num">{s.stage}</div>
          <div class="wx-stage-items">
            {s.items.map((it) => (
              <div key={it.defId} class="wx-stage-item" title={it.name}>
                <span class="wx-glyph">{CATEGORY_GLYPH[it.category]}</span>
                {shortName(it.name)}
                {it.count > 1 ? ` ×${it.count}` : ''}
              </div>
            ))}
          </div>
        </div>
      ))}
      {d.stages.length > 0 && <div class="wx-dim wx-small wx-hint">Space fires the highlighted stage</div>}
      {d.propellant.length > 0 && (
        <>
          <div class="wx-title wx-title-gap">Propellant</div>
          {d.propellant.map((p) => {
            const frac = p.capacity > 0 ? p.amount / p.capacity : 0;
            return (
              <div key={`${p.stage}:${p.propellant}`} class="wx-fuel">
                <div class="wx-fuel-head">
                  <span>
                    Stage {p.stage} {p.propellant}
                    {p.lit ? <span class="wx-lit"> ● lit</span> : null}
                  </span>
                  <span class="wx-value">{formatMass(p.amount)}</span>
                </div>
                <div class="wx-bar">
                  <div
                    class={`wx-bar-fill ${frac < 0.15 ? 'wx-bar-low' : ''}`}
                    style={{ width: `${(frac * 100).toFixed(1)}%` }}
                  />
                </div>
              </div>
            );
          })}
        </>
      )}
    </div>
  );
}

/** "Synergy 200 Liquid Engine" -> "Synergy 200"; names in quotes win: WX-1 "Corner Office". */
function shortName(name: string): string {
  const quoted = /"([^"]+)"/.exec(name);
  if (quoted) return quoted[1];
  const words = name.split(' ');
  return words.length > 3 ? words.slice(0, 3).join(' ') : name;
}

const SAS_LABEL: Record<HudData['sasMode'], string> = {
  off: 'Off',
  hold: 'Hold',
  prograde: 'Prograde',
  retrograde: 'Retrograde',
  node: 'Node',
};

function Instruments({ model }: { model: HudModel }) {
  const d = model.data.value;
  if (!d) return null;
  const pct = Math.round(d.throttle * 100);
  return (
    <div class="wx-instruments wx-panel">
      <div class="wx-throttle" title="Throttle">
        <div class="wx-throttle-track">
          <div class="wx-throttle-fill" style={{ height: `${d.throttle * 100}%` }} />
        </div>
        <div class="wx-throttle-label">{pct}%</div>
        <div class="wx-dim wx-small">THR</div>
      </div>
      <div class="wx-dial-col">
        <AttitudeDial model={model} />
        <div class="wx-sas">
          <span class="wx-dim">SAS</span>
          <span class={`wx-sas-mode ${d.sasMode === 'off' ? '' : 'wx-sas-on'}`}>{SAS_LABEL[d.sasMode]}</span>
          <span class="wx-dim" title="Velocity used by the prograde markers">
            {d.velocityFrame === 'surface' ? 'Surface' : 'Orbit'}
          </span>
        </div>
      </div>
      {d.node && <NodeReadout node={d.node} warp={<WarpToButton kind="node" offer={d.warpTo} onWarpTo={model.onWarpTo} />} />}
    </div>
  );
}

/** The next manoeuvre node: what is left to burn and when to start. */
function NodeReadout({ node, warp }: { node: HudNode; warp?: preact.ComponentChildren }) {
  const startIn = node.timeToBurnStart;
  const burning = startIn <= 0;
  return (
    <div class="wx-node">
      <div class="wx-title">Manoeuvre node</div>
      <Row label="Δv left" value={formatSpeed(node.deltaV)} strong />
      <Row
        label={burning ? 'Burn' : 'Burn starts in'}
        value={burning ? (node.timeToNode < -(node.burnTime ?? 0) ? 'overdue' : 'now') : formatDuration(startIn)}
        strong={burning}
        action={burning ? undefined : warp}
      />
      <Row label="Burn time" value={node.burnTime === null ? 'no engine' : formatDuration(node.burnTime)} />
      <Row label={node.timeToNode >= 0 ? 'Node in' : 'Node passed'} value={formatDuration(Math.abs(node.timeToNode))} />
    </div>
  );
}

const DIAL = 150;
const C = DIAL / 2;

/** Point on the dial at `r` px from the centre, `t` rad counter-clockwise from the top. */
const at = (t: number, r: number): [number, number] => [C - r * Math.sin(t), C - r * Math.cos(t)];

function AttitudeDial({ model }: { model: HudModel }) {
  const dial = model.dial.value;
  const node = model.data.value?.node ?? null;
  const ticks = [];
  for (let i = 0; i < 36; i++) {
    const t = (i * Math.PI) / 18;
    const long = i % 9 === 0;
    const [x0, y0] = at(t, C - 4);
    const [x1, y1] = at(t, C - (long ? 14 : 9));
    ticks.push(<line key={i} x1={x0} y1={y0} x2={x1} y2={y1} class={long ? 'wx-tick-long' : 'wx-tick'} />);
  }
  return (
    <svg class="wx-dial" width={DIAL} height={DIAL} viewBox={`0 0 ${DIAL} ${DIAL}`}>
      <circle cx={C} cy={C} r={C - 2} class="wx-dial-face" />
      {ticks}
      {dial && (
        <>
          <RadialMarker t={dial.radialOut} />
          {dial.retrograde !== null && <ProgradeMarker t={dial.retrograde} retro />}
          {dial.prograde !== null && <ProgradeMarker t={dial.prograde} />}
          {node && node.fromRadialOut !== null && <NodeMarker t={dial.radialOut + node.fromRadialOut} />}
          <Nose t={dial.nose} />
        </>
      )}
    </svg>
  );
}

function Nose({ t }: { t: number }) {
  const [tx, ty] = at(t, C - 18);
  const [lx, ly] = at(t + 0.16, C - 40);
  const [rx, ry] = at(t - 0.16, C - 40);
  const [bx, by] = at(t + Math.PI, 14);
  return (
    <g class="wx-nose">
      <line x1={bx} y1={by} x2={tx} y2={ty} />
      <polygon points={`${tx},${ty} ${lx},${ly} ${rx},${ry}`} />
      <circle cx={C} cy={C} r={4} />
    </g>
  );
}

function ProgradeMarker({ t, retro }: { t: number; retro?: boolean }) {
  const [x, y] = at(t, C - 22);
  return (
    <g class={retro ? 'wx-retro' : 'wx-pro'}>
      <circle cx={x} cy={y} r={7} />
      {retro ? (
        <>
          <line x1={x - 5} y1={y - 5} x2={x + 5} y2={y + 5} />
          <line x1={x - 5} y1={y + 5} x2={x + 5} y2={y - 5} />
        </>
      ) : (
        <circle cx={x} cy={y} r={1.8} class="wx-dot" />
      )}
    </g>
  );
}

/** Where the next node wants the nose: a ring with four ticks. */
function NodeMarker({ t }: { t: number }) {
  const [x, y] = at(t, C - 22);
  return (
    <g class="wx-node-mark">
      <circle cx={x} cy={y} r={6.5} />
      <line x1={x - 10} y1={y} x2={x - 6.5} y2={y} />
      <line x1={x + 6.5} y1={y} x2={x + 10} y2={y} />
      <line x1={x} y1={y - 10} x2={x} y2={y - 6.5} />
      <line x1={x} y1={y + 6.5} x2={x} y2={y + 10} />
    </g>
  );
}

function RadialMarker({ t }: { t: number }) {
  const [x, y] = at(t, C - 9);
  const [lx, ly] = at(t + 0.09, C - 21);
  const [rx, ry] = at(t - 0.09, C - 21);
  return <polygon class="wx-radial" points={`${x},${y} ${lx},${ly} ${rx},${ry}`} />;
}
