import type { StarSystem } from '../../../core/types';
import { describeFirst, furthestBody, levelName, levelOf, type CrewMember } from '../../crew';
import { Portrait } from './Portrait';

/** Styles for the Staff scene and the crew picker (S15). Builds on `.wxa-*`, `.wxt-*`, `.wxc-*`. */
export const STAFF_CSS = `
.wxs-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(215px, 1fr)); gap: 10px; padding: 10px; }
.wxs-card {
  display: grid; grid-template-columns: auto 1fr; gap: 4px 11px; padding: 9px 10px 9px 9px; border-radius: 6px;
  background: linear-gradient(180deg, rgba(255,255,255,0.06), rgba(255,255,255,0.02)); border: 1px solid var(--wx-edge);
  border-top: 3px solid var(--wx-orange); position: relative;
}
.wxs-card[data-status='assigned'] { border-top-color: #6fb3ff; }
.wxs-card[data-status='lost'] { border-top-color: #777; }
.wxs-photo { grid-row: 1 / span 3; border-radius: 3px; overflow: hidden; align-self: start; line-height: 0; border: 1px solid rgba(0,0,0,0.35); }
.wxs-name { font-weight: 700; font-size: 14px; line-height: 1.2; padding-right: 46px; }
.wxs-title { font-size: 11.5px; color: var(--wx-dim); line-height: 1.25; }
.wxs-badges { display: flex; gap: 5px; flex-wrap: wrap; align-items: center; margin-top: 2px; }
.wxs-badge { font-size: 10px; font-weight: 700; letter-spacing: 0.07em; text-transform: uppercase; padding: 2px 6px; border-radius: 3px; background: rgba(255,255,255,0.08); color: var(--wx-ink); }
.wxs-badge.wxs-available { background: rgba(143,209,143,0.18); color: #a9e3a9; }
.wxs-badge.wxs-assigned { background: rgba(111,179,255,0.18); color: #a9cfff; }
.wxs-badge.wxs-lost { background: rgba(160,160,160,0.18); color: #bbb; }
.wxs-record { grid-column: 1 / span 2; font-size: 12px; color: var(--wx-dim); display: flex; flex-direction: column; gap: 2px; margin-top: 3px; }
.wxs-record b { color: var(--wx-ink); font-weight: 600; }
.wxs-firsts { margin: 2px 0 0; padding: 0; list-style: none; font-size: 11.5px; color: #f6c88f; }
.wxs-firsts li::before { content: '★ '; }
.wxs-note { grid-column: 1 / span 2; font-size: 11.5px; font-style: italic; color: var(--wx-dim); margin-top: 3px; }
.wxs-id { position: absolute; right: 8px; top: 6px; font: 600 9.5px/1 ui-monospace, Consolas, monospace; color: var(--wx-dim); letter-spacing: 0.06em; }
.wxs-side { display: flex; flex-direction: column; gap: 12px; min-height: 0; }
.wxs-hire { padding: 12px; display: flex; flex-direction: column; gap: 8px; font-size: 13px; }
.wxs-price { font: 700 20px/1.1 ui-monospace, Consolas, monospace; }
.wxs-wall { padding: 10px; display: flex; flex-direction: column; gap: 8px; }
.wxs-plaque {
  display: grid; grid-template-columns: auto 1fr; gap: 2px 10px; align-items: center; padding: 8px; border-radius: 4px;
  background: linear-gradient(180deg, #3a352c, #2c2822); border: 1px solid #5a503f; color: #e6d9b8;
}
.wxs-plaque .wxs-photo { grid-row: 1 / span 2; }
.wxs-plaque small { color: #bfae88; font-size: 11.5px; }
.wxs-pick-list { display: flex; flex-direction: column; gap: 6px; max-height: min(52vh, 330px); overflow-y: auto; margin: 6px 0 4px; }
.wxs-pick {
  display: grid; grid-template-columns: auto auto 1fr; gap: 10px; align-items: center; text-align: left; cursor: pointer;
  padding: 6px 9px; border-radius: 4px; border: 1px solid var(--wx-edge); background: rgba(255,255,255,0.03);
  color: var(--wx-ink); font: inherit;
}
.wxs-pick[aria-pressed='true'] { border-color: var(--wx-orange); background: rgba(242,140,40,0.14); }
.wxs-pick .wxs-photo { grid-row: auto; }
.wxs-seat { font: 700 11px/1 ui-monospace, Consolas, monospace; width: 18px; text-align: center; color: var(--wx-orange); }
`;

const hm = (s: number): string => {
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`;
};

/** One line of a service record: "3 flights · 2 h 10 min aloft · furthest: Pip". */
export function recordLine(m: CrewMember, system: StarSystem): string {
  const r = m.record;
  if (r.flights === 0 && r.visited.length === 0) return 'No flights yet.';
  const far = furthestBody(r.visited, system);
  const parts = [`${r.flights} ${r.flights === 1 ? 'flight' : 'flights'}`];
  if (r.flightTime > 0) parts.push(`${hm(r.flightTime)} aloft`);
  parts.push(`furthest: ${far ? (system.bodies[far]?.name ?? far) : system.bodies[system.launchSite.bodyId]?.name ?? 'home'}`);
  return parts.join(' · ');
}

const STATUS_TEXT = { available: 'Available', assigned: 'Flying', lost: 'Lost' } as const;

/** A crew member's ID card: photo, name, title, level, status, service record, personnel note. */
export function IdCard({ m, system, vesselName }: { m: CrewMember; system: StarSystem; vesselName?: string }) {
  const bodyName = (id: string) => system.bodies[id]?.name ?? id;
  return (
    <div class="wxs-card" data-crew={m.id} data-status={m.status}>
      <span class="wxs-id">{m.id.toUpperCase()}</span>
      <div class="wxs-photo">
        <Portrait id={m.id} size={64} muted={m.status === 'lost'} title={`Staff photo: ${m.name}`} />
      </div>
      <div class="wxs-name">{m.name}</div>
      <div class="wxs-title">{m.title}</div>
      <div class="wxs-badges">
        <span class={`wxs-badge wxs-${m.status}`}>{m.status === 'assigned' && vesselName ? `Aboard ${vesselName}` : STATUS_TEXT[m.status]}</span>
        <span class="wxs-badge" title={`Experience level ${levelOf(m)}`}>{levelName(m)}</span>
      </div>
      <div class="wxs-record">
        <span>{recordLine(m, system)}</span>
        {m.record.firsts.length > 0 && (
          <ul class="wxs-firsts">
            {m.record.firsts.map((f) => (
              <li key={`${f.kind}-${f.body ?? ''}`}>{describeFirst(f, bodyName)}</li>
            ))}
          </ul>
        )}
      </div>
      <div class="wxs-note">{m.note}</div>
    </div>
  );
}
