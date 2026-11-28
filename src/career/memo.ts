import { formatFunds } from './economy';
import type { CareerState, LedgerEntry } from './types';

/**
 * Lines on a flight's money for the post-flight memo (S12): what came in and what went out,
 * from the ledger entries made since the flight was launched.
 */
export function moneyLines(entries: LedgerEntry[]): string[] {
  if (entries.length === 0) return [];
  const sum = (pick: (e: LedgerEntry) => boolean) => entries.filter(pick).reduce((s, e) => s + e.funds, 0);
  const launch = sum((e) => e.kind === 'launch');
  const rewards = sum((e) => e.kind === 'reward' || e.kind === 'advance');
  const recovery = sum((e) => e.kind === 'recovery');
  const other = sum((e) => !['launch', 'reward', 'advance', 'recovery'].includes(e.kind));
  const lines: string[] = [];
  const out = [launch < 0 && `launch ${formatFunds(-launch)}`].filter(Boolean);
  const inn = [rewards > 0 && `contracts ${formatFunds(rewards)}`, recovery > 0 && `recovery refund ${formatFunds(recovery)}`].filter(Boolean);
  if (inn.length > 0) lines.push(`Money in: ${inn.join(', ')}.`);
  if (out.length > 0) lines.push(`Money out: ${out.join(', ')}.`);
  if (other !== 0) lines.push(`Other movements: ${formatFunds(other, true)}.`);
  const net = launch + rewards + recovery + other;
  lines.push(`Net for the flight: ${formatFunds(net, true)}. ${net >= 0 ? 'Finance has been seen smiling.' : 'Finance has filed this under "investment".'}`);
  return lines;
}

/** Science points as a toast or memo figure: "+12 science", "-40 science". */
export function formatScience(points: number, sign = false): string {
  const n = Math.round(points);
  return `${sign && n > 0 ? '+' : n < 0 ? '-' : ''}${Math.abs(n).toLocaleString('en-GB')} science`;
}

/**
 * The science line for the post-flight memo, from the ledger entries about the flight's vessel:
 * readings transmitted or banked, and science paid by contracts it completed. Spending on
 * research is never about a vessel, so it does not appear. Empty when nothing was filed.
 */
export function scienceLines(entries: LedgerEntry[]): string[] {
  const readings = entries.filter((e) => e.kind === 'science' && e.science > 0).reduce((s, e) => s + e.science, 0);
  const contracts = entries.filter((e) => e.kind === 'reward' && e.science > 0).reduce((s, e) => s + e.science, 0);
  if (readings + contracts <= 0) return [];
  const parts = [readings > 0 && `readings ${formatScience(readings)}`, contracts > 0 && `contracts ${formatScience(contracts)}`].filter(Boolean);
  return [`Science filed: ${parts.join(', ')}. Research & Development has acknowledged receipt.`];
}

/** Lines on the career for the hub's standing report. */
export function careerReportLines(career: CareerState): string[] {
  const done = career.contracts.list.filter((c) => c.status === 'completed').length;
  const active = career.contracts.list.filter((c) => c.status === 'active').length;
  const lines = [`Funds on hand: ${formatFunds(career.funds)}. Science on file: ${career.science.toLocaleString('en-GB')}.`];
  lines.push(`Contracts: ${active} active, ${done} completed.${career.counters.allocations > 0 ? ` Bridging allocations received: ${career.counters.allocations}.` : ''}`);
  return lines;
}
