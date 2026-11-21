import type { PartCatalogue, StarSystem, VesselState, WorldState } from '../../core/types';
import { altitudeAt } from '../../core/bodies/surface';
import { apoapsisRadius, orbitPeriod, periapsisRadius, stateToElements } from '../../core/orbit';
import { railsFloorRadius } from '../../core/flight/rails';
import { isCrewed } from '../../core/save';

/**
 * What the tracking station lists (S11): one row per vessel, plus sorting, filtering and the
 * number formatting the list uses. Pure functions of the world state.
 */

export type TrackingStatus = 'Landed' | 'Orbiting' | 'Sub-orbital' | 'Escaping' | 'In flight';

export interface TrackingRow {
  id: string;
  name: string;
  /** Has a command part as its root; everything else is debris. */
  crewed: boolean;
  active: boolean;
  situation: VesselState['situation'];
  status: TrackingStatus;
  bodyId: string;
  bodyName: string;
  /** Altitude above the datum (m). */
  altitude: number;
  /** Apoapsis / periapsis altitudes (m); ap null for an escape trajectory; both null when landed. */
  ap: number | null;
  pe: number | null;
  /** Orbital period (s), null unless on a closed orbit. */
  period: number | null;
  /** Mission elapsed time (s). */
  met: number;
}

export function trackingRow(v: VesselState, state: WorldState, system: StarSystem, catalogue: PartCatalogue): TrackingRow {
  const body = system.bodies[v.parentBodyId];
  const altitude = altitudeAt(body, v.pos);
  const base = {
    id: v.id,
    name: v.name,
    crewed: isCrewed(v, catalogue),
    active: v.id === state.activeVesselId,
    situation: v.situation,
    bodyId: body.id,
    bodyName: body.name,
    altitude,
    met: Math.max(0, state.ut - v.launchUt),
  };
  if (v.situation === 'landed') return { ...base, status: 'Landed', ap: null, pe: null, period: null };
  const el = v.situation === 'rails' && v.orbit ? v.orbit : stateToElements({ pos: v.pos, vel: v.vel }, body.mu, state.ut);
  const closed = el.a > 0 && el.e < 1;
  const pe = periapsisRadius(el) - body.radius;
  const ap = closed ? apoapsisRadius(el) - body.radius : null;
  let status: TrackingStatus;
  if (periapsisRadius(el) <= railsFloorRadius(body)) status = v.situation === 'flight' ? 'In flight' : 'Sub-orbital';
  else status = closed ? 'Orbiting' : 'Escaping';
  if (v.situation === 'flight' && status === 'Orbiting' && altitude < (body.atmosphere?.height ?? 0)) status = 'In flight';
  return { ...base, status, ap, pe, period: closed ? orbitPeriod(el, body.mu) : null };
}

export function trackingRows(state: WorldState, system: StarSystem, catalogue: PartCatalogue): TrackingRow[] {
  return state.vessels.filter((v) => system.bodies[v.parentBodyId]).map((v) => trackingRow(v, state, system, catalogue));
}

export type SortKey = 'name' | 'status' | 'body' | 'met';

const seq = (id: string) => Number(id.replace(/\D/g, '')) || 0;

export function sortRows(rows: TrackingRow[], key: SortKey, descending = false): TrackingRow[] {
  const cmp: Record<SortKey, (a: TrackingRow, b: TrackingRow) => number> = {
    name: (a, b) => a.name.localeCompare(b.name, 'en-GB', { numeric: true }),
    status: (a, b) => a.status.localeCompare(b.status),
    body: (a, b) => a.bodyName.localeCompare(b.bodyName),
    met: (a, b) => a.met - b.met,
  };
  const sign = descending ? -1 : 1;
  return [...rows].sort((a, b) => sign * cmp[key](a, b) || seq(a.id) - seq(b.id));
}

export function filterRows(rows: TrackingRow[], opts: { hideDebris: boolean; text?: string }): TrackingRow[] {
  const q = opts.text?.trim().toLowerCase() ?? '';
  return rows.filter((r) => (!opts.hideDebris || r.crewed || r.active) && (!q || r.name.toLowerCase().includes(q) || r.bodyName.toLowerCase().includes(q)));
}

/** 512 m, 12.4 km, 1,204 km, 11.2 Mm. */
export function formatAltitude(m: number): string {
  const a = Math.abs(m);
  const sign = m < 0 ? '−' : '';
  if (a < 10_000) return `${sign}${Math.round(a).toLocaleString('en-GB')} m`;
  if (a < 10_000_000) return `${sign}${(a / 1000).toLocaleString('en-GB', { maximumFractionDigits: a < 100_000 ? 1 : 0 })} km`;
  return `${sign}${(a / 1e6).toLocaleString('en-GB', { maximumFractionDigits: 1 })} Mm`;
}

/** "Ap 92.1 km × Pe 80.3 km", "Pe 80.3 km, escaping", or "Alt 512 m". */
export function formatOrbitSummary(r: TrackingRow): string {
  if (r.situation === 'landed' || r.pe === null) return `Alt ${formatAltitude(r.altitude)}`;
  if (r.status === 'In flight') return `Alt ${formatAltitude(r.altitude)}`;
  if (r.ap === null) return `Pe ${formatAltitude(r.pe)}, escaping`;
  return `Ap ${formatAltitude(r.ap)} × Pe ${formatAltitude(r.pe)}`;
}

const pad2 = (n: number) => String(n).padStart(2, '0');

/** Mission time as "T+ 1d 02:03:04" or "T+ 02:03:04". */
export function formatMet(s: number): string {
  let t = Math.max(0, Math.floor(s));
  const d = Math.floor(t / 86_400);
  t -= d * 86_400;
  const hms = `${pad2(Math.floor(t / 3600))}:${pad2(Math.floor((t % 3600) / 60))}:${pad2(t % 60)}`;
  return d > 0 ? `T+ ${d}d ${hms}` : `T+ ${hms}`;
}

/** Universal time as "Day 3 · 04:12:09" (day 1 starts at ut = 0). */
export function formatClock(ut: number): string {
  let s = Math.max(0, Math.floor(ut));
  const d = Math.floor(s / 86_400);
  s -= d * 86_400;
  return `Day ${d + 1} · ${pad2(Math.floor(s / 3600))}:${pad2(Math.floor((s % 3600) / 60))}:${pad2(s % 60)}`;
}

/** A period as "1h 31m" / "42m 10s" / "3d 04h". */
export function formatPeriod(s: number | null): string {
  if (s === null || !Number.isFinite(s)) return '—';
  const t = Math.round(s);
  const d = Math.floor(t / 86_400);
  const h = Math.floor((t % 86_400) / 3600);
  const m = Math.floor((t % 3600) / 60);
  if (d > 0) return `${d}d ${pad2(h)}h`;
  if (h > 0) return `${h}h ${pad2(m)}m`;
  return `${m}m ${pad2(t % 60)}s`;
}
