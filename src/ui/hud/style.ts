/**
 * Flight HUD styling: Wexley house style. Off-white text, orange accent, charcoal panels.
 * Everything is scoped under .wx-hud. Panels take pointer events (the scene mount does not).
 */
export const HUD_CSS = `
.wx-hud {
  --wx-ink: #e9e4d8;
  --wx-dim: #9aa0aa;
  --wx-orange: #f28c28;
  --wx-panel: rgba(36, 40, 49, 0.86);
  --wx-edge: rgba(233, 228, 216, 0.14);
  --wx-scale: 1;
  position: absolute; inset: 0; pointer-events: none;
  color: var(--wx-ink);
  font: 13px/1.35 system-ui, 'Segoe UI', sans-serif;
  user-select: none;
}
.wx-panel {
  pointer-events: auto;
  background: var(--wx-panel);
  border: 1px solid var(--wx-edge);
  border-top: 2px solid var(--wx-orange);
  border-radius: 4px;
  box-shadow: 0 6px 18px rgba(0,0,0,0.35);
  backdrop-filter: blur(3px);
}
.wx-title {
  font-size: 10.5px; font-weight: 700; letter-spacing: 0.14em; text-transform: uppercase;
  color: var(--wx-orange); margin-bottom: 6px;
}
.wx-title-gap { margin-top: 12px; }
.wx-dim { color: var(--wx-dim); }
.wx-small { font-size: 11px; }
.wx-value { font-variant-numeric: tabular-nums; font-family: ui-monospace, 'Cascadia Mono', Consolas, monospace; }

/* Top bar */
.wx-top {
  position: absolute; top: 12px; left: 50%;
  transform: translateX(-50%) scale(var(--wx-scale)); transform-origin: top center;
  display: flex; flex-direction: column; align-items: center; gap: 8px;
}
.wx-top-card { padding: 6px 18px 8px; text-align: center; min-width: 280px; }
.wx-brand { font-size: 9.5px; letter-spacing: 0.2em; text-transform: uppercase; color: var(--wx-dim); }
.wx-clock {
  font: 600 24px/1.15 ui-monospace, 'Cascadia Mono', Consolas, monospace;
  font-variant-numeric: tabular-nums; letter-spacing: 0.04em;
}
.wx-sub { display: flex; gap: 10px; justify-content: center; align-items: center; font-size: 12px; }
.wx-warp {
  font: 600 11px/1 ui-monospace, Consolas, monospace; padding: 3px 6px; border-radius: 3px;
  border: 1px solid var(--wx-edge); color: var(--wx-dim);
}
.wx-warp-on { background: var(--wx-orange); color: #1d2028; border-color: var(--wx-orange); }
.wx-event {
  pointer-events: none; padding: 5px 14px; border-radius: 3px;
  background: rgba(242, 140, 40, 0.92); color: #1d2028; font-weight: 600; font-size: 13px;
  animation: wx-event-fade 7s ease-out forwards;
}
@keyframes wx-event-fade {
  0% { opacity: 0; transform: translateY(-4px); }
  5% { opacity: 1; transform: none; }
  75% { opacity: 1; }
  100% { opacity: 0; }
}

/* Telemetry */
.wx-telemetry {
  position: absolute; top: 12px; left: 12px; width: 236px; padding: 10px 12px;
  transform: scale(var(--wx-scale)); transform-origin: top left;
}
.wx-row { display: flex; justify-content: space-between; gap: 8px; padding: 1.5px 0; }
.wx-label { color: var(--wx-dim); }
.wx-strong .wx-label { color: var(--wx-ink); }
.wx-strong .wx-value { color: #fff; font-weight: 700; }
.wx-sep { height: 1px; background: var(--wx-edge); margin: 6px 0; }

/* Staging */
.wx-staging {
  position: absolute; top: 12px; right: 12px; width: 220px; padding: 10px 12px;
  max-height: calc((100% - 40px) / var(--wx-scale)); overflow-y: auto;
  transform: scale(var(--wx-scale)); transform-origin: top right;
}
.wx-stage {
  display: flex; gap: 8px; align-items: stretch; margin-bottom: 4px;
  border: 1px solid var(--wx-edge); border-radius: 3px; background: rgba(0,0,0,0.18);
}
.wx-stage-num {
  width: 22px; display: flex; align-items: center; justify-content: center;
  font: 700 13px ui-monospace, Consolas, monospace; color: var(--wx-dim);
  background: rgba(255,255,255,0.05);
}
.wx-stage-items { padding: 4px 6px 4px 0; font-size: 12px; }
.wx-stage-item { white-space: nowrap; }
.wx-glyph { display: inline-block; width: 16px; color: var(--wx-dim); }
.wx-stage-next { border-color: var(--wx-orange); background: rgba(242, 140, 40, 0.16); }
.wx-stage-next .wx-stage-num { background: var(--wx-orange); color: #1d2028; }
.wx-stage-next .wx-glyph { color: var(--wx-orange); }
.wx-hint { margin-top: 2px; }
.wx-fuel { margin-bottom: 7px; }
.wx-fuel-head { display: flex; justify-content: space-between; font-size: 12px; margin-bottom: 3px; }
.wx-lit { color: var(--wx-orange); font-size: 11px; }
.wx-bar { height: 6px; background: rgba(0,0,0,0.4); border-radius: 3px; overflow: hidden; }
.wx-bar-fill { height: 100%; background: var(--wx-ink); }
.wx-bar-low { background: #e5533d; }

/* Instruments: throttle and attitude dial */
.wx-instruments {
  position: absolute; bottom: 12px; left: 50%;
  transform: translateX(-50%) scale(var(--wx-scale)); transform-origin: bottom center;
  display: flex; gap: 14px; padding: 10px 14px 8px; align-items: stretch;
}
.wx-throttle { display: flex; flex-direction: column; align-items: center; gap: 4px; width: 38px; }
.wx-throttle-track {
  flex: 1; width: 16px; min-height: 120px; border-radius: 3px; background: rgba(0,0,0,0.45);
  border: 1px solid var(--wx-edge); display: flex; align-items: flex-end; overflow: hidden;
}
.wx-throttle-fill { width: 100%; background: linear-gradient(to top, #f28c28, #ffc15a); }
.wx-throttle-label { font: 600 12px ui-monospace, Consolas, monospace; font-variant-numeric: tabular-nums; }
.wx-dial-col { display: flex; flex-direction: column; align-items: center; gap: 4px; }
.wx-dial-face { fill: #1b1e25; stroke: rgba(233,228,216,0.25); stroke-width: 1.5; }
.wx-tick { stroke: rgba(233,228,216,0.3); stroke-width: 1; }
.wx-tick-long { stroke: rgba(233,228,216,0.6); stroke-width: 1.6; }
.wx-nose line { stroke: var(--wx-ink); stroke-width: 3; stroke-linecap: round; }
.wx-nose polygon { fill: var(--wx-ink); }
.wx-nose circle { fill: var(--wx-orange); }
.wx-pro circle { fill: none; stroke: #8fe388; stroke-width: 2; }
.wx-pro .wx-dot { fill: #8fe388; stroke: none; }
.wx-retro circle { fill: none; stroke: #e5833d; stroke-width: 2; }
.wx-retro line { stroke: #e5833d; stroke-width: 2; }
.wx-radial { fill: #6fb4e8; }
.wx-node-mark circle { fill: none; stroke: #7f9cff; stroke-width: 2.2; }
.wx-node-mark line { stroke: #7f9cff; stroke-width: 2; stroke-linecap: round; }
.wx-node { width: 190px; padding-left: 12px; border-left: 1px solid var(--wx-edge); align-self: center; font-size: 12px; }
.wx-node .wx-title { color: #7f9cff; }
.wx-sas { display: flex; gap: 8px; align-items: center; font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; }
.wx-sas-mode { padding: 2px 8px; border-radius: 3px; border: 1px solid var(--wx-edge); color: var(--wx-dim); font-weight: 700; }
.wx-sas-on { background: var(--wx-orange); border-color: var(--wx-orange); color: #1d2028; }

.wx-keys {
  position: absolute; bottom: 12px; left: 12px; max-width: 250px; padding: 6px 10px;
  font-size: 11px; color: var(--wx-dim); border-top-width: 1px;
  transform: scale(var(--wx-scale)); transform-origin: bottom left;
}
.wx-keys b { color: var(--wx-ink); font-weight: 600; }
@media (max-width: 900px) { .wx-keys { display: none; } }

/* Small windows (down to about 800 x 450): every panel shrinks about its own anchored corner so
   none overlaps another; at the smallest size the clock card drops its brand line and narrows. */
@media (max-width: 1150px), (max-height: 700px) { .wx-hud { --wx-scale: 0.88; } }
@media (max-width: 920px), (max-height: 560px) {
  .wx-hud { --wx-scale: 0.74; }
  .wx-brand { display: none; }
  .wx-top-card { min-width: 0; }
}
@media (max-height: 560px) { .wx-keys { display: none; } }
`;
