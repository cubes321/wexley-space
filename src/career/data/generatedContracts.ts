import { makeRng } from '../../core/math/rng';
import type { BodyId } from '../../core/types';
import type { ContractCondition, ContractDef, ContractEntry } from '../contracts';
import type { CareerState } from '../types';
import { ASCENT_DV, DV_REACH, GEN_BODIES, GENERATOR_OPENS, INTERPLANETARY_OPENS, MILESTONE_PROOF, type GenBody, type GenRegion } from './generatedBodies';
import { GEN_TEXT, formatDays, formatKm, formatKmRange, formatTonnes, type GenTemplateId } from './generatedText';

/**
 * The contract generator (S16, Wave 4b): a steady supply of repeatable contracts that suit what
 * the programme can currently do. Called from `refreshOffers` and the timed refresh in
 * `observeContracts` (`contracts.ts`); deterministic (all randomness from `counters.seed`, ids
 * from `counters.contractSeq`, both advanced only when an offer is made).
 *
 * - **Eligibility.** Nothing until the first orbit (`GENERATOR_OPENS`); nothing beyond Brindle's
 *   moons until Brindle has been escaped (`INTERPLANETARY_OPENS`), and nothing in the outer system
 *   (Cinder, Bombast and its moons, Hush) before a first planet (Veil, Ochre, Grist). At each body, work up to one
 *   stage beyond what completed contracts prove (sphere of influence, orbit, landing, round
 *   trip), and no more than `DV_REACH` km/s beyond the hardest thing done so far.
 * - **Bias.** The frontier (one stage beyond) weighs three times as much as old ground;
 *   anything far below the programme's reach weighs less than half.
 * - **Money.** `contractValue`: a share of what an equivalent milestone pays, from the delta-v
 *   (pad to target) on the milestone ladder's own curve. 20% advance, 80% on completion, 30%
 *   penalty if a deadline is missed (so signing and failing never makes money).
 * - **Supply.** At most `GEN_OFFER_CAP` generated offers at once, never two with the same key on
 *   the board (offered or active): the template and body, and for work around Brindle a variant
 *   (low or high orbit, low or high drill), so the early board (Brindle and two moon flybys)
 *   has eight distinct slots for its five places. Offers are withdrawn after a while.
 */

export const GEN_OFFER_CAP = 5;
/** Game seconds between timed refreshes of the board. */
export const GEN_REFRESH_INTERVAL = 86_400;
/** At most this many new offers per timed refresh (a completion tops the board right up). */
export const GEN_PER_TICK = 2;
const DAY = 86_400;

/** The generator's notes on a contract it made, kept in the contract's terms. */
export interface GenMeta {
  template: GenTemplateId;
  body: BodyId;
  /** The stage at `body` that completing it proves (-1: none). */
  stage: number;
  /** Delta-v beyond low Brindle orbit (km/s) it needs: completing it proves this much. */
  dv: number;
  /** Two generated contracts with the same key are near-duplicates: never on the board together. */
  key: string;
  /** Which memo variant (so the board does not repeat itself). */
  text: number;
}

// --- Rewards -------------------------------------------------------------------------------------

/** Generated contracts pay this share of an equivalent milestone. */
export const GEN_SHARE = 0.45;
/** What the milestone ladder pays for a first orbit (advance + reward), the curve's anchor. */
export const LADDER_ORBIT_VALUE = 25_000;
/**
 * The milestone ladder's own curve: value grows with (delta-v from the pad / ascent)^2.6. Fitted
 * to the ladder: orbit 25,000, Pip flyby 38,000, Pip landing 75,000, Pip round trip 100,000.
 */
export const LADDER_EXPONENT = 2.6;
/** Interplanetary work takes months and waits for windows: pay more for the same delta-v. */
export const REGION_MULT: Record<GenRegion, number> = { home: 1, moon: 1, planet: 2, far: 2.4 };
/** Coming home and being recovered is worth a little extra. */
export const TEMPLATE_MULT: Record<GenTemplateId, number> = { flyby: 1, orbit: 1, station: 1, delivery: 1, 'return-orbit': 1.15, 'return-land': 1.2, drill: 1 };
export const ADVANCE_SHARE = 0.2;
export const PENALTY_SHARE = 0.3;
/** Share of contracts with no deadline (and so no penalty). */
export const NO_DEADLINE_CHANCE = 0.3;

const round100 = (x: number) => Math.max(100, Math.round(x / 100) * 100);

/**
 * The total value (advance + reward, credits) of a generated contract needing `dv` km/s beyond
 * low Brindle orbit, in `region`, with a template-specific multiplier `extra` (hold time,
 * mass, closeness). Monotonic in each argument.
 */
