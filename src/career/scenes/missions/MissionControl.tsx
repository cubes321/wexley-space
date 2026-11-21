import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import type { GameContext } from '../../../app/scene';
import { abandonContract, acceptContract, declineContract, describeCondition, type ContractEntry } from '../../contracts';
import { formatFunds } from '../../economy';
import type { CareerContext, CareerState } from '../../types';
import { CareerPage } from '../common';

/** Mission Control's panels (S12). Reads `ctx.session.career`; acts through `ctx.session.careerAction`. */
export function MissionControl({ ctx, onBack }: { ctx: GameContext; onBack: () => void }) {
  void ctx.session.revision.value; // re-render when the career changes
  const career = ctx.session.career;
  const [message, setMessage] = useState<string | null>(null);
  const cctx: CareerContext = { system: ctx.system, catalogue: ctx.catalogue };

  if (!career) {
    return (
      <CareerPage kicker="Wexley Space Corporation" title="Mission Control" career={null} onBack={onBack}>
        <div class="wxc-main" style={{ gridTemplateColumns: '1fr' }}>
          <div class="wxt-card wxc-placeholder">
            <p>This is a sandbox programme. The board has no contracts for it and asks not to be copied in.</p>
          </div>
        </div>
      </CareerPage>
    );
  }

  const act = (fn: typeof acceptContract, id: string, reason: string) => {
    const r = ctx.session.careerAction((c, ut) => fn(c, id, ut), reason);
    setMessage(r.message);
  };
  const by = (status: ContractEntry['status']) => career.contracts.list.filter((c) => c.status === status);
  const offered = by('offered');
  const active = by('active');
  const completed = by('completed').sort((a, b) => (b.closedUt ?? 0) - (a.closedUt ?? 0));

  return (
    <CareerPage kicker="Wexley Space Corporation" title="Mission Control" career={career} onBack={onBack}>
      <div class="wxc-main">
        <div class="wxt-card wxc-col" data-column="offered">
          <div class="wxt-card-head">
            <h2>
              On offer <span class="wxa-dim">({offered.length})</span>
            </h2>
          </div>
          <div class="wxt-scroll wxc-list">
            {offered.length === 0 && <div class="wxt-empty">The board has nothing further to ask of you at present. Enjoy it.</div>}
            {offered.map((c) => (
              <ContractCard key={c.id} c={c} cctx={cctx}>
                <div class="wxc-actions">
                  <button type="button" class="wxa-btn wxa-primary" data-accept={c.id} onClick={() => act(acceptContract, c.id, `Accepted: ${c.def.title}`)}>
                    Accept
                  </button>
                  <button type="button" class="wxa-btn" data-decline={c.id} onClick={() => act(declineContract, c.id, `Declined: ${c.def.title}`)}>
                    Decline
                  </button>
                </div>
              </ContractCard>
            ))}
          </div>
        </div>
        <div class="wxt-card wxc-col" data-column="active">
          <div class="wxt-card-head">
            <h2>
              Active <span class="wxa-dim">({active.length})</span>
            </h2>
          </div>
          <div class="wxt-scroll wxc-list">
            {message && <div class="wxt-message">{message}</div>}
            {active.length === 0 && <div class="wxt-empty">No contracts signed. Accept one from the list on the left; the advance is paid at once.</div>}
            {active.map((c) => (
              <ContractCard key={c.id} c={c} cctx={cctx} showProgress>
                <AbandonButton c={c} onAbandon={() => act(abandonContract, c.id, `Abandoned: ${c.def.title}`)} />
              </ContractCard>
            ))}
          </div>
        </div>
        <div class="wxt-card wxc-col" data-column="books">
          <div class="wxt-card-head">
            <h2>
              Completed <span class="wxa-dim">({completed.length})</span>
            </h2>
          </div>
          <div class="wxt-scroll" style={{ flex: '0 1 auto', maxHeight: '40%' }}>
            {completed.length === 0 ? (
              <div class="wxt-empty">Nothing completed yet. The trophy cabinet has been ordered regardless.</div>
            ) : (
              <table class="wxc-ledger">
                <tbody>
                  {completed.map((c) => (
                    <tr key={c.id} data-completed={c.id}>
                      <td>{c.def.title}</td>
                      <td class="wxc-amt wxc-plus">{formatFunds(c.def.reward, true)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          <div class="wxt-card-head" style={{ borderTop: '1px solid var(--wx-edge)' }}>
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

function ContractCard({ c, cctx, showProgress = false, children }: { c: ContractEntry; cctx: CareerContext; showProgress?: boolean; children?: ComponentChildren }) {
  const d = c.def;
  return (
    <div class="wxc-card" data-contract={c.id}>
      <div class="wxc-from">{d.from}</div>
      <h3>{d.title}</h3>
      <p class="wxc-memo">{d.memo}</p>
      <ul class="wxc-conds">
        {d.conditions.map((cond, i) => {
          const p = c.progress[i];
          const done = showProgress && p?.done;
          return (
            <li key={i} class={done ? 'wxc-done' : ''}>
              <span class="wxc-tick">{showProgress ? (done ? '✓' : '○') : d.sequence ? `${i + 1}.` : '•'}</span>
              <span>{describeCondition(cond, cctx)}</span>
              {done && p.vesselName && <span class="wxc-who">{p.vesselName}</span>}
            </li>
          );
        })}
      </ul>
      {d.sequence && <div class="wxc-sub">In order, by the same vessel.</div>}
      <div class="wxc-pay">
        <span>
          Advance <b>{formatFunds(d.advance)}</b>
        </span>
        <span>
          On completion <b>{formatFunds(d.reward)}</b>
        </span>
        {d.science ? (
          <span>
            Science <b>{d.science}</b>
          </span>
        ) : null}
      </div>
      {children}
    </div>
  );
}

function AbandonButton({ c, onAbandon }: { c: ContractEntry; onAbandon: () => void }) {
  const [sure, setSure] = useState(false);
  return (
    <div class="wxc-actions">
      {sure ? (
        <>
          <button type="button" class="wxa-btn" data-abandon={c.id} onClick={onAbandon}>
            Return the {formatFunds(c.def.advance)} advance and abandon
          </button>
          <button type="button" class="wxa-btn" onClick={() => setSure(false)}>
            Keep it
          </button>
        </>
      ) : (
        <button type="button" class="wxa-btn" onClick={() => setSure(true)}>
          Abandon…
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
