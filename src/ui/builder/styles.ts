/** Builder overlay styles. Class names are prefixed `wxb-` to keep them out of other scenes' way. */
export const BUILDER_CSS = `
.wxb-root { position: absolute; inset: 0; pointer-events: none; font: 12px/1.4 system-ui, 'Segoe UI', sans-serif; color: #e8ecf4; }
.wxb-panel { pointer-events: auto; background: rgba(14, 18, 27, 0.92); border: 1px solid #2b3446; border-radius: 6px; box-sizing: border-box; }
.wxb-title { font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: #f28c28; font-size: 11px; padding: 8px 10px 6px; }
.wxb-sub { padding: 0; }
.wxb-muted { color: #8d96a6; font-weight: 400; }
.wxb-scroll { overflow-y: auto; min-height: 0; flex: 1; }
.wxb-empty { color: #8d96a6; padding: 6px 4px; font-style: italic; }
.wxb-bad { color: #e0524f; }

.wxb-top { position: absolute; left: 8px; right: 8px; top: 8px; height: 44px; display: flex; align-items: center; gap: 6px; padding: 0 8px; }
.wxb-brand { font-weight: 800; letter-spacing: 0.1em; color: #f28c28; font-size: 11px; white-space: nowrap; margin-right: 6px; }
.wxb-name { background: #0a0d14; color: #e8ecf4; border: 1px solid #3a4459; border-radius: 4px; padding: 5px 8px; width: 190px; font: inherit; }
.wxb-name:focus { outline: 1px solid #f28c28; }
.wxb-btn { background: #232b3b; color: #e8ecf4; border: 1px solid #3a4459; border-radius: 4px; padding: 5px 10px; font: inherit; cursor: pointer; white-space: nowrap; }
.wxb-btn:hover:not(:disabled) { border-color: #f28c28; }
.wxb-btn:disabled { opacity: 0.45; cursor: not-allowed; }
.wxb-btn.wxb-on { background: #3b2a17; border-color: #f28c28; }
.wxb-small { padding: 2px 7px; font-size: 11px; }
.wxb-launch { background: #f28c28; color: #15181f; border-color: #f28c28; font-weight: 800; letter-spacing: 0.08em; padding: 6px 22px; text-transform: uppercase; }
.wxb-launch:hover:not(:disabled) { background: #ffa244; }
.wxb-sep { width: 1px; height: 24px; background: #2b3446; margin: 0 4px; }
.wxb-grow { flex: 1; }
.wxb-files { position: relative; }
.wxb-dropdown { position: absolute; top: 34px; left: 0; min-width: 240px; max-height: 320px; overflow-y: auto; padding: 4px; z-index: 5; }
.wxb-file-row { display: flex; align-items: center; }
.wxb-file { flex: 1; text-align: left; background: none; border: none; color: #e8ecf4; padding: 6px 8px; font: inherit; cursor: pointer; border-radius: 4px; }
.wxb-file:hover { background: #232b3b; }
.wxb-file-ref { display: block; width: 100%; border-bottom: 1px solid #2b3446; border-radius: 4px 4px 0 0; }

.wxb-palette { position: absolute; left: 8px; top: 60px; bottom: 34px; width: 256px; display: flex; flex-direction: column; }
.wxb-cat { color: #8d96a6; font-size: 10px; letter-spacing: 0.08em; text-transform: uppercase; padding: 8px 10px 4px; }
.wxb-cards { display: flex; flex-direction: column; gap: 3px; padding: 0 6px; }
.wxb-card { display: flex; align-items: center; gap: 8px; text-align: left; background: #182031; border: 1px solid transparent; border-radius: 4px; color: inherit; font: inherit; padding: 3px 6px; cursor: grab; user-select: none; touch-action: none; }
.wxb-card:hover { border-color: #3a4459; background: #1d2639; }
.wxb-card.wxb-active { border-color: #f28c28; }
.wxb-card-text { display: flex; flex-direction: column; min-width: 0; }
.wxb-card-name { font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.wxb-card-stat { color: #8d96a6; font-size: 11px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.wxb-info { border-top: 1px solid #2b3446; padding: 8px 10px; min-height: 92px; }
.wxb-info-name { font-weight: 700; margin-bottom: 2px; }
.wxb-info-desc { color: #c9cfdb; font-style: italic; margin-bottom: 4px; }
.wxb-info-line { color: #8d96a6; font-size: 11px; }

.wxb-staging { position: absolute; right: 8px; top: 60px; bottom: 34px; width: 336px; display: flex; flex-direction: column; }
.wxb-summary { display: grid; grid-template-columns: 1fr 1fr; gap: 2px 12px; padding: 0 10px 8px; }
.wxb-summary div { display: flex; justify-content: space-between; gap: 6px; }
.wxb-summary span { color: #8d96a6; }
.wxb-env { display: flex; align-items: center; gap: 6px; padding: 0 10px 6px; }
.wxb-env label { color: #8d96a6; }
.wxb-env select { flex: 1; background: #0a0d14; color: #e8ecf4; border: 1px solid #3a4459; border-radius: 4px; padding: 2px 4px; font: inherit; }
.wxb-legend { display: flex; align-items: center; gap: 4px; padding: 0 10px 8px; color: #8d96a6; font-size: 11px; }
.wxb-key { display: inline-block; width: 10px; height: 10px; border-radius: 50%; margin-left: 6px; }
.wxb-key:first-child { margin-left: 0; }
.wxb-key-com { background: conic-gradient(#f2f0ea 0 25%, #15181f 0 50%, #f2f0ea 0 75%, #15181f 0); border: 1px solid #f2f0ea; }
.wxb-key-cot { background: #f28c28; border: 1px solid #15181f; }
.wxb-warnings { margin: 0 8px 8px; padding: 6px 8px 6px 22px; background: #2a2116; border: 1px solid #6a4a22; border-radius: 4px; color: #f2c48a; }
.wxb-warnings li { margin: 1px 0; }
.wxb-warnings .wxb-error { color: #ff8a80; }
.wxb-staging-head { display: flex; align-items: center; justify-content: space-between; padding: 6px 10px; border-top: 1px solid #2b3446; }
.wxb-staging-tools { display: flex; gap: 4px; }
.wxb-stages { padding: 0 8px 8px; }
.wxb-stage { border: 1px solid #2b3446; border-radius: 5px; padding: 5px 6px; margin-bottom: 6px; background: #121826; }
.wxb-stage.wxb-drop { border-color: #f28c28; background: #1f1a14; }
.wxb-stage-head { display: flex; align-items: center; }
.wxb-stage-head b { color: #f28c28; }
.wxb-stage-stats { color: #8d96a6; font-size: 11px; margin: 2px 0 4px; }
.wxb-x { margin-left: auto; background: none; border: none; color: #8d96a6; font-size: 15px; line-height: 1; cursor: pointer; padding: 0 4px; }
.wxb-x:hover:not(:disabled) { color: #e0524f; }
.wxb-x:disabled { opacity: 0.3; cursor: default; }
.wxb-entry { display: flex; align-items: center; gap: 6px; padding: 2px 4px; border-radius: 4px; background: #1b2232; margin-top: 3px; cursor: grab; }
.wxb-entry:hover { background: #232d42; }
.wxb-entry-name { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.wxb-arrow { background: none; border: 1px solid #3a4459; color: #c9cfdb; border-radius: 3px; font-size: 9px; padding: 1px 4px; cursor: pointer; }
.wxb-arrow:hover { border-color: #f28c28; color: #f28c28; }

.wxb-footer { position: absolute; left: 272px; right: 352px; bottom: 6px; display: flex; flex-direction: column; align-items: center; gap: 6px; pointer-events: none; }
.wxb-hint { color: #8d96a6; font-size: 11px; text-align: center; }
.wxb-toast { background: rgba(14, 18, 27, 0.95); border: 1px solid #f28c28; border-radius: 4px; padding: 6px 12px; }
.wxb-toast-bad { border-color: #e0524f; color: #ff8a80; }

.wxb-budget { white-space: nowrap; margin-right: 8px; font-size: 12px; }
.wxb-budget b { font-family: ui-monospace, Consolas, monospace; }
.wxb-budget.wxb-bad b { color: #ff8a80; }
.wxb-price { color: #f2c48a; font-family: ui-monospace, Consolas, monospace; }
.wxb-card.wxb-locked { opacity: 0.45; cursor: not-allowed; }
.wxb-lock { margin-left: auto; color: #8d96a6; font-size: 12px; }
`;