export function contractValue(template: Exclude<GenTemplateId, 'drill'>, dv: number, region: GenRegion, extra = 1): number {
  return GEN_SHARE * LADDER_ORBIT_VALUE * ((ASCENT_DV + dv) / ASCENT_DV) ** LADDER_EXPONENT * REGION_MULT[region] * TEMPLATE_MULT[template] * extra;
}

/** Precision drills: a short hop, so their own scale. Higher and closer pays more. */
export const DRILL_PRECISION: Record<number, number> = { 2_000: 1.6, 5_000: 1.4, 10_000: 1.2, 25_000: 1 };
export function drillValue(altitudeKm: number, withinM: number): number {
  const precision = DRILL_PRECISION[withinM] ?? 1 + Math.max(0, (25_000 - withinM) / 25_000) * 0.6;
  return (2_000 + 70 * altitudeKm) * precision;
}

/** Hold-time multiplier for station-keeping: 6% a day, at most double. */
export const holdMult = (days: number) => Math.min(2, 1 + 0.06 * days);
/** Mass multiplier for surface deliveries (tonnes). */
export const massMult = (tonnes: number) => 0.85 + 0.15 * tonnes;
/** Closeness multiplier for flybys: `ratio` is the altitude limit over the body's low orbit. */
export const closeMult = (ratio: number) => 1 + 0.15 * Math.max(0, (12 - ratio) / 10);

/** Split a value into terms: advance, reward and (with a deadline) penalty. */
export function terms(value: number, hasDeadline: boolean): { advance: number; reward: number; penalty?: number } {
  return {
    advance: round100(value * ADVANCE_SHARE),
    reward: round100(value * (1 - ADVANCE_SHARE)),
    ...(hasDeadline ? { penalty: round100(value * PENALTY_SHARE) } : {}),
  };
}

// --- What the programme has shown it can do ----------------------------------------------------------

export interface Capability {
  /** The generated board is open (the first orbit is done). */
  open: boolean;
  /** Bodies beyond Brindle's sphere of influence are open. */
  interplanetary: boolean;
  /** The hardest delta-v beyond low Brindle orbit proven so far (km/s). */
  reach: number;
  /** Highest stage proven at each body (absent: none). */
  proven: Partial<Record<BodyId, number>>;
}

/** Read the programme's capability from its completed contracts (milestones and generated). */
export function capability(career: CareerState): Capability {
  const cap: Capability = { open: false, interplanetary: false, reach: 0, proven: {} };
  const prove = (body: BodyId, stage: number, dv: number) => {
    if (stage >= 0) cap.proven[body] = Math.max(cap.proven[body] ?? -1, stage);
    cap.reach = Math.max(cap.reach, dv);
  };
  for (const c of career.contracts.list) {
    if (c.status !== 'completed') continue;
    if (c.def.kind === 'milestone') {
      if (c.id === GENERATOR_OPENS) cap.open = true;
      if (c.id === INTERPLANETARY_OPENS) cap.interplanetary = true;
      const p = MILESTONE_PROOF[c.id];
      if (p) prove(p.body, p.stage, p.dv);
    } else if (c.def.gen) {
      prove(c.def.gen.body, c.def.gen.stage, c.def.gen.dv);
    }
  }
  return cap;
}

// --- Candidates ---------------------------------------------------------------------------------------

export type GenVariant = 'low' | 'high';

/** The board's duplicate key for a slot: template, body and variant. */
export const slotKey = (s: Pick<GenSlot, 'template' | 'variant'> & { body: { id: BodyId } }): string =>
  `${s.template}:${s.body.id}${s.variant ? `:${s.variant}` : ''}`;

/** Relative weights of the templates, before the frontier bias. */
export const TEMPLATE_WEIGHT: Record<GenTemplateId, number> = { flyby: 1, orbit: 1.2, station: 0.8, delivery: 1, 'return-orbit': 0.8, 'return-land': 0.8, drill: 0.9 };

export interface GenSlot {
  template: GenTemplateId;
  body: GenBody;
  /** Work around the home world comes low or high (orbit window, drill altitude); its own key. */
  variant?: GenVariant;
  /** Stage proven by completing it (-1: none). */
  stage: number;
  /** Base delta-v beyond low Brindle orbit (km/s), before the roll. */
  dv: number;
  weight: number;
}

