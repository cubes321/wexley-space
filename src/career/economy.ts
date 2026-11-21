import type { Blueprint, PartCatalogue, PartDef, Propellant, Resources, VesselId, VesselState, WorldState } from '../core/types';
import { surfaceAngleAt } from '../core/bodies/surface';
import { wrapAngle } from '../core/math/vec2';
import { STARTER_ROCKET } from '../data/starterRocket';
import { PART_PRICES, PROPELLANT_PRICE } from './data/prices';
import type { CareerContext, CareerNotice, CareerState, LedgerEntry } from './types';

/**
 * The economy (S12): prices, the launch charge, the recovery refund, ledger transactions and the
 * bridging allocation. Pure functions over plain data; the ones that change a career say so and
 * change only the career passed in.
 *
 * Money is whole credits. Every transaction is rounded once, where it happens, so totals can be
 * checked by hand.
 */

/** Funds a new career starts with: two Intern Ones (19,900 each) and change. */
export const STARTING_FUNDS = 45_000;
/** Ledger entries kept (oldest dropped first). */
export const LEDGER_LIMIT = 60;

/** The economy's own slice of the career: what each flight in progress cost. */
export interface EconomyState {
  /** Vessels launched in this career that have not yet been recovered or lost. */
  flights: FlightAccount[];
}

export interface FlightAccount {
  vesselId: VesselId;
  name: string;
  /** What was charged at launch (credits). */
  cost: number;
  /** Game time of the launch. */
  ut: number;
}

export function newEconomyState(): EconomyState {
  return { flights: [] };
}

export function readEconomyState(raw: unknown): EconomyState {
  const r = raw as { flights?: unknown } | null;
  const flights = Array.isArray(r?.flights) ? r.flights : [];
  return {
    flights: flights
      .filter((f): f is FlightAccount => !!f && typeof f.vesselId === 'string' && Number.isFinite(f.cost) && Number.isFinite(f.ut))
      .map((f) => ({ vesselId: f.vesselId, name: String(f.name ?? f.vesselId), cost: Math.round(f.cost), ut: f.ut })),
  };
}

// --- Prices --------------------------------------------------------------------------------------

/** The hardware price of a part (without propellant), or undefined if it has none. */
export function hardwarePrice(defId: string): number | undefined {
  return PART_PRICES[defId];
}

/** Value of some propellant (credits, not rounded). */
export function propellantValue(resources: Resources): number {
  let v = 0;
  for (const k of Object.keys(resources) as Propellant[]) v += (resources[k] ?? 0) * (PROPELLANT_PRICE[k] ?? 0);
  return v;
}

/** What a part costs off the shelf: hardware plus full propellant (whole credits). */
export function partPrice(def: PartDef): number {
  return Math.round((PART_PRICES[def.id] ?? 0) + propellantValue(def.resources));
}

/** What a rocket costs on the pad (whole credits). */
export function blueprintCost(bp: Blueprint, catalogue: PartCatalogue): number {
  let total = 0;
  for (const p of bp.parts) {
    const def = catalogue[p.defId];
    if (def) total += partPrice(def);
  }
  return total;
}

/** What some parts are worth as they stand: hardware plus the propellant left in them (not rounded). */
export function partsValue(parts: { defId: string; resources: Resources }[]): number {
  let v = 0;
  for (const p of parts) v += (PART_PRICES[p.defId] ?? 0) + propellantValue(p.resources);
  return v;
}

// --- Recovery ------------------------------------------------------------------------------------

/**
 * Share of a recovered vessel's value that is refunded, by distance from the launch site along
 * the surface. Banded so a player (and a test) can work it out by hand. Always below 1, so
 * launching and recovering at once never makes money.
 */
