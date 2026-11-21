import { useState } from 'preact/hooks';
import type { Blueprint, PartCatalogue } from '../../../core/types';
import type { GameSession } from '../../../app/session';
import { APP_CSS } from '../../../app/ui';
import { availableCrew, chooseCrew, crewForSeats, levelName, seatsNeeded } from '../../crew';
import { IdCard, STAFF_CSS } from './IdCard';
import { Portrait } from './Portrait';
import type { StarSystem } from '../../../core/types';

/**
 * Choosing who flies (S15): shown by the app when a crewed rocket is launched in career mode.
 * The first available crew are ticked; click to swap. "Launch" records the choice in the career
 * (`chooseCrew`, through `session.careerAction`) and hands back to the app, which launches;
 * `assignCrew` seats them when the vessel is created.
 */
export function CrewPicker({
  session,
  blueprint,
  catalogue,
  system,
  onLaunch,
  onCancel,
}: {
  session: GameSession;
  blueprint: Blueprint;
  catalogue: PartCatalogue;
  system: StarSystem;
  onLaunch: () => void;
  onCancel: () => void;
}) {
  const career = session.career;
  const need = seatsNeeded(blueprint.parts, catalogue);
  const free = career ? availableCrew(career) : [];
  const [picked, setPicked] = useState<string[]>(() => (career ? crewForSeats(career, need, []).map((m) => m.id) : []));
  const [focus, setFocus] = useState<string | null>(null);
  if (!career) return null;
  const toggle = (id: string) => {
    setFocus(id);
    if (picked.includes(id)) setPicked(picked.filter((x) => x !== id));
    else setPicked(need === 1 ? [id] : picked.length < need ? [...picked, id] : [...picked.slice(1), id]);
  };
  const ready = picked.length === need;
  const crew = picked.map((id) => free.find((m) => m.id === id)!).filter(Boolean);
  const launch = () => {
    session.careerAction((c) => chooseCrew(c, picked), `Crew chosen for ${blueprint.name}`);
    onLaunch();
  };
  const shown = free.find((m) => m.id === focus) ?? crew[0];
  return (
    <div class="wxa">
      <style>{APP_CSS + STAFF_CSS}</style>
      <div class="wxa-backdrop" onClick={(e) => e.target === e.currentTarget && onCancel()}>
        <div class="wxa-panel" role="dialog" aria-label="Flight crew" data-crew-picker style={{ width: 'min(560px, calc(100vw - 24px))' }}>
          <div class="wxa-kicker">Flight Operations · Crew assignment</div>
          <h2 class="wxa-heading">Who is flying {blueprint.name}?</h2>
          <p class="wxa-dim wxa-small" style={{ margin: '0 0 4px' }}>
            {need === 1 ? 'One seat to fill.' : `${need} seats to fill (${picked.length} chosen).`} Click a name to change the crew.
          </p>
          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: '10px' }}>
            <div class="wxs-pick-list">
              {free.map((m) => {
                const seat = picked.indexOf(m.id);
                return (
                  <button
                    type="button"
                    key={m.id}
                    class="wxs-pick"
                    data-pick={m.id}
                    aria-pressed={seat >= 0}
                    tabIndex={-1}
                    onMouseEnter={() => setFocus(m.id)}
                    onClick={() => toggle(m.id)}
                  >
                    <span class="wxs-seat">{seat >= 0 ? seat + 1 : ''}</span>
                    <span class="wxs-photo">
                      <Portrait id={m.id} size={30} />
                    </span>
                    <span>
                      <b style={{ fontSize: '13px' }}>{m.name}</b>
                      <br />
                      <span class="wxa-dim" style={{ fontSize: '11.5px' }}>
                        {levelName(m)} · {m.record.flights} {m.record.flights === 1 ? 'flight' : 'flights'}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
            <div style={{ alignSelf: 'start', marginTop: '6px' }}>{shown && <IdCard m={shown} system={system} />}</div>
          </div>
          <div class="wxa-buttons wxa-row">
            <button type="button" class="wxa-btn wxa-primary" data-action="launch-with-crew" disabled={!ready} tabIndex={-1} onClick={launch}>
              {ready ? `Launch with ${crew.map((m) => m.name.split(' ')[0]).join(', ')}` : `Choose ${need - picked.length} more`}
            </button>
            <button type="button" class="wxa-btn" data-action="cancel-crew" tabIndex={-1} onClick={onCancel}>
              Cancel
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
