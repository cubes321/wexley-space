/**
 * Mission Control's own styles (S16), on top of the career scenes' shared ones (`common.tsx`):
 * a tabbed contract board beside the ledger. Sized for 800 x 450 first: two columns down to
 * 640 px wide, then the ledger moves under the board.
 */
export const MISSIONS_CSS = `
.wxm-main {
  position: absolute; left: 12px; right: 12px; top: 84px; bottom: 12px; display: grid; gap: 10px;
  grid-template-columns: minmax(0, 1.8fr) minmax(210px, 1fr); pointer-events: none;
}
.wxm-main > * { pointer-events: auto; }
.wxm-main.wxm-solo { grid-template-columns: minmax(0, 620px); }
@media (max-width: 640px) { .wxm-main { grid-template-columns: 1fr; grid-template-rows: minmax(0, 1fr) 30%; top: 130px; } }
@media (max-height: 520px) { .wxm-main { bottom: 8px; } }
.wxm-board, .wxm-ledger { display: flex; flex-direction: column; min-height: 0; }
.wxm-head { display: flex; align-items: center; gap: 6px; padding: 6px 8px; border-bottom: 1px solid var(--wx-edge); flex-wrap: wrap; }
.wxm-tabs { display: flex; gap: 3px; margin-right: auto; }
.wxm-tab {
  font: 600 13px/1 system-ui, 'Segoe UI', sans-serif; color: var(--wx-dim); background: transparent; cursor: pointer;
  border: 1px solid transparent; border-radius: 4px; padding: 6px 8px; display: flex; gap: 5px; align-items: center;
}
.wxm-tab:hover { color: var(--wx-ink); border-color: var(--wx-edge); }
.wxm-tab[aria-selected='true'] { color: var(--wx-ink); background: rgba(242,140,40,0.16); border-color: rgba(242,140,40,0.5); }
.wxm-tab:focus-visible { outline: 2px solid var(--wx-orange); outline-offset: 1px; }
.wxm-count { font: 700 11px/1 ui-monospace, Consolas, monospace; background: rgba(255,255,255,0.08); border-radius: 8px; padding: 2px 6px; }
.wxm-tools { display: flex; gap: 5px; }
.wxm-tools select {
  font: 12px system-ui, 'Segoe UI', sans-serif; color: var(--wx-ink); background: rgba(255,255,255,0.05);
  border: 1px solid var(--wx-edge); border-radius: 4px; padding: 3px 2px; max-width: 110px;
}
.wxm-tools select option { background: #1e2129; color: var(--wx-ink); }
.wxm-message { font-size: 12.5px; color: var(--wx-dim); padding: 5px 10px; border-bottom: 1px solid var(--wx-edge); }
.wxm-list { padding: 8px; display: flex; flex-direction: column; gap: 8px; }
.wxm-card { border: 1px solid var(--wx-edge); border-radius: 4px; padding: 8px 10px; background: rgba(255,255,255,0.03); flex: none; }
.wxm-card.wxm-active { border-left: 3px solid var(--wx-orange); }
.wxm-card.wxm-failed { opacity: 0.75; }
.wxm-card h3 { margin: 1px 0 0; font-size: 14.5px; line-height: 1.25; }
.wxm-meta { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
.wxm-from { font-size: 10.5px; letter-spacing: 0.08em; text-transform: uppercase; color: var(--wx-dim); margin-right: auto; }
.wxm-chip { font-size: 10.5px; border: 1px solid var(--wx-edge); border-radius: 8px; padding: 0 7px; color: var(--wx-dim); white-space: nowrap; }
.wxm-milestone { color: var(--wx-orange); border-color: rgba(242,140,40,0.5); }
.wxm-completed-chip { color: #8fd18f; border-color: rgba(143,209,143,0.5); }
.wxm-failed-chip { color: #ff8f7a; border-color: rgba(255,143,122,0.5); }
.wxm-memo { font-size: 12.5px; line-height: 1.4; margin: 4px 0; font-style: italic; }
.wxm-conds { list-style: none; padding: 0; margin: 4px 0; font-size: 12.5px; }
.wxm-conds li { display: flex; gap: 6px; align-items: baseline; padding: 1px 0; }
.wxm-tick { width: 14px; flex: none; text-align: center; color: var(--wx-dim); }
.wxm-done { color: var(--wx-dim); }
.wxm-done .wxm-tick { color: #8fd18f; }
.wxm-who { font-size: 11px; color: var(--wx-dim); margin-left: auto; white-space: nowrap; padding-left: 8px; }
.wxm-holding { color: var(--wx-orange); }
.wxm-terms { display: flex; gap: 4px 12px; font-size: 12px; color: var(--wx-dim); flex-wrap: wrap; margin-top: 4px; }
.wxm-terms b { color: var(--wx-ink); font-family: ui-monospace, Consolas, monospace; }
.wxm-terms b.wxc-plus { color: #8fd18f; }
.wxm-terms b.wxc-minus { color: #ff8f7a; }
.wxm-time { font-size: 12px; color: var(--wx-dim); margin-top: 2px; }
.wxm-urgent { color: #ff8f7a; font-weight: 600; }
.wxm-actions { display: flex; gap: 6px; margin-top: 6px; }
.wxm-actions .wxa-btn { flex: 1; justify-content: center; padding: 7px 10px; font-size: 13px; }
.wxm-ledger .wxc-ledger { font-size: 12px; }
.wxm-ledger .wxc-ledger td { padding: 4px 8px; }
.wxm-ledger .wxt-card-head { padding: 7px 10px; }
`;