/**
 * The frontier bias: a new stage at a body weighs 3, work near the hardest thing done 2, old
 * ground 1, and anything 1.5 km/s or more below the programme's reach 0.4. Whatever reaches
 * beyond what has been proven by more than 0.4 km/s fades by e^-1 every half km/s, so "one step beyond" means the
 * nearest step, not every body in range at once.
 */
export function frontierWeight(stage: number, proven: number, dv: number, reach: number): number {
  const base = stage > proven ? 3 : dv >= reach - 0.4 ? 2 : dv < reach - 1.5 ? 0.4 : 1;
  return base * Math.exp(-Math.max(0, dv - reach - 0.4) / 0.5);
}

/** Every template and body the programme may be offered now, with its weight. */
export function eligibleSlots(cap: Capability): GenSlot[] {
  if (!cap.open) return [];
  const out: GenSlot[] = [];
  const add = (template: GenTemplateId, body: GenBody, stage: number, dv: number, variant?: GenVariant) => {
    if (dv > cap.reach + DV_REACH) return;
    // A template offered in two variants shares its weight between them.
    const weight = (TEMPLATE_WEIGHT[template] * frontierWeight(stage, cap.proven[body.id] ?? -1, dv, cap.reach)) / (variant ? 2 : 1);
    out.push({ template, body, stage, dv, weight, ...(variant ? { variant } : {}) });
  };
  for (const b of GEN_BODIES) {
    const p = cap.proven[b.id] ?? -1;
    if (b.region === 'home') {
      for (const variant of ['low', 'high'] as const) {
        add('orbit', b, 1, 0, variant);
        add('station', b, 1, 0, variant);
        add('drill', b, -1, 0, variant);
      }
      if (p >= 3) add('return-orbit', b, 3, 0.1); // once "Return on Investment" is done
      continue;
    }
    if (b.region !== 'moon' && !cap.interplanetary) continue;
    // The outer system is the step after a first planet.
    if (b.region === 'far' && !GEN_BODIES.some((x) => x.region === 'planet' && (cap.proven[x.id] ?? -1) >= 0)) continue;
    add('flyby', b, 0, b.transfer);
    if (p >= 0) add('orbit', b, 1, b.toOrbit);
    if (p >= 1) add('station', b, 1, b.toOrbit);
    if (p >= 1 && b.land !== undefined) add('delivery', b, 2, b.land);
    if (p >= 1) add('return-orbit', b, 1, b.toOrbit + b.capture);
    if (p >= 2 && b.land !== undefined && !b.noReturnFromSurface) add('return-land', b, 3, b.land + (b.land - b.toOrbit) + b.capture);
  }
  return out;
}

// --- Rolling one contract -------------------------------------------------------------------------------

type Rng = () => number;
const pick = <T>(rng: Rng, xs: readonly T[]): T => xs[Math.min(xs.length - 1, Math.floor(rng() * xs.length))];

/** Round a window edge (km) to a tidy figure: whole km, then 5 and 10 km steps higher up. */
function tidy(km: number, dir: 'down' | 'up'): number {
  const step = km < 20 ? 1 : km < 200 ? 5 : km < 2_000 ? 10 : 50;
  return (dir === 'down' ? Math.floor(km / step) : Math.ceil(km / step)) * step;
}

/**
 * Delta-v (km/s) from a low circular orbit of `b` to an orbit with these apsides (km), two
 * burns: raise the apoapsis, then the periapsis.
 */
export function windowDv(b: GenBody, peKm: number, apKm: number): number {
  const r0 = (b.radius + b.lowOrbit) * 1e3;
  const rp = (b.radius + Math.max(b.lowOrbit, peKm)) * 1e3;
  const ra = (b.radius + Math.max(peKm, apKm)) * 1e3;
  const v = (r: number, a: number) => Math.sqrt(b.mu * (2 / r - 1 / a));
  const burn1 = v(r0, (r0 + ra) / 2) - Math.sqrt(b.mu / r0);
  const burn2 = v(ra, (rp + ra) / 2) - v(ra, (r0 + ra) / 2);
  return (Math.abs(burn1) + Math.abs(burn2)) / 1000;
}

interface OrbitRoll {
  peMin: number;
  peMax: number;
  apMin: number;
  apMax: number;
  extraDv: number;
}

/**
 * An orbit window at `b` (altitudes in km): tolerance `widen` of the target, never below low orbit.
 * A variant keeps the target periapsis in the lower or upper half of the usual range.
 */
