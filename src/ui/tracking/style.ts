/** Tracking station and hub styles (S11), on top of the app's `.wxa` house style. */
export const TRACKING_CSS = `
.wxt { position: absolute; inset: 0; pointer-events: none; color: var(--wx-ink); font: 14px/1.45 system-ui, 'Segoe UI', sans-serif; }
.wxt-top {
  position: absolute; left: 12px; right: 12px; top: 12px; display: flex; gap: 12px; align-items: stretch;
  pointer-events: none; flex-wrap: wrap;
}
.wxt-top > * { pointer-events: auto; }
.wxt-title {
  background: var(--wx-panel); border: 1px solid var(--wx-edge); border-top: 3px solid var(--wx-orange);
  border-radius: 5px; padding: 8px 14px; display: flex; flex-direction: column; justify-content: center; min-width: 0;
}
.wxt-title h1 { font-size: 18px; margin: 0; font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.wxt-kicker { font-size: 10.5px; font-weight: 700; letter-spacing: 0.16em; text-transform: uppercase; color: var(--wx-orange); }
.wxt-time {
  margin-left: auto; background: var(--wx-panel); border: 1px solid var(--wx-edge); border-radius: 5px;
  padding: 8px 12px; display: flex; gap: 12px; align-items: center; flex-wrap: wrap; position: relative;
}
.wxt-clock { font: 600 15px/1 ui-monospace, Consolas, monospace; white-space: nowrap; }
.wxt-warp { display: flex; align-items: center; gap: 4px; }
.wxt-rate { font: 700 14px/1 ui-monospace, Consolas, monospace; min-width: 64px; text-align: center; color: var(--wx-orange); }
.wxt-wbtn {
  font: 700 15px/1 system-ui, sans-serif; color: var(--wx-ink); background: rgba(255,255,255,0.06);
  border: 1px solid var(--wx-edge); border-radius: 4px; width: 30px; height: 28px; cursor: pointer;
}
.wxt-wbtn:hover:not(:disabled) { border-color: var(--wx-orange); }
.wxt-wbtn:disabled { opacity: 0.35; cursor: default; }
.wxt-notice { position: absolute; right: 0; top: calc(100% + 6px); font-size: 12px; color: #ffb27a; white-space: nowrap;
  background: var(--wx-panel); border: 1px solid var(--wx-edge); border-radius: 4px; padding: 4px 8px; }
.wxt-back { align-self: stretch; }
.wxt-back .wxa-btn { height: 100%; background: var(--wx-panel); }

.wxt-main {
  position: absolute; left: 12px; right: 12px; top: 84px; bottom: 12px; display: grid;
  grid-template-columns: minmax(0, 1.5fr) minmax(280px, 1fr); gap: 12px; pointer-events: none;
}
@media (max-width: 760px) { .wxt-main { grid-template-columns: 1fr; grid-template-rows: 1fr auto; top: 130px; } }
.wxt-card {
  pointer-events: auto; background: var(--wx-panel); border: 1px solid var(--wx-edge); border-radius: 5px;
  display: flex; flex-direction: column; min-height: 0; overflow: hidden;
}
.wxt-card-head { display: flex; align-items: center; gap: 10px; padding: 10px 12px; border-bottom: 1px solid var(--wx-edge); flex-wrap: wrap; }
.wxt-card-head h2 { font-size: 14px; margin: 0; font-weight: 650; margin-right: auto; }
.wxt-check { display: flex; gap: 6px; align-items: center; font-size: 12.5px; color: var(--wx-dim); cursor: pointer; user-select: none; }
.wxt-scroll { overflow-y: auto; min-height: 0; flex: 1; }
.wxt-table { width: 100%; border-collapse: collapse; font-size: 13px; }
.wxt-table th {
  position: sticky; top: 0; background: #22252e; text-align: left; font-size: 11px; letter-spacing: 0.08em;
  text-transform: uppercase; color: var(--wx-dim); padding: 7px 10px; cursor: pointer; user-select: none; white-space: nowrap;
}
.wxt-table th[aria-sort] { color: var(--wx-ink); }
.wxt-table td { padding: 8px 10px; border-top: 1px solid rgba(233,228,216,0.06); white-space: nowrap; }
.wxt-table tbody tr { cursor: pointer; }
.wxt-table tbody tr:hover { background: rgba(255,255,255,0.04); }
.wxt-table tbody tr[aria-selected='true'] { background: rgba(242,140,40,0.16); }
.wxt-name { font-weight: 600; max-width: 220px; overflow: hidden; text-overflow: ellipsis; }
.wxt-debris { color: var(--wx-dim); font-weight: 400; }
.wxt-tag { font-size: 10.5px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: var(--wx-orange); margin-left: 6px; }
.wxt-status-Orbiting { color: #8fd18f; }
.wxt-status-Sub-orbital, .wxt-status-In.flight { color: #ffb27a; }
.wxt-empty { padding: 24px 14px; color: var(--wx-dim); }
.wxt-detail { padding: 12px; display: flex; flex-direction: column; gap: 10px; overflow-y: auto; }
.wxt-pic { align-self: center; width: min(100%, 260px); height: auto; aspect-ratio: 1; }
.wxt-facts { display: grid; grid-template-columns: auto 1fr; gap: 3px 14px; font-size: 13px; }
.wxt-facts dt { color: var(--wx-dim); }
.wxt-facts dd { margin: 0; font-variant-numeric: tabular-nums; }
.wxt-actions { display: grid; grid-template-columns: 1fr 1fr; gap: 7px; }
.wxt-actions .wxa-btn { justify-content: center; }
.wxt-message { font-size: 12.5px; color: var(--wx-dim); }

.wxh-doors { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
@media (max-width: 760px) { .wxh-doors { grid-template-columns: 1fr; } }
.wxh-door {
  pointer-events: auto; text-align: left; cursor: pointer; color: var(--wx-ink); font: inherit;
  background: var(--wx-panel); border: 1px solid var(--wx-edge); border-top: 3px solid var(--wx-orange);
  border-radius: 5px; padding: 14px 16px; display: flex; flex-direction: column; gap: 4px; min-height: 120px;
}
.wxh-door:hover { border-color: var(--wx-orange); background: rgba(46, 42, 38, 0.96); }
.wxh-door h2 { margin: 2px 0 2px; font-size: 18px; }
.wxh-door p { margin: 0; color: var(--wx-dim); font-size: 13px; }
.wxh-door .wxh-status { margin-top: auto; color: var(--wx-ink); font-size: 13px; }
.wxh-pad-actions { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 6px; }
.wxh-cols { display: grid; grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr); gap: 12px; margin-top: 12px; align-items: start; }
@media (max-width: 760px) { .wxh-cols { grid-template-columns: 1fr; } }
.wxh-cols .wxa-panel { width: auto; max-height: none; }
.wxh-wrap { position: absolute; left: 12px; right: 12px; top: 84px; bottom: 12px; overflow-y: auto; pointer-events: none; }
.wxh-wrap > * { pointer-events: auto; }
`;
