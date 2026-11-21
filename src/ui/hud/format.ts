/** Number formatting for the flight HUD. Pure. */

const group = (n: number): string => Math.round(n).toLocaleString('en-GB');

/** Distances: metres below 10 km, then km, then Mm. */
export function formatDistance(m: number | null): string {
  if (m === null || !Number.isFinite(m)) return '—';
  if (Math.abs(m) < 0.05) return '0.0 m';
  const a = Math.abs(m);
  const sign = m < 0 ? '−' : '';
  if (a < 10_000) return `${sign}${a < 100 ? a.toFixed(1) : group(a)} m`;
  if (a < 10_000_000) return `${sign}${(a / 1000).toLocaleString('en-GB', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} km`;
  return `${sign}${(a / 1e6).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Mm`;
}

/** Speeds in m/s with one decimal below 1000. */
export function formatSpeed(v: number): string {
  if (!Number.isFinite(v)) return '—';
  const a = Math.abs(v);
  const sign = v < 0 ? '−' : '';
  return `${sign}${a < 1000 ? a.toFixed(1) : group(a)} m/s`;
}

/** Signed speed with an explicit + for climbing. */
export function formatVerticalSpeed(v: number): string {
  if (!Number.isFinite(v)) return '—';
  if (Math.abs(v) < 0.05) return '0.0 m/s';
  return (v > 0 ? '+' : '') + formatSpeed(v);
}

const pad2 = (n: number): string => String(n).padStart(2, '0');

/** Mission clock: "T+ 00:12:34", or "T+ 3d 02:00:00"; "T− ..." before launch. */
export function formatMissionClock(seconds: number): string {
  const sign = seconds < 0 ? 'T− ' : 'T+ ';
  let s = Math.floor(Math.abs(seconds));
  const d = Math.floor(s / 86_400);
  s -= d * 86_400;
  const h = Math.floor(s / 3600);
  s -= h * 3600;
  const m = Math.floor(s / 60);
  s -= m * 60;
  return `${sign}${d > 0 ? `${d}d ` : ''}${pad2(h)}:${pad2(m)}:${pad2(s)}`;
}

export function formatMass(kg: number): string {
  if (!Number.isFinite(kg)) return '—';
  return kg < 10_000 ? `${group(kg)} kg` : `${(kg / 1000).toFixed(1)} t`;
}

export function formatWarp(rate: number): string {
  return `${rate.toLocaleString('en-GB')}×`;
}