export const RECOVERY_BANDS: { upTo: number; fraction: number; label: string }[] = [
  { upTo: 2_000, fraction: 0.95, label: 'at the launch site' },
  { upTo: 25_000, fraction: 0.9, label: 'on the range' },
  { upTo: 150_000, fraction: 0.8, label: 'down-range' },
  { upTo: 600_000, fraction: 0.65, label: 'regional' },
  { upTo: 1_500_000, fraction: 0.5, label: 'far-flung' },
  { upTo: Infinity, fraction: 0.35, label: 'the far side of the world' },
];

export function recoveryBand(distance: number): { fraction: number; label: string } {
  return RECOVERY_BANDS.find((b) => distance <= b.upTo) ?? RECOVERY_BANDS[RECOVERY_BANDS.length - 1];
}

export interface RecoveryEstimate {
  /** Hardware plus remaining propellant of what came back (credits). */
  value: number;
  /** Distance from the launch site along the surface (m). */
  distance: number;
  fraction: number;
  label: string;
  /** What recovery pays (whole credits). */
  refund: number;
}

/** Distance (m) along the home world's surface from the launch site to a vessel there. */
export function distanceFromLaunchSite(v: VesselState, ctx: CareerContext, ut: number): number {
  const site = ctx.system.launchSite;
  const body = ctx.system.bodies[site.bodyId];
  const angle = v.landedSurfaceAngle ?? surfaceAngleAt(body, v.pos, ut);
  return Math.abs(wrapAngle(angle - site.surfaceAngle)) * body.radius;
}

/** What recovering this vessel (landed on the home world) would pay. */
export function recoveryEstimate(v: VesselState, ctx: CareerContext, ut: number): RecoveryEstimate {
  const value = partsValue(v.parts);
  const distance = distanceFromLaunchSite(v, ctx, ut);
  const band = recoveryBand(distance);
  return { value, distance, fraction: band.fraction, label: band.label, refund: Math.round(value * band.fraction) };
}

// --- Transactions --------------------------------------------------------------------------------

/**
 * Record a movement of money and/or science: change the balances (rounded to whole units) and
 * append to the ledger. Changes `career`. Returns the entry.
 */
export function transact(career: CareerState, entry: Omit<LedgerEntry, 'seq'>): LedgerEntry {
  const e: LedgerEntry = { ...entry, funds: Math.round(entry.funds), science: Math.round(entry.science), seq: career.counters.ledgerSeq++ };
  career.funds += e.funds;
  career.science += e.science;
  career.ledger.push(e);
  if (career.ledger.length > LEDGER_LIMIT) career.ledger.splice(0, career.ledger.length - LEDGER_LIMIT);
  return e;
}

/** Charge a launch: changes `career`. The caller has checked it is affordable. */
export function chargeLaunch(career: CareerState, vesselId: VesselId, name: string, cost: number, ut: number): CareerNotice[] {
  transact(career, { ut, kind: 'launch', funds: -cost, science: 0, text: `Launch of ${name}`, vesselId });
  career.economy.flights = career.economy.flights.filter((f) => f.vesselId !== vesselId);
  career.economy.flights.push({ vesselId, name, cost: Math.round(cost), ut });
  return [{ kind: 'charge', text: `${name} charged to the programme.`, funds: -cost, vesselId }];
}

/** Pay the recovery refund for a vessel: changes `career`. */
export function payRecovery(career: CareerState, v: VesselState, ctx: CareerContext, ut: number): CareerNotice[] {
  const est = recoveryEstimate(v, ctx, ut);
  career.economy.flights = career.economy.flights.filter((f) => f.vesselId !== v.id);
  if (est.refund <= 0) return [];
  transact(career, { ut, kind: 'recovery', funds: est.refund, science: 0, text: `Recovery of ${v.name} (${est.label}, ${Math.round(est.fraction * 100)}%)`, vesselId: v.id });
  return [{ kind: 'payment', text: `Recovery refund for ${v.name} (${est.label}, ${Math.round(est.fraction * 100)}%).`, funds: est.refund, vesselId: v.id }];
}

