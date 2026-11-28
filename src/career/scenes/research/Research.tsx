import { useEffect, useRef, useState } from 'preact/hooks';
import type { GameContext } from '../../../app/scene';
import type { PartDef } from '../../../core/types';
import { PartIcon } from '../../../ui/builder/PartIcon';
import { EXPERIMENT_ORDER, EXPERIMENTS, SITUATION_SHORT, SITUATIONS, type ScienceSituation } from '../../data/science';
import { TECH_LAYOUT } from '../../data/techTree';
import { formatFunds, partPrice } from '../../economy';
import { baseValue, describeKey, experimentApplies, parseScienceKey, type ScienceRecord } from '../../science';
import { buyTech, findTech, ownsTech, STARTING_PARTS, TECH_TREE, techStatus, type TechNode, type TechStatus } from '../../tech';
import type { CareerContext, CareerState } from '../../types';
import { CareerPage } from '../common';

/**
 * Research & Development (S14): the tech tree, a node's details with Buy, and the science
 * archive. Reads `ctx.session.career`; buys through `ctx.session.careerAction` (toast, autosave).
 */

export const RESEARCH_CSS = `
.wxr-tabs { display: flex; gap: 6px; }
.wxr-tabs .wxa-btn { padding: 6px 12px; font-size: 12.5px; }
.wxr-tabs .wxa-btn[aria-pressed='true'] { border-color: var(--wx-orange); background: rgba(242,140,40,0.16); }
.wxr-main { grid-template-columns: minmax(0, 1fr) 340px; }
@media (max-width: 1200px) { .wxr-main { grid-template-columns: minmax(0, 1fr) 280px; } }
@media (max-width: 900px) { .wxr-main { grid-template-columns: 1fr; } }
.wxr-tree-wrap { overflow: auto; flex: 1; min-height: 0; padding: 14px; }
.wxr-tree { position: relative; margin: 0 auto; }
.wxr-tree svg { position: absolute; left: 0; top: 0; overflow: visible; pointer-events: none; }
.wxr-node {
  position: absolute; box-sizing: border-box; display: flex; flex-direction: column; justify-content: center; gap: 3px;
  padding: 6px 10px; border-radius: 5px; border: 1px solid var(--wx-edge); background: #262a33; color: var(--wx-ink);
  font: inherit; text-align: left; cursor: pointer;
}
.wxr-node b { font-size: 12.5px; line-height: 1.15; font-weight: 650; }
.wxr-node span { font: 600 11px/1 ui-monospace, Consolas, monospace; color: var(--wx-dim); }
.wxr-node:hover { border-color: var(--wx-ink); }
.wxr-node:focus-visible { outline: 2px solid var(--wx-orange); outline-offset: 1px; }
.wxr-node[data-status='owned'] { border-color: #6fae6f; background: #23302a; }
.wxr-node[data-status='owned'] span { color: #8fd18f; }
.wxr-node[data-status='available'] { border-color: var(--wx-orange); background: #36291c; }
.wxr-node[data-status='available'] span { color: var(--wx-orange); }
.wxr-node[data-status='unaffordable'] span { color: #ff8f7a; }
.wxr-node[data-status='locked'] { border-style: dashed; color: var(--wx-dim); background: #1f2229; }
.wxr-node[aria-pressed='true'] { box-shadow: 0 0 0 2px var(--wx-ink); }
.wxr-legend { display: flex; gap: 14px; flex-wrap: wrap; font-size: 11.5px; color: var(--wx-dim); }
.wxr-legend i { display: inline-block; width: 10px; height: 10px; border-radius: 2px; margin-right: 5px; vertical-align: -1px; border: 1px solid var(--wx-edge); }
.wxr-detail { padding: 14px; display: flex; flex-direction: column; gap: 10px; overflow-y: auto; flex: 1; min-height: 0; }
.wxr-detail h2 { margin: 0; font-size: 17px; }
.wxr-detail p { margin: 0; }
.wxr-reqs { list-style: none; padding: 0; margin: 0; font-size: 13px; }
.wxr-reqs li { display: flex; gap: 7px; padding: 1px 0; }
.wxr-parts { display: flex; flex-direction: column; gap: 8px; }
.wxr-part { display: flex; gap: 10px; align-items: center; border: 1px solid var(--wx-edge); border-radius: 4px; padding: 6px 8px; background: rgba(255,255,255,0.03); }
.wxr-part div { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.wxr-part b { font-size: 13px; }
.wxr-part small { font-size: 11.5px; color: var(--wx-dim); }
.wxr-buy { justify-content: center; padding: 10px; }
.wxr-archive { grid-template-columns: minmax(0, 1fr) 340px; }
@media (max-width: 900px) { .wxr-archive { grid-template-columns: 1fr; } }
.wxr-body { padding: 10px 14px 14px; }
.wxr-body h3 { margin: 6px 0 6px; font-size: 14px; display: flex; gap: 10px; align-items: baseline; }
.wxr-grid { border-collapse: collapse; font-size: 12.5px; width: 100%; max-width: 640px; }
.wxr-grid th { font-size: 10.5px; letter-spacing: 0.06em; text-transform: uppercase; color: var(--wx-dim); font-weight: 600; padding: 4px 6px; text-align: center; }
.wxr-grid th:first-child { text-align: left; }
.wxr-grid td { padding: 4px 6px; border-top: 1px solid rgba(233,228,216,0.06); text-align: center; font-family: ui-monospace, Consolas, monospace; }
.wxr-grid td:first-child { text-align: left; font-family: inherit; }
.wxr-done { color: #8fd18f; }
.wxr-held { color: var(--wx-orange); }
.wxr-open { color: var(--wx-dim); }
.wxr-na { color: rgba(154,160,170,0.35); }
.wxr-vessel { border: 1px solid var(--wx-edge); border-radius: 4px; padding: 8px 10px; margin: 10px; background: rgba(255,255,255,0.03); }
.wxr-vessel h3 { margin: 0 0 4px; font-size: 14px; display: flex; gap: 10px; }
.wxr-vessel ul { margin: 0; padding-left: 18px; font-size: 12.5px; color: var(--wx-dim); }
`;

