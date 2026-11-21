import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import type { GameContext } from '../../../app/scene';
import type { BodyId } from '../../../core/types';
import { abandonContract, acceptContract, declineContract, describeCondition, type ContractCondition, type ContractEntry } from '../../contracts';
import { formatFunds } from '../../economy';
import type { CareerContext, CareerState } from '../../types';
import { CareerPage } from '../common';
import { MISSIONS_CSS } from './style';

/**
 * Mission Control's panels (S12, reworked by S16): three tabs (on offer, active, the books) with
 * counts, contract cards (memo, terms, deadline countdown in game time, a checklist that ticks
 * as conditions are met and names the vessel), sort and filter by body, abandon with its cost,
 * and the ledger beside. Reads `ctx.session.career`; acts through `ctx.session.careerAction`.
 * Laid out to stay readable at 800 x 450.
 */

type Tab = 'offered' | 'active' | 'books';
type Sort = 'board' | 'reward' | 'deadline' | 'newest';

const SORTS: { id: Sort; label: string }[] = [
  { id: 'board', label: 'Board order' },
  { id: 'reward', label: 'Best paid' },
  { id: 'deadline', label: 'Due soonest' },
  { id: 'newest', label: 'Newest' },
];

/** A span of game time, briefly: "4d 03h", "5h 20m", "12m". */
export function formatSpan(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const d = Math.floor(s / 86_400);
  const h = Math.floor((s % 86_400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const pad = (n: number) => String(n).padStart(2, '0');
  if (d > 0) return `${d}d ${pad(h)}h`;
  if (h > 0) return `${h}h ${pad(m)}m`;
  return `${m}m`;
}

/** The body a contract is about: the generator's, else the first condition that names one, else home. */
export function contractBody(c: ContractEntry, home: BodyId): BodyId {
  if (c.def.gen) return c.def.gen.body;
  const named = c.def.conditions.find((x): x is Extract<ContractCondition, { body: BodyId }> => 'body' in x);
  return named?.body ?? home;
}

/** Game time left before an active contract's deadline, or null if it has none. */
export function timeLeft(c: ContractEntry, ut: number): number | null {
  return c.def.deadline !== undefined && c.acceptedUt !== undefined ? c.acceptedUt + c.def.deadline - ut : null;
}

function sortKey(c: ContractEntry, sort: Sort, ut: number): number {
  switch (sort) {
    case 'reward':
      return -(c.def.advance + c.def.reward);
    case 'deadline':
      return c.status === 'active' ? (timeLeft(c, ut) ?? Infinity) : (c.def.deadline ?? Infinity);
    case 'newest':
      return -(c.closedUt ?? c.acceptedUt ?? c.offeredUt);
    case 'board':
      // Open contracts: milestones first, then generated, oldest first. The books: newest first.
      return c.closedUt !== undefined ? -c.closedUt : (c.def.kind === 'milestone' ? 0 : 1e12) + c.offeredUt;
  }
}

export function MissionControl({ ctx, onBack }: { ctx: GameContext; onBack: () => void }) {
  void ctx.session.revision.value; // re-render when the career changes
  const career = ctx.session.career;
  const [tab, setTab] = useState<Tab>('offered');
  const [sort, setSort] = useState<Sort>('board');
  const [body, setBody] = useState<BodyId | 'all'>('all');
  const [message, setMessage] = useState<string | null>(null);
  const cctx: CareerContext = { system: ctx.system, catalogue: ctx.catalogue };
  const ut = ctx.world.state.ut;
  const home = ctx.system.launchSite.bodyId;

  if (!career) {
    return (
      <CareerPage kicker="Wexley Space Corporation" title="Mission Control" career={null} onBack={onBack}>
        <style>{MISSIONS_CSS}</style>
        <div class="wxm-main wxm-solo">
          <div class="wxt-card wxc-placeholder">
            <p>This is a sandbox programme. The board has no contracts for it and asks not to be copied in.</p>
          </div>
        </div>
      </CareerPage>
    );
  }

  const act = (fn: typeof acceptContract, id: string, reason: string) => {
    const r = ctx.session.careerAction((c, t) => fn(c, id, t), reason);
    setMessage(r.message);
  };
  const lists: Record<Tab, ContractEntry[]> = {
    offered: career.contracts.list.filter((c) => c.status === 'offered'),
    active: career.contracts.list.filter((c) => c.status === 'active'),
    books: career.contracts.list.filter((c) => c.status === 'completed' || c.status === 'failed'),
  };
  const inTab = lists[tab];
  const bodies = [...new Set(inTab.map((c) => contractBody(c, home)))];
  const shown = inTab
    .filter((c) => body === 'all' || contractBody(c, home) === body)
    .map((c, i) => ({ c, i, k: sortKey(c, sort, ut) }))
    .sort((a, b) => a.k - b.k || a.i - b.i)
    .map((x) => x.c);
  const bodyName = (id: BodyId) => ctx.system.bodies[id]?.name ?? id;

  return (
    <CareerPage kicker="Wexley Space Corporation" title="Mission Control" career={career} onBack={onBack}>
      <style>{MISSIONS_CSS}</style>
      <div class="wxm-main">
        <div class="wxt-card wxm-board">
          <div class="wxm-head">
            <div class="wxm-tabs" role="tablist">
              {(
                [
                  ['offered', 'On offer'],
                  ['active', 'Active'],
                  ['books', 'Books'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  class="wxm-tab"
                  aria-selected={tab === id}
                  data-tab={id}
                  onClick={() => {
                    setTab(id);
                    setBody('all');
                  }}
                >
                  {label} <span class="wxm-count">{lists[id].length}</span>
                </button>
              ))}
            </div>
            <div class="wxm-tools">
              <select aria-label="Sort" data-sort value={sort} onChange={(e) => setSort((e.target as HTMLSelectElement).value as Sort)}>
                {SORTS.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
              <select aria-label="Filter by body" data-filter value={body} onChange={(e) => setBody((e.target as HTMLSelectElement).value as BodyId | 'all')}>
                <option value="all">All bodies</option>
                {bodies.map((b) => (
                  <option key={b} value={b}>
                    {bodyName(b)}
                  </option>
                ))}
              </select>
            </div>
          </div>
          {message && (
            <div class="wxm-message" data-message>
              {message}
            </div>
          )}
          <div class="wxt-scroll wxm-list" data-list={tab}>
            {shown.length === 0 && <div class="wxt-empty">{emptyText(tab, inTab.length > 0)}</div>}
            {shown.map((c) => (
              <ContractCard key={c.id} c={c} cctx={cctx} ut={ut} bodyName={bodyName(contractBody(c, home))}>
                {c.status === 'offered' && (
                  <div class="wxm-actions">
                    <button type="button" class="wxa-btn wxa-primary" data-accept={c.id} onClick={() => act(acceptContract, c.id, `Accepted: ${c.def.title}`)}>
                      Sign{c.def.advance > 0 ? ` (+${formatFunds(c.def.advance)})` : ''}
                    </button>
                    <button type="button" class="wxa-btn" data-decline={c.id} onClick={() => act(declineContract, c.id, `Declined: ${c.def.title}`)}>
                      Decline
                    </button>
                  </div>
                )}
                {c.status === 'active' && <AbandonButton c={c} onAbandon={() => act(abandonContract, c.id, `Abandoned: ${c.def.title}`)} />}
              </ContractCard>
            ))}
          </div>
        </div>
        <div class="wxt-card wxm-ledger">
          <div class="wxt-card-head">
            <h2>Ledger</h2>
            <span class="wxc-sub">most recent first</span>
          </div>
          <div class="wxt-scroll">
            <Ledger career={career} />
          </div>
        </div>
      </div>
    </CareerPage>
  );
}

function emptyText(tab: Tab, filtered: boolean): string {
  if (filtered) return 'Nothing for that body here. Try "All bodies".';
  switch (tab) {
    case 'offered':
      return 'The board has nothing further to ask of you at present. Enjoy it; new requests arrive daily.';
    case 'active':
      return 'No contracts signed. Sign one from "On offer"; the advance is paid at once.';
    case 'books':
      return 'Nothing completed yet. The trophy cabinet has been ordered regardless.';
  }
}

function ContractCard(props: { c: ContractEntry; cctx: CareerContext; ut: number; bodyName: string; children?: ComponentChildren }) {
  const { c, cctx, ut } = props;
  const d = c.def;
  const live = c.status === 'active';
  const closed = c.status === 'completed' || c.status === 'failed';
  const left = timeLeft(c, ut);
  return (
    <div class={`wxm-card wxm-${c.status}`} data-contract={c.id} data-kind={d.kind}>
      <div class="wxm-meta">
        <span class="wxm-from">{d.from}</span>
        <span class="wxm-chip">{props.bodyName}</span>
        {d.kind === 'milestone' && <span class="wxm-chip wxm-milestone">Milestone</span>}
        {closed && <span class={`wxm-chip wxm-${c.status}-chip`}>{c.status === 'completed' ? 'Completed' : 'Failed'}</span>}
      </div>
      <h3>{d.title}</h3>
      {!closed && <p class="wxm-memo">{d.memo}</p>}
      <ul class="wxm-conds">
        {d.conditions.map((cond, i) => {
          const p = c.progress[i];
          const done = (live || closed) && p?.done;
          const hold = live && !done && cond.kind === 'orbitWindow' && cond.hold ? c.holds?.find((h) => h.cond === i) : undefined;
          return (
            <li key={i} class={done ? 'wxm-done' : ''} data-cond={i} data-done={done ? 'yes' : 'no'}>
              <span class="wxm-tick">{live || closed ? (done ? '✓' : '○') : d.sequence ? `${i + 1}.` : '•'}</span>
              <span>
                {describeCondition(cond, cctx)}
                {hold && cond.kind === 'orbitWindow' && cond.hold ? <span class="wxm-holding"> · holding {formatSpan(ut - hold.since)} of {formatSpan(cond.hold)}</span> : null}
              </span>
              {done && p.vesselName && <span class="wxm-who">{p.vesselName}</span>}
            </li>
          );
        })}
      </ul>
      {d.sequence && !closed && <div class="wxc-sub">In order, by the same vessel.</div>}
      {d.kind === 'generated' && !closed && <div class="wxc-sub">Only what happens after signing counts.</div>}
      <div class="wxm-terms">
        {closed ? (
          c.status === 'completed' ? (
            <span>
              Paid <b class="wxc-plus">{formatFunds(d.reward, true)}</b>
            </span>
          ) : (
            <span>
              Penalty <b class="wxc-minus">{d.penalty ? formatFunds(-d.penalty, true) : 'none'}</b>
            </span>
          )
        ) : (
          <>
            <span>
              Advance <b>{formatFunds(d.advance)}</b>
            </span>
            <span>
              On completion <b>{formatFunds(d.reward)}</b>
            </span>
            {d.penalty ? (
              <span>
                If failed <b>{formatFunds(-d.penalty, true)}</b>
              </span>
            ) : null}
            {d.science ? (
              <span>
                Science <b>{d.science}</b>
              </span>
            ) : null}
          </>
        )}
      </div>
      <div class="wxm-time" data-time>
        {timeLine(c, ut, left)}
      </div>
      {props.children}
    </div>
  );
}

function timeLine(c: ContractEntry, ut: number, left: number | null): ComponentChildren {
  const d = c.def;
  if (c.status === 'completed' || c.status === 'failed') return c.closedUt !== undefined ? <span>{c.status === 'completed' ? 'Completed' : 'Failed'} {formatSpan(ut - c.closedUt)} ago</span> : null;
  if (c.status === 'active') {
    if (left === null) return <span>No deadline</span>;
    const urgent = d.deadline !== undefined && left < Math.min(86_400, d.deadline * 0.2);
    return <span class={urgent ? 'wxm-urgent' : ''}>Due in {formatSpan(left)}</span>;
  }
  const parts: string[] = [d.deadline !== undefined ? `${formatSpan(d.deadline)} to complete once signed` : 'No deadline'];
  if (c.expiresUt !== undefined) parts.push(`offer withdrawn in ${formatSpan(c.expiresUt - ut)}`);
  return <span>{parts.join(' · ')}</span>;
}

function AbandonButton({ c, onAbandon }: { c: ContractEntry; onAbandon: () => void }) {
  const [sure, setSure] = useState(false);
  const cost = c.def.advance > 0 ? `Return the ${formatFunds(c.def.advance)} advance and abandon` : 'Abandon (no cost)';
  return (
    <div class="wxm-actions">
      {sure ? (
        <>
          <button type="button" class="wxa-btn" data-abandon={c.id} onClick={onAbandon}>
            {cost}
          </button>
          <button type="button" class="wxa-btn" onClick={() => setSure(false)}>
            Keep it
          </button>
        </>
      ) : (
        <button type="button" class="wxa-btn" data-abandon-ask={c.id} onClick={() => setSure(true)}>
          Abandon… <span class="wxa-dim">({c.def.advance > 0 ? `costs ${formatFunds(c.def.advance)}` : 'free'})</span>
        </button>
      )}
    </div>
  );
}

function Ledger({ career }: { career: CareerState }) {
  const rows = [...career.ledger].reverse();
  return (
    <table class="wxc-ledger" data-ledger>
      <tbody>
        {rows.map((e) => (
          <tr key={e.seq}>
            <td>{e.text}</td>
            <td class={`wxc-amt ${e.funds > 0 ? 'wxc-plus' : e.funds < 0 ? 'wxc-minus' : ''}`}>
              {e.funds !== 0 ? formatFunds(e.funds, true) : ''}
              {e.science !== 0 ? ` ${e.science > 0 ? '+' : ''}${e.science} sci` : ''}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
