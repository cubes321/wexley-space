import { describe, expect, it } from 'vitest';
import type { VesselState } from '../core/types';
import { vesselFromBlueprint } from '../core/vessel/fromBlueprint';
import { createWorld } from '../core/world';
import { PART_CATALOGUE } from '../data/parts';
import { STARTER_ROCKET } from '../data/starterRocket';
import { HALDEN_SYSTEM } from '../data/system';
import { PART_PRICES, PROPELLANT_PRICE } from './data/prices';
import {
  blueprintCost,
  bridgeIfBroke,
  bridgingTarget,
  cheapestUsefulRocket,
  formatFunds,
  LEDGER_LIMIT,
  partPrice,
  partsValue,
  recoveryBand,
  recoveryEstimate,
  RECOVERY_BANDS,
  STARTING_FUNDS,
  transact,
} from './economy';
import { checkLaunch, launched, newCareer, observe, recovered } from './index';

const ctx = { system: HALDEN_SYSTEM, catalogue: PART_CATALOGUE };
const all = () => true;

describe('part prices', () => {
  it('every part in the catalogue has a price, and every price is for a real part', () => {
    const missing = Object.keys(PART_CATALOGUE).filter((id) => PART_PRICES[id] === undefined);
    expect(missing, 'parts with no price in src/career/data/prices.ts').toEqual([]);
    expect(Object.keys(PART_PRICES).filter((id) => !PART_CATALOGUE[id])).toEqual([]);
    for (const p of Object.values(PART_PRICES)) expect(p).toBeGreaterThan(0);
  });

  it('a part costs its hardware plus a full load of propellant', () => {
    expect(partPrice(PART_CATALOGUE['tank-s-2000'])).toBe(800 + 2000 * PROPELLANT_PRICE.liquid);
    expect(partPrice(PART_CATALOGUE['pod-s'])).toBe(5_000);
    expect(partPrice(PART_CATALOGUE['booster-s-solid'])).toBe(Math.round(900 + 4500 * PROPELLANT_PRICE.solid));
  });

  it('Intern One costs 19,900 on the pad (hand-checked: 5,000 + 900 + 4 × 1,500 + 2 × 3,500 + 500 + 2 × 250)', () => {
    expect(blueprintCost(STARTER_ROCKET, PART_CATALOGUE)).toBe(19_900);
  });

  it('a new career can afford two Intern Ones before any contract', () => {
    expect(STARTING_FUNDS).toBeGreaterThanOrEqual(2 * 19_900);
  });
});

describe('recovery refund', () => {
  it('is banded by distance from the launch site and always below the full value', () => {
    expect(recoveryBand(0).fraction).toBe(0.95);
    expect(recoveryBand(2_000).fraction).toBe(0.95);
    expect(recoveryBand(2_001).fraction).toBe(0.9);
    expect(recoveryBand(100_000).fraction).toBe(0.8);
    expect(recoveryBand(1e9).fraction).toBe(0.35);
    for (const b of RECOVERY_BANDS) expect(b.fraction).toBeLessThan(1);
    for (let i = 1; i < RECOVERY_BANDS.length; i++) expect(RECOVERY_BANDS[i].fraction).toBeLessThan(RECOVERY_BANDS[i - 1].fraction);
  });

  it('pays for what survived, including the propellant left', () => {
    const v = vesselFromBlueprint(STARTER_ROCKET, PART_CATALOGUE, 'v1');
    const full = partsValue(v.parts);
    expect(full).toBe(19_900);
    const upper = { ...v, parts: v.parts.filter((p) => ['pod', 'chute', 'tank-u', 'engine-u'].includes(p.id)) };
    upper.parts.find((p) => p.id === 'tank-u')!.resources = { liquid: 500 };
    expect(partsValue(upper.parts)).toBe(5_000 + 900 + 800 + 500 * 0.35 + 3_500);
  });

  it('a rocket recovered straight off the pad refunds 95%, so launch-and-recover never makes money', () => {
    const world = createWorld(HALDEN_SYSTEM, PART_CATALOGUE);
    const id = world.spawnOnPad(STARTER_ROCKET);
    const v = world.state.vessels.find((x) => x.id === id)!;
    const est = recoveryEstimate(v, ctx, world.state.ut);
    expect(est.distance).toBeLessThan(1);
    expect(est.refund).toBe(Math.round(19_900 * 0.95));

    const career = newCareer();
    const before = career.funds;
    launched(career, v, STARTER_ROCKET, 0, ctx);
    expect(career.funds).toBe(before - 19_900);
    recovered(career, v, 0, ctx);
    expect(career.funds).toBe(before - 19_900 + 18_905);
    expect(career.funds).toBeLessThan(before);
    expect(career.economy.flights).toEqual([]);
  });

  it('a vessel far down-range is refunded less', () => {
    const world = createWorld(HALDEN_SYSTEM, PART_CATALOGUE);
    const id = world.spawnOnPad(STARTER_ROCKET);
    const v: VesselState = structuredClone(world.state.vessels.find((x) => x.id === id)!);
    const R = HALDEN_SYSTEM.bodies.brindle.radius;
    v.landedSurfaceAngle = HALDEN_SYSTEM.launchSite.surfaceAngle + 300_000 / R;
    const est = recoveryEstimate(v, ctx, 0);
    expect(est.distance).toBeCloseTo(300_000, 3);
    expect(est.fraction).toBe(0.65);
    expect(est.refund).toBe(Math.round(19_900 * 0.65));
  });
});

