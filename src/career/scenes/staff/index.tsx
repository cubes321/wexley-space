import { render } from 'preact';
import { useState } from 'preact/hooks';
import type { GameContext, Scene, SceneMount } from '../../../app/scene';
import { Backdrop } from '../../../render/tracking/backdrop';
import { formatUt } from '../../../ui/map/format';
import { availableCrew, crewSummary, HIRE_STEP, hireCrew, hirePrice, livingCrew, lostCrew, MAX_ROSTER, MENTOR_DISCOUNT_PER_LEVEL, mentoringDiscount } from '../../crew';
import { FOUNDING_CREW } from '../../data/crewNames';
import { formatFunds } from '../../economy';
import { CareerPage, redrawWhileTimeMoves } from '../common';
import { IdCard, STAFF_CSS } from './IdCard';
import { Portrait } from './Portrait';

/**
 * Staff (S15, Wave 4b): the flight crew as staff ID cards (photo, title, level, status and who is
 * aboard which vessel, service record, personnel note), recruitment with its price, and the
 * memorial wall. Registered as scene 'staff'; the hub's Staff door leads here in career mode.
 * Reads `ctx.session.career`; acts through `ctx.session.careerAction`.
 */

function Staff({ ctx, onBack }: { ctx: GameContext; onBack: () => void }) {
  void ctx.session.revision.value; // re-render when the career changes
  const career = ctx.session.career;
  const [message, setMessage] = useState<string | null>(null);

  if (!career) {
    return (
      <CareerPage kicker="Wexley Space Corporation" title="Staff" career={null} onBack={onBack}>
        <div class="wxc-main" style={{ gridTemplateColumns: '1fr' }}>
          <div class="wxt-card wxc-placeholder" data-placeholder="staff">
            <p>This is a sandbox programme. Its pods are flown by volunteers from the canteen, who prefer not to be named.</p>
          </div>
        </div>
      </CareerPage>
    );
  }

  const living = livingCrew(career);
  const lost = lostCrew(career).sort((a, b) => (b.record.lost?.ut ?? 0) - (a.record.lost?.ut ?? 0));
  const price = hirePrice(career);
  const discount = mentoringDiscount(career);
  const full = living.length >= MAX_ROSTER;
  const vesselName = (id?: string) => (id ? ctx.world.state.vessels.find((v) => v.id === id)?.name : undefined);
  const hire = () => {
    const r = ctx.session.careerAction((c, ut) => hireCrew(c, ut), 'Crew hired');
    setMessage(r.message);
  };

  return (
    <CareerPage kicker="Wexley Space Corporation · Human Resources" title="Staff" career={career} onBack={onBack}>
      <style>{STAFF_CSS}</style>
      <div class="wxc-main" style={{ gridTemplateColumns: 'minmax(0, 2fr) minmax(0, 1fr)' }}>
        <div class="wxt-card wxc-col" data-column="roster">
          <div class="wxt-card-head">
            <h2>
              Flight crew <span class="wxa-dim">({living.length})</span>
            </h2>
            <span class="wxc-sub" data-summary>
              {crewSummary(career)}
            </span>
          </div>
          <div class="wxt-scroll">
            <div class="wxs-grid">
              {living.map((m) => (
                <IdCard key={m.id} m={m} system={ctx.system} vesselName={vesselName(m.vesselId) ?? m.vesselName} />
              ))}
            </div>
          </div>
        </div>
        <div class="wxs-side">
          <div class="wxt-card" data-column="hire">
            <div class="wxt-card-head">
              <h2>Recruitment</h2>
            </div>
            <div class="wxs-hire">
              <div>
                <span class="wxc-sub">Next hire</span>
                <div class="wxs-price" data-hire-price>
                  {formatFunds(price)}
                </div>
              </div>
              <div class="wxc-sub">
                Rises by {formatFunds(HIRE_STEP)} for each crew member beyond the founding {FOUNDING_CREW.length}.
                {discount > 0 ? ` Includes ${Math.round(discount * 100)}% off for mentoring by experienced crew.` : ` Experienced crew mentor new hires: ${Math.round(MENTOR_DISCOUNT_PER_LEVEL * 100)}% off per level.`}
              </div>
              <button
                type="button"
                class="wxa-btn wxa-primary"
                data-hire
                disabled={full || price > career.funds}
                onClick={hire}
                title={full ? `The office seats ${MAX_ROSTER}.` : price > career.funds ? 'Not enough funds.' : undefined}
              >
                Hire a crew member
              </button>
              {message && <div class="wxt-message" data-staff-message>{message}</div>}
              <div class="wxc-sub">
                {availableCrew(career).length} available to fly · capacity {MAX_ROSTER}
              </div>
            </div>
          </div>
          <div class="wxt-card wxc-col" data-column="memorial" style={{ flex: 1 }}>
            <div class="wxt-card-head">
              <h2>
                Memorial wall <span class="wxa-dim">({lost.length})</span>
              </h2>
            </div>
            <div class="wxt-scroll wxs-wall">
              {lost.length === 0 && <div class="wxt-empty">The wall is bare. Facilities would like it to stay that way; so would everyone.</div>}
              {lost.map((m) => (
                <div class="wxs-plaque" key={m.id} data-memorial={m.id}>
                  <div class="wxs-photo">
                    <Portrait id={m.id} size={40} muted title={`In memory of ${m.name}`} />
                  </div>
                  <b>{m.name}</b>
                  <small>
                    {m.title}. Lost aboard {m.record.lost?.vesselName || 'a company vessel'}, {formatUt(m.record.lost?.ut ?? 0).split(' · ')[0]}. {m.record.flights}{' '}
                    {m.record.flights === 1 ? 'flight' : 'flights'} completed.
                  </small>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </CareerPage>
  );
}

export function createScene(): Scene {
  let ctx: GameContext;
  let mount: SceneMount;
  let backdrop: Backdrop;
  const offs: (() => void)[] = [];
  let redraw: ReturnType<typeof redrawWhileTimeMoves>;
  return {
    // The world keeps running, as at the hub (flight keys held back), so time does not stand still.
    simulates: true,
    flightInput: false,
    timeWarp: false,
    enter(c: GameContext, m: SceneMount) {
      ctx = c;
      mount = m;
      backdrop = new Backdrop(ctx.system, 'grid');
      mount.layer.addChild(backdrop.graphics);
      const back = () => ctx.scenes.goTo('hub');
      const draw = () => render(<Staff ctx={ctx} onBack={back} />, mount.ui);
      draw();
      redraw = redrawWhileTimeMoves(draw);
      offs.push(ctx.input.on('escape', back));
    },
    frame(realDt: number) {
      backdrop.draw(ctx.app.screen.width, ctx.app.screen.height);
      redraw.frame(realDt, ctx.world.state.ut);
    },
    exit() {
      for (const off of offs.splice(0)) off();
      render(null, mount.ui);
    },
  };
}
