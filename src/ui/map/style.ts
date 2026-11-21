/**
 * Map styling. Builds on the flight HUD's house style (`HUD_CSS`: charcoal panels, orange accent,
 * the `.wx-hud` variables) and adds the map's own panel positions under `.wx-map`.
 */
export const MAP_CSS = `
.wx-map .wx-map-info { position: absolute; top: 12px; right: 12px; width: 250px; padding: 10px 12px; }
.wx-map .wx-map-focus {
  position: absolute; top: 12px; left: 12px; width: 190px; padding: 10px 12px;
  max-height: calc(100% - 90px); overflow-y: auto;
}
.wx-map .wx-focus-item {
  display: flex; align-items: center; gap: 7px; width: 100%; text-align: left;
  padding: 3px 6px; margin: 1px 0; border-radius: 3px; border: 1px solid transparent;
  background: none; color: var(--wx-ink); font: inherit; font-size: 12px; cursor: pointer;
}
.wx-map .wx-focus-item:hover { background: rgba(255,255,255,0.06); }
.wx-map .wx-focus-on { border-color: var(--wx-orange); background: rgba(242, 140, 40, 0.16); }
.wx-map .wx-swatch { width: 9px; height: 9px; border-radius: 50%; flex: none; }
.wx-map .wx-diamond { width: 8px; height: 8px; transform: rotate(45deg); flex: none; margin: 0 1px; }
.wx-map .wx-focus-sub { color: var(--wx-dim); font-size: 11px; margin-left: auto; }
.wx-map .wx-legend { display: flex; flex-wrap: wrap; gap: 4px 10px; font-size: 11px; color: var(--wx-dim); }
.wx-map .wx-legend i { display: inline-block; width: 14px; height: 3px; border-radius: 2px; vertical-align: middle; margin-right: 4px; }
.wx-map .wx-tip {
  position: absolute; pointer-events: none; padding: 7px 10px; min-width: 170px;
  font-size: 12px; transform: translate(14px, 14px);
}
.wx-map .wx-tip .wx-title { margin-bottom: 4px; }
.wx-map .wx-map-keys { position: absolute; bottom: 12px; left: 12px; padding: 6px 10px; font-size: 11px; color: var(--wx-dim); border-top-width: 1px; }
.wx-map .wx-map-keys b { color: var(--wx-ink); font-weight: 600; }
.wx-map .wx-note { color: var(--wx-dim); font-size: 11px; font-style: italic; margin-top: 6px; }
@media (max-width: 900px) { .wx-map .wx-map-keys, .wx-map .wx-map-focus { display: none; } }
`;
