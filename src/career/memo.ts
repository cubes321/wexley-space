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

/** Lines on the career for the hub's standing report. */
export function careerReportLines(career: CareerState): string[] {
  const done = career.contracts.list.filter((c) => c.status === 'completed').length;
  const active = career.contracts.list.filter((c) => c.status === 'active').length;
  const lines = [`Funds on hand: ${formatFunds(career.funds)}. Science on file: ${career.science.toLocaleString('en-GB')}.`];
  lines.push(`Contracts: ${active} active, ${done} completed.${career.counters.allocations > 0 ? ` Bridging allocations received: ${career.counters.allocations}.` : ''}`);
  return lines;
}