/** Forget a lost vessel's flight account: changes `career`. The money is already spent. */
export function writeOffFlight(career: CareerState, vesselId: VesselId): void {
  career.economy.flights = career.economy.flights.filter((f) => f.vesselId !== vesselId);
}

// --- The bridging allocation ---------------------------------------------------------------------

/**
 * The cheapest rocket that can do anything: the cheapest command part, liquid engine and liquid
 * tank the player is allowed to buy. Below this the programme is stuck, so the board steps in.
 */
export function cheapestUsefulRocket(ctx: CareerContext, isUnlocked: (defId: string) => boolean): number {
  const cheapest = (pick: (d: PartDef) => boolean): number => {
    let best = Infinity;
    for (const d of Object.values(ctx.catalogue)) if (pick(d) && isUnlocked(d.id) && PART_PRICES[d.id] !== undefined) best = Math.min(best, partPrice(d));
    return Number.isFinite(best) ? best : 0;
  };
  return (
    cheapest((d) => d.category === 'command') +
    cheapest((d) => !!d.engine && d.engine.propellant === 'liquid') +
    cheapest((d) => (d.resources.liquid ?? 0) > 0)
  );
}

/** What the bridging allocation tops funds up to: the price of the reference rocket, rounded up to 1,000. */
export function bridgingTarget(catalogue: PartCatalogue): number {
  return Math.ceil(blueprintCost(STARTER_ROCKET, catalogue) / 1000) * 1000;
}

const ALLOCATION_MEMOS = [
  'The board has approved a one-off bridging allocation. It asks that the word "one-off" be read carefully.',
  'A second bridging allocation has been approved. Finance has started a spreadsheet about you.',
  'Another bridging allocation has been approved, with a strongly worded cover letter.',
  'Bridging allocation approved. The board no longer asks questions; it simply sighs.',
];

/**
 * What could be recovered for money right now: the refunds of every vessel standing on the home
 * world (a rocket left on the pad, a capsule that came down). Vessels in orbit or elsewhere do
 * not count: getting them back takes a flight.
 */
export function recoverableValue(state: WorldState, ctx: CareerContext): number {
  const home = ctx.system.launchSite.bodyId;
  let total = 0;
  for (const v of state.vessels) if (v.situation === 'landed' && v.parentBodyId === home) total += recoveryEstimate(v, ctx, state.ut).refund;
  return total;
}

/**
 * If funds, plus whatever could be recovered right now (`recoverable`), cannot cover the
 * cheapest useful rocket, top funds up to the bridging target and say so. Changes `career`. Call
 * it only when nothing is being flown (the hub, the tracking station), so it never fires
 * straight after an expensive launch; and pass `recoverableValue(...)` so that a rocket parked
 * on the pad cannot be recovered for a profit on top of the allocation.
 */
export function bridgeIfBroke(career: CareerState, ctx: CareerContext, ut: number, isUnlocked: (defId: string) => boolean, recoverable = 0): CareerNotice[] {
  if (career.funds + recoverable >= cheapestUsefulRocket(ctx, isUnlocked)) return [];
  const amount = bridgingTarget(ctx.catalogue) - career.funds;
  if (amount <= 0) return [];
  const memo = ALLOCATION_MEMOS[Math.min(career.counters.allocations, ALLOCATION_MEMOS.length - 1)];
  career.counters.allocations++;
  transact(career, { ut, kind: 'allocation', funds: amount, science: 0, text: 'Bridging allocation from the board' });
  return [{ kind: 'allocation', text: memo, funds: amount }];
}

// --- Formatting ----------------------------------------------------------------------------------

/** "§12,400" / "-§3,000" (the sign only when negative, unless `signed`). */
export function formatFunds(n: number, signed = false): string {
  const r = Math.round(n);
  const body = `§${Math.abs(r).toLocaleString('en-GB')}`;
  return r < 0 ? `−${body}` : signed && r > 0 ? `+${body}` : body;
}