type Tab = 'tree' | 'archive';

export function Research({ ctx, onBack }: { ctx: GameContext; onBack: () => void }) {
  void ctx.session.revision.value; // re-render when the career changes
  const career = ctx.session.career;
  const [tab, setTab] = useState<Tab>('tree');
  const cctx: CareerContext = { system: ctx.system, catalogue: ctx.catalogue };

  if (!career) {
    return (
      <CareerPage kicker="Wexley Space Corporation" title="Research & Development" career={null} onBack={onBack}>
        <div class="wxc-main" style={{ gridTemplateColumns: '1fr' }}>
          <div class="wxt-card wxc-placeholder" data-placeholder="research">
            <div class="wxt-kicker">Internal memo · R&amp;D</div>
            <p>This is a sandbox programme. Every part in the catalogue is approved for use, and Research has been asked to stop sending forms.</p>
          </div>
        </div>
      </CareerPage>
    );
  }

  return (
    <CareerPage kicker="Wexley Space Corporation" title="Research & Development" career={career} onBack={onBack}>
      <style>{RESEARCH_CSS}</style>
      {tab === 'tree' ? <TreeView ctx={ctx} career={career} cctx={cctx} tab={tab} setTab={setTab} /> : <Archive career={career} cctx={cctx} tab={tab} setTab={setTab} ctx={ctx} />}
    </CareerPage>
  );
}

function Tabs({ tab, setTab }: { tab: Tab; setTab: (t: Tab) => void }) {
  return (
    <div class="wxr-tabs" role="tablist">
      <button type="button" class="wxa-btn" data-tab="tree" aria-pressed={tab === 'tree'} onClick={() => setTab('tree')}>
        Proposals
      </button>
      <button type="button" class="wxa-btn" data-tab="archive" aria-pressed={tab === 'archive'} onClick={() => setTab('archive')}>
        Science archive
      </button>
    </div>
  );
}

// --- The tree ------------------------------------------------------------------------------------

const COL_W = 172;
const ROW_H = 72;
const NODE_W = 148;
const NODE_H = 54;

/** The tree shrinks to fit its panel down to this scale; below that the panel scrolls. */
export const MIN_TREE_SCALE = 0.7;
/** The tree wrapper's padding on each side (px), as in `.wxr-tree-wrap`. */
const TREE_PAD = 14;