function rollOrbit(b: GenBody, rng: Rng, widen: number, variant?: GenVariant): OrbitRoll {
  const lo = b.lowOrbit;
  const hi = Math.min(0.25 * b.soi, 3 * b.radius);
  const [from, to] = [lo * 1.2, hi * 0.4];
  const mid = (from + to) / 2;
  const [a, z] = variant === 'low' ? [from, mid] : variant === 'high' ? [mid, to] : [from, to];
  const peT = a + rng() * (z - a);
  const apT = rng() < 0.5 ? peT * (1 + 0.2 * rng()) : peT + rng() * (hi - peT);
  const minHalf = Math.max(2, 0.2 * lo);
  const half = (t: number) => Math.max(widen * t, minHalf);
  const peMin = Math.max(lo, tidy(peT - half(peT), 'down'));
  const peMax = tidy(peT + half(peT), 'up');
  const apMin = Math.max(peMin, tidy(apT - half(apT), 'down'));
  const apMax = Math.max(apMin + 1, tidy(apT + half(apT), 'up'));
  return { peMin, peMax, apMin, apMax, extraDv: windowDv(b, peT, apT) };
}

const HOLD_DAYS: Record<GenRegion, number[]> = { home: [2, 3, 5, 7, 10], moon: [3, 5, 8, 12], planet: [5, 10, 20, 30], far: [5, 10, 20] };
const DELIVERY_TONNES: Record<GenRegion, number[]> = { home: [], moon: [1, 1.5, 2, 3, 4], planet: [1, 1.5, 2, 3], far: [1, 1.5, 2] };
const FLYBY_RATIO = [2, 3, 5, 8, 12];
const DRILL_KM = [15, 25, 40, 60, 80, 100];
const DRILL_KM_BY: Record<GenVariant, number[]> = { low: [15, 25, 40], high: [60, 80, 100] };
const DRILL_WITHIN = [2_000, 5_000, 10_000, 25_000];
/** How long an offer stays on the board unsigned (days). */
const OFFER_DAYS: Record<GenRegion, number> = { home: 20, moon: 20, planet: 60, far: 60 };

/** Deadline in days (rounded up to 5): ten days, plus half again the trip (windows included), plus any hold. */
export function deadlineDays(b: GenBody, legs: number, holdDays = 0): number {
  const trip = b.region === 'home' ? 0 : b.region === 'moon' ? b.travel * legs : (b.windowDays + b.travel) * legs;
  return Math.ceil((10 + 1.5 * trip + 1.5 * holdDays) / 5) * 5;
}

/** Make one contract from a slot. Pure given `rng`; `seq` names it. */
export function rollContract(slot: GenSlot, rng: Rng, seq: number, usedText: ReadonlySet<number>): { def: ContractDef; offerDays: number } {
  const b = slot.body;
  const fill: Record<string, string> = { body: b.name, n: String(seq) };
  let conditions: ContractCondition[];
  let sequence = false;
  let dv = slot.dv;
  let value: number;
  let legs = 1;
  let hold = 0;
  switch (slot.template) {
    case 'flyby': {
      const ratio = pick(rng, FLYBY_RATIO);
      const maxAlt = tidy(b.lowOrbit * ratio, 'up') * 1e3;
      conditions = [
        { kind: 'soi', body: b.id },
        { kind: 'closeApproach', body: b.id, maxAlt },
      ];
      sequence = true;
      fill.alt = formatKm(maxAlt);
      value = contractValue('flyby', dv, b.region, closeMult(ratio));
      break;
    }
    case 'orbit':
    case 'station': {
      const station = slot.template === 'station';
      const o = rollOrbit(b, rng, station ? 0.15 : 0.1, slot.variant);
      dv += o.extraDv;
      if (station) hold = pick(rng, HOLD_DAYS[b.region]);
      conditions = [{ kind: 'orbitWindow', body: b.id, peMin: o.peMin * 1e3, peMax: o.peMax * 1e3, apMin: o.apMin * 1e3, apMax: o.apMax * 1e3, ...(station ? { hold: hold * DAY } : {}) }];
      fill.pe = formatKmRange(o.peMin * 1e3, o.peMax * 1e3);
      fill.ap = formatKmRange(o.apMin * 1e3, o.apMax * 1e3);
      fill.days = formatDays(hold * DAY);
      value = contractValue(slot.template, dv, b.region, station ? holdMult(hold) : 1);
      break;
    }
    case 'delivery': {
      const t = pick(rng, DELIVERY_TONNES[b.region]);
      // Arrive, then land: a lander already parked there cannot hop to deliver.
      conditions = [
        { kind: 'soi', body: b.id },
        { kind: 'landed', body: b.id, minMass: t * 1000 },
      ];
      sequence = true;
      fill.mass = formatTonnes(t * 1000);
      value = contractValue('delivery', dv, b.region, massMult(t));
      break;
    }
    case 'return-orbit':
    case 'return-land': {
      conditions = [slot.template === 'return-orbit' ? { kind: 'orbit', body: b.id } : { kind: 'landed', body: b.id }, { kind: 'recovered' }];
      sequence = true;
      legs = 2;
      value = contractValue(slot.template, dv, b.region);
      break;
    }
    case 'drill': {
      const km = pick(rng, slot.variant ? DRILL_KM_BY[slot.variant] : DRILL_KM);
      const within = pick(rng, DRILL_WITHIN);
      conditions = [
        { kind: 'altitude', body: b.id, min: km * 1e3 },
        { kind: 'recovered', within },
      ];
      sequence = true;
      fill.alt = formatKm(km * 1e3);
      fill.dist = formatKm(within);
      value = drillValue(km, within);
      break;
    }
  }
  const texts = GEN_TEXT[slot.template];
  const free = texts.map((_, i) => i).filter((i) => !usedText.has(i));
  const textIndex = pick(rng, free.length > 0 ? free : texts.map((_, i) => i));
  const text = texts[textIndex];
  const subst = (s: string) => s.replace(/\{(\w+)\}/g, (m, k: string) => fill[k] ?? m);
  const hasDeadline = rng() >= NO_DEADLINE_CHANCE;
  const id = `g-${seq}`;
  const def: ContractDef = {
    id,
    kind: 'generated',
    title: subst(text.title),
    memo: subst(text.memo),
    from: text.from,
    ...terms(value, hasDeadline),
    ...(hasDeadline ? { deadline: deadlineDays(b, legs, hold) * DAY } : {}),
    conditions,
    ...(sequence ? { sequence: true } : {}),
    gen: { template: slot.template, body: b.id, stage: slot.stage, dv: Math.round(dv * 100) / 100, key: slotKey(slot), text: textIndex },
  };
  return { def, offerDays: OFFER_DAYS[b.region] };
}