describe('transactions', () => {
  it('round once, keep a capped ledger with rising sequence numbers', () => {
    const c = newCareer();
    const f0 = c.funds;
    transact(c, { ut: 5, kind: 'reward', funds: 10.4, science: 2.6, text: 'x' });
    expect(c.funds).toBe(f0 + 10);
    expect(c.science).toBe(3);
    for (let i = 0; i < LEDGER_LIMIT + 10; i++) transact(c, { ut: i, kind: 'reward', funds: 1, science: 0, text: `n${i}` });
    expect(c.ledger.length).toBe(LEDGER_LIMIT);
    const seqs = c.ledger.map((e) => e.seq);
    expect([...seqs].sort((a, b) => a - b)).toEqual(seqs);
    expect(new Set(seqs).size).toBe(seqs.length);
  });

  it('formats money in the house style', () => {
    expect(formatFunds(19_900)).toBe('§19,900');
    expect(formatFunds(-3_000)).toBe('−§3,000');
    expect(formatFunds(250, true)).toBe('+§250');
  });
});

describe('launch checks', () => {
  it('refuses a rocket the programme cannot afford, with the reason, and changes nothing', () => {
    const c = newCareer();
    c.funds = 10_000;
    const r = checkLaunch(c, STARTER_ROCKET, ctx);
    expect(r).toMatchObject({ ok: false, cost: 19_900 });
    expect(!r.ok && r.reason).toMatch(/Over budget.*§19,900.*§10,000/);
    expect(c.funds).toBe(10_000);
    c.funds = 19_900;
    expect(checkLaunch(c, STARTER_ROCKET, ctx)).toEqual({ ok: true, cost: 19_900 });
  });
});

describe('the bridging allocation', () => {
  it('tops a broke programme up to the price of Intern One, with a memo, and counts', () => {
    expect(bridgingTarget(PART_CATALOGUE)).toBe(20_000);
    const floor = cheapestUsefulRocket(ctx, all);
    expect(floor).toBe(3_500 + 1_800 + Math.round(250 + 400 * 0.35)); // probe, lander engine, smallest tank
    const c = newCareer();
    c.funds = floor - 1;
    const n = bridgeIfBroke(c, ctx, 100, all);
    expect(n).toHaveLength(1);
    expect(n[0]).toMatchObject({ kind: 'allocation', funds: 20_000 - (floor - 1) });
    expect(c.funds).toBe(20_000);
    expect(c.counters.allocations).toBe(1);
    expect(c.ledger.at(-1)).toMatchObject({ kind: 'allocation', ut: 100 });
    // Not broke any more: nothing happens.
    expect(bridgeIfBroke(c, ctx, 200, all)).toEqual([]);
  });

  it('is not issued while a vessel is being flown (observe), only when nothing is', () => {
    const c = newCareer();
    c.funds = 0;
    const world = createWorld(HALDEN_SYSTEM, PART_CATALOGUE);
    world.spawnOnPad(STARTER_ROCKET);
    expect(observe(c, world.state, [], HALDEN_SYSTEM, PART_CATALOGUE)).toEqual([]);
    expect(c.funds).toBe(0);
    // Not flown any more, but still on the pad: it could be recovered for 95%, so no allocation.
    world.state.activeVesselId = null;
    expect(observe(c, world.state, [], HALDEN_SYSTEM, PART_CATALOGUE)).toEqual([]);
    // Gone (scrapped): now the board steps in.
    world.state.vessels = [];
    const n = observe(c, world.state, [], HALDEN_SYSTEM, PART_CATALOGUE);
    expect(n.map((x) => x.kind)).toEqual(['allocation']);
    expect(c.funds).toBe(20_000);
  });
});