/** Scale that fits a tree `width` px wide into `available` px (never enlarged, never below the floor). */
export function treeScale(available: number, width: number): number {
  if (!(available > 0) || !(width > 0)) return 1;
  return Math.max(MIN_TREE_SCALE, Math.min(1, available / width));
}

/** Follow an element's inner width (px) as the window or layout changes. */
function useInnerWidth<T extends HTMLElement>(): [{ current: T | null }, number] {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setW(el.clientWidth - 2 * TREE_PAD);
    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

const nodeX = (id: string) => TECH_LAYOUT[id].col * COL_W;
const nodeY = (id: string) => TECH_LAYOUT[id].row * ROW_H;

const STATUS_TEXT: Record<TechStatus, (n: TechNode) => string> = {
  owned: () => '✓ Approved',
  available: (n) => `${n.cost} science`,
  unaffordable: (n) => `${n.cost} science`,
  locked: (n) => `🔒 ${n.cost} science`,
};

function TreeView({ ctx, career, cctx, tab, setTab }: { ctx: GameContext; career: CareerState; cctx: CareerContext; tab: Tab; setTab: (t: Tab) => void }) {
  const first = TECH_TREE.find((n) => techStatus(career, n) === 'available') ?? TECH_TREE.find((n) => !ownsTech(career, n.id)) ?? TECH_TREE[0];
  const [selected, setSelected] = useState<string>(first.id);
  const [message, setMessage] = useState<string | null>(null);
  const node = findTech(selected) ?? first;
  const cols = Math.max(...Object.values(TECH_LAYOUT).map((p) => p.col)) + 1;
  const rows = Math.max(...Object.values(TECH_LAYOUT).map((p) => p.row)) + 1;
  const width = (cols - 1) * COL_W + NODE_W;
  const height = (rows - 1) * ROW_H + NODE_H;
  const [wrapRef, available] = useInnerWidth<HTMLDivElement>();
  const scale = treeScale(available, width);

  const buy = () => {
    const r = ctx.session.careerAction((c, ut) => buyTech(c, node.id, ut), `Research approved: ${node.name}`);
    setMessage(r.message);
  };

  return (
    <div class="wxc-main wxr-main">
      <div class="wxt-card wxc-col" data-panel="tree">
        <div class="wxt-card-head">
          <h2>Proposals on file</h2>
          <Legend />
          <Tabs tab={tab} setTab={setTab} />
        </div>
        <div class="wxr-tree-wrap" ref={wrapRef}>
          <div class="wxr-tree" data-scale={scale.toFixed(2)} style={{ width: `${width}px`, height: `${height}px`, zoom: scale }}>
            <svg width={width} height={height} aria-hidden="true">
              {TECH_TREE.flatMap((n) =>
                n.requires.map((r) => {
                  const x0 = nodeX(r) + NODE_W;
                  const y0 = nodeY(r) + NODE_H / 2;
                  const x1 = nodeX(n.id);
                  const y1 = nodeY(n.id) + NODE_H / 2;
                  const mid = (x0 + x1) / 2;
                  const s = techStatus(career, n);
                  const colour = s === 'owned' ? '#6fae6f' : s === 'available' ? '#f28c28' : ownsTech(career, r) ? '#9aa0aa' : 'rgba(154,160,170,0.35)';
                  return (
                    <path
                      key={`${r}>${n.id}`}
                      d={`M${x0},${y0} C${mid},${y0} ${mid},${y1} ${x1},${y1}`}
                      fill="none"
                      stroke={colour}
                      stroke-width={2}
                      stroke-dasharray={ownsTech(career, r) ? undefined : '5 4'}
                    />
                  );
                }),
              )}
            </svg>
            {TECH_TREE.map((n) => {
              const s = techStatus(career, n);
              return (
                <button
                  key={n.id}
                  type="button"
                  class="wxr-node"
                  data-tech={n.id}
                  data-status={s}
                  aria-pressed={n.id === node.id}
                  title={n.description}
                  style={{ left: `${nodeX(n.id)}px`, top: `${nodeY(n.id)}px`, width: `${NODE_W}px`, height: `${NODE_H}px` }}
                  onClick={() => {
                    setSelected(n.id);
                    setMessage(null);
                  }}
                >
                  <b>{n.name}</b>
                  <span>{STATUS_TEXT[s](n)}</span>
                </button>
              );
            })}
          </div>
        </div>
        <div class="wxt-card-head" style={{ borderTop: '1px solid var(--wx-edge)', borderBottom: 'none' }}>
          <span class="wxc-sub">
            Approved on day one: {STARTING_PARTS.map((p) => ctx.catalogue[p]?.name ?? p).join(', ')}.
          </span>
        </div>
      </div>
      <div class="wxt-card wxc-col" data-panel="detail">
        <Detail career={career} cctx={cctx} node={node} message={message} onBuy={buy} />
      </div>
    </div>
  );
}

function Legend() {
  const swatch = (bg: string, border: string, dashed = false) => ({ background: bg, borderColor: border, borderStyle: dashed ? 'dashed' : 'solid' });
  return (
    <div class="wxr-legend">
      <span>
        <i style={swatch('#23302a', '#6fae6f')} />
        Approved
      </span>
      <span>
        <i style={swatch('#36291c', '#f28c28')} />
        Ready to approve
      </span>
      <span>
        <i style={swatch('#262a33', 'rgba(233,228,216,0.14)')} />
        Needs more science
      </span>
      <span>
        <i style={swatch('#1f2229', 'rgba(233,228,216,0.3)', true)} />
        Locked
      </span>
    </div>
  );
}

function Detail({ career, cctx, node, message, onBuy }: { career: CareerState; cctx: CareerContext; node: TechNode; message: string | null; onBuy: () => void }) {
  const s = techStatus(career, node);
  const missing = node.requires.filter((r) => !ownsTech(career, r)).map((r) => findTech(r)?.name ?? r);
  const label =
    s === 'owned'
      ? 'Approved'
      : s === 'available'
        ? `Approve for ${node.cost} science`
        : s === 'unaffordable'
          ? `Needs ${node.cost} science (${career.science} on file)`
          : `Requires ${missing.join(' and ')}`;
  return (
    <div class="wxr-detail" data-detail={node.id}>
      <div class="wxt-kicker">Proposal · R&amp;D</div>
      <h2>{node.name}</h2>
      <p class="wxc-memo">{node.description}</p>
      <div class="wxc-pay">
        <span>
          Cost <b>{node.cost} science</b>
        </span>
        <span>
          On file <b>{career.science}</b>
        </span>
      </div>
      {node.requires.length > 0 && (
        <div>
          <div class="wxc-from">Requires</div>
          <ul class="wxr-reqs">
            {node.requires.map((r) => (
              <li key={r} class={ownsTech(career, r) ? 'wxc-done' : ''}>
                <span class="wxc-tick">{ownsTech(career, r) ? '✓' : '○'}</span>
                {findTech(r)?.name ?? r}
              </li>
            ))}
          </ul>
        </div>
      )}
      <div>
        <div class="wxc-from" style={{ marginBottom: '6px' }}>
          Approves for use
        </div>
        <div class="wxr-parts">
          {node.parts.map((id) => {
            const def = cctx.catalogue[id] as PartDef | undefined;
            if (!def) return null;
            return (
              <div class="wxr-part" key={id} data-part={id}>
                <PartIcon def={def} size={48} />
                <div>
                  <b>{def.name}</b>
                  <small>{formatFunds(partPrice(def))} · {def.description}</small>
                </div>
              </div>
            );
          })}
        </div>
      </div>
      <button type="button" class={`wxa-btn wxr-buy ${s === 'available' ? 'wxa-primary' : ''}`} data-buy={node.id} disabled={s !== 'available'} onClick={onBuy}>
        {label}
      </button>
      {message && <div class="wxt-message">{message}</div>}
    </div>
  );
}

// --- The archive ---------------------------------------------------------------------------------

function Archive({ ctx, career, cctx, tab, setTab }: { ctx: GameContext; career: CareerState; cctx: CareerContext; tab: Tab; setTab: (t: Tab) => void }) {
  const log = career.scienceData.log;
  const home = cctx.system.launchSite.bodyId;
  const byBody = new Map<string, ScienceRecord[]>();
  for (const r of log) {
    const k = parseScienceKey(r.key);
    if (!k) continue;
    byBody.set(k.body, [...(byBody.get(k.body) ?? []), r]);
  }
  const aboard = new Map<string, ScienceRecord[]>();
  for (const r of log) if ((r.held ?? 0) > 0 && r.vesselId) aboard.set(r.vesselId, [...(aboard.get(r.vesselId) ?? []), r]);
  const banked = log.reduce((s, r) => s + r.points, 0);
  const pending = log.reduce((s, r) => s + (r.held ?? 0), 0);
  const inWorld = new Set(ctx.world.state.vessels.map((v) => v.id));

  return (
    <div class="wxc-main wxr-archive">
      <div class="wxt-card wxc-col" data-panel="archive">
        <div class="wxt-card-head">
          <h2>What has been measured where</h2>
          <span class="wxc-sub">
            {banked} science filed · {pending} still aboard
          </span>
          <Tabs tab={tab} setTab={setTab} />
        </div>
        <div class="wxt-scroll">
          {byBody.size === 0 && (
            <div class="wxt-empty">
              Nothing measured yet. Fly a crewed pod or a thermometer anywhere new; readings are logged automatically and filed when the vessel is
              recovered.
            </div>
          )}
          {[...byBody.entries()].map(([bodyId, records]) => (
            <BodyGrid key={bodyId} bodyId={bodyId} records={records} home={home} cctx={cctx} />
          ))}
        </div>
      </div>
      <div class="wxt-card wxc-col" data-panel="aboard">
        <div class="wxt-card-head">
          <h2>Still aboard vessels</h2>
        </div>
        <div class="wxt-scroll">
          {aboard.size === 0 && <div class="wxt-empty">No unfiled data in the field. Recover a vessel on Brindle to bank what it carries.</div>}
          {[...aboard.entries()].map(([vid, records]) => (
            <div class="wxr-vessel" key={vid} data-aboard={vid}>
              <h3>
                <span>{records[0].vesselName ?? vid}</span>
                <span class="wxr-held" style={{ marginLeft: 'auto' }}>
                  +{records.reduce((s, r) => s + (r.held ?? 0), 0)}
                </span>
              </h3>
              {!inWorld.has(vid) && <div class="wxc-sub">Not in the world.</div>}
              <ul>
                {records.map((r) => (
                  <li key={r.key}>
                    {describeKey(r.key, cctx)}: {r.held} held{r.sent ? `, ${r.sent} transmitted` : ''}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function BodyGrid({ bodyId, records, home, cctx }: { bodyId: string; records: ScienceRecord[]; home: string; cctx: CareerContext }) {
  const body = cctx.system.bodies[bodyId];
  const total = records.reduce((s, r) => s + r.points, 0);
  const cell = (exp: string, sit: ScienceSituation) => {
    const def = EXPERIMENTS[exp];
    if (!body || !experimentApplies(def, sit, body) || (sit === 'landed' && !body.terrain)) return <td class="wxr-na">–</td>;
    const here = records.filter((r) => r.key === `${exp}:${bodyId}:${sit}`);
    if (here.length === 0) return <td class="wxr-open" title={`Worth ${Math.round(baseValue(def, bodyId, sit, home))} the first time`}>·</td>;
    const points = here.reduce((s, r) => s + r.points, 0);
    const held = here.reduce((s, r) => s + (r.held ?? 0), 0);
    return (
      <td class={held > 0 && points === 0 ? 'wxr-held' : 'wxr-done'} title={here.map((r) => `${r.vesselName ?? r.vesselId ?? '—'}: ${r.points} filed${r.held ? `, ${r.held} aboard` : ''}`).join('\n')}>
        {points > 0 ? points : ''}
        {held > 0 ? `${points > 0 ? '+' : ''}${held}*` : ''}
      </td>
    );
  };
  return (
    <div class="wxr-body" data-body={bodyId}>
      <h3>
        {body?.name ?? bodyId}
        <span class="wxc-sub">{total} filed</span>
      </h3>
      <table class="wxr-grid">
        <thead>
          <tr>
            <th>Experiment</th>
            {SITUATIONS.map((s) => (
              <th key={s}>{SITUATION_SHORT[s]}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {EXPERIMENT_ORDER.map((e) => (
            <tr key={e}>
              <td>{EXPERIMENTS[e].name}</td>
              {SITUATIONS.map((s) => cell(e, s))}
            </tr>
          ))}
        </tbody>
      </table>
      <div class="wxc-sub" style={{ marginTop: '4px' }}>
        Figures are science filed; * still aboard a vessel; · not yet measured; – not possible here.
      </div>
    </div>
  );
}