// --- The board ----------------------------------------------------------------------------------------

const onBoard = (c: ContractEntry) => c.def.kind === 'generated' && (c.status === 'offered' || c.status === 'active');

/**
 * Tidy the generated part of the board: drop declined or abandoned generated contracts and
 * offers past their expiry. Completed and failed ones stay on the books. Changes `career`.
 */
export function pruneGenerated(career: CareerState, ut: number): void {
  career.contracts.list = career.contracts.list.filter(
    (c) => c.def.kind !== 'generated' || !(c.status === 'declined' || (c.status === 'offered' && c.expiresUt !== undefined && ut >= c.expiresUt)),
  );
}

/**
 * Add up to `limit` generated offers (and never more than `GEN_OFFER_CAP` on offer at once).
 * Advances `counters.seed` and `counters.contractSeq` once per offer made. Changes `career`.
 * Returns the new entries (already on the list).
 */
export function topUpGenerated(career: CareerState, ut: number, limit = GEN_OFFER_CAP): ContractEntry[] {
  const made: ContractEntry[] = [];
  const cap = capability(career);
  if (!cap.open) return made;
  const slots = eligibleSlots(cap);
  while (made.length < limit) {
    const board = career.contracts.list.filter(onBoard);
    if (board.filter((c) => c.status === 'offered').length >= GEN_OFFER_CAP) break;
    const keys = new Set(board.map((c) => c.def.gen?.key));
    // A contract from before the variants (key without one) blocks both of its variants.
    const open = slots.filter((s) => !keys.has(slotKey(s)) && !keys.has(slotKey({ ...s, variant: undefined })));
    if (open.length === 0) break;
    const rng = makeRng(career.counters.seed);
    const total = open.reduce((t, s) => t + s.weight, 0);
    let r = rng() * total;
    let slot = open[open.length - 1];
    for (const s of open) {
      r -= s.weight;
      if (r < 0) {
        slot = s;
        break;
      }
    }
    const used = new Set(board.filter((c) => c.def.gen?.template === slot.template).map((c) => c.def.gen!.text));
    const seq = career.counters.contractSeq++;
    const { def, offerDays } = rollContract(slot, rng, seq, used);
    career.counters.seed = Math.floor(rng() * 4_294_967_296) >>> 0;
    const entry: ContractEntry = {
      id: def.id,
      def,
      status: 'offered',
      offeredUt: ut,
      expiresUt: ut + offerDays * DAY,
      progress: def.conditions.map(() => ({ done: false })),
      ...(def.sequence ? { vessels: [] } : {}),
    };
    career.contracts.list.push(entry);
    made.push(entry);
  }
  return made;
}
