/** Number formatting for the map (distances and speeds come from the HUD's format.ts). Pure. */

const pad2 = (n: number): string => String(n).padStart(2, '0');

/** A span of time: "42 s", "12m 05s", "3h 02m 10s", "4d 03h 12m". Negative spans get a minus. */
export function formatDuration(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds)) return '—';
  const sign = seconds < 0 ? '−' : '';
  const a = Math.abs(seconds);
  if (a < 60) return `${sign}${a < 10 ? a.toFixed(1) : Math.floor(a)} s`;
  let s = Math.floor(a);
  const d = Math.floor(s / 86_400);
  s -= d * 86_400;
  const h = Math.floor(s / 3600);
  s -= h * 3600;
  const m = Math.floor(s / 60);
  s -= m * 60;
  if (d > 0) return `${sign}${d}d ${pad2(h)}h ${pad2(m)}m`;
  if (h > 0) return `${sign}${h}h ${pad2(m)}m ${pad2(s)}s`;
  return `${sign}${m}m ${pad2(s)}s`;
}

/** Universal time as "Day 3 · 04:12:09" (day 1 starts at ut = 0; 24-hour days). */
export function formatUt(ut: number): string {
  let s = Math.max(0, Math.floor(ut));
  const d = Math.floor(s / 86_400);
  s -= d * 86_400;
  const h = Math.floor(s / 3600);
  s -= h * 3600;
  const m = Math.floor(s / 60);
  s -= m * 60;
  return `Day ${d + 1} · ${pad2(h)}:${pad2(m)}:${pad2(s)}`;
}

/** Eccentricity to four places. */
export function formatEccentricity(e: number | null): string {
  if (e === null || !Number.isFinite(e)) return '—';
  return e.toFixed(4);
}
