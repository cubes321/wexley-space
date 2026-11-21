import { describe, expect, it } from 'vitest';
import { Autopilot, telemetry, type AutopilotPhase } from '../src/app/autopilot';
import { SimLoop } from '../src/app/loop';
import { GameSession, memoryStore } from '../src/app/session';
import { acceptContract, findContract } from '../src/career';
import { wrapAngle } from '../src/core/math/vec2';
import { orbitPeriod } from '../src/core/orbit';
import type { ControlInput, SimEvent, VesselState, World } from '../src/core/types';
import { MAX_PHYSICS_WARP_INDEX, NEUTRAL_INPUT, WARP_RATES } from '../src/core/types';
import { createWorld } from '../src/core/world';
import { PART_CATALOGUE } from '../src/data/parts';
import { STARTER_ROCKET } from '../src/data/starterRocket';
import { HALDEN_SYSTEM } from '../src/data/system';

/**
 * A scripted career (S12): a new career programme signs the first four milestone contracts,
 * launches the reference rocket (funds drop by its price), flies it to orbit with the autopilot
 * (the contracts complete one by one and pay out), signs "Return on Investment" while in orbit,
 * comes home under the parachute and is recovered (the refund, and that contract completes).
 * The final balance is checked against a hand calculation. Then the programme runs out of money
 * and the board issues the bridging allocation.
 *
 * Everything goes through GameSession and world.step, one wall-clock tick at a time as the app
 * runs it.
 */

const brindle = HALDEN_SYSTEM.bodies.brindle;
const MAX_WARP = WARP_RATES.length - 1;
const active = (w: World): VesselState | undefined => w.state.vessels.find((v) => v.id === w.state.activeVesselId);
const warpToward = (world: World, want: number): -1 | 0 | 1 => (want > world.state.warpIndex ? 1 : want < world.state.warpIndex ? -1 : 0);

/** One frame of the app: tick, then the session sees the events and the world. */
function frame(world: World, session: GameSession, loop: SimLoop, input: ControlInput, events: SimEvent[]): void {
  const e = loop.tick(world, input);
  session.onEvents(e);
  session.observe();
  events.push(...e);
}

function timeToAp(v: VesselState, ut: number): number {
  const el = telemetry(HALDEN_SYSTEM, v, ut).elements;
  const n = (2 * Math.PI) / orbitPeriod(el, brindle.mu);
  const M = el.meanAnomalyAtEpoch + n * (ut - el.epoch);
  const m = ((M % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  return (Math.PI - m) / n;
}

/**
 * Prices by hand (credits): hardware, and liquid propellant at 0.35 per kg. Kept here rather than
 * read from the price table so the test checks the table.
 */
const HAND_PRICE: Record<string, number> = { 'pod-s': 5_000, 'chute-s': 900, 'tank-s-2000': 800, 'engine-s-liquid': 3_500, 'decoupler-s': 500, 'fin-s': 250 };
const handValue = (v: VesselState) => v.parts.reduce((s, p) => s + HAND_PRICE[p.defId] + 0.35 * (p.resources.liquid ?? 0), 0);
const handBand = (metres: number) => (metres <= 2_000 ? 0.95 : metres <= 25_000 ? 0.9 : metres <= 150_000 ? 0.8 : metres <= 600_000 ? 0.65 : metres <= 1_500_000 ? 0.5 : 0.35);

describe('a career programme (scripted)', () => {
  it('signs contracts, pays for a launch, earns them in orbit, is refunded on recovery; the books balance by hand', { timeout: 180_000 }, () => {
    const world = createWorld(HALDEN_SYSTEM, PART_CATALOGUE);
    const store = memoryStore();
    const session = new GameSession(world, store, () => 0);
    session.newProgramme('Wexley Career Division', 'career');
    const career = () => session.career!;
    const events: SimEvent[] = [];
    let funds = 45_000;
    expect(career().funds).toBe(funds);

    // --- Mission Control: sign the first four (advances 1,000 + 1,500 + 2,500 + 5,000) -----------------
    for (const id of ['m-first-flight', 'm-ten-km', 'm-space', 'm-orbit']) {
      expect(session.careerAction((c, ut) => acceptContract(c, id, ut), `Accepted ${id}`).ok).toBe(true);
    }
    funds += 1_000 + 1_500 + 2_500 + 5_000;
    expect(career().funds).toBe(funds);

    // --- Launch: Intern One costs 19,900 ------------------------------------------------------------------
    expect(session.launchRocket(STARTER_ROCKET).ok).toBe(true);
    funds -= 19_900;
    expect(career().funds).toBe(funds);
    const id = world.state.activeVesselId!;

    // --- Ascent with the autopilot; the contracts complete on the way up ---------------------------------
    const ap = new Autopilot(HALDEN_SYSTEM, PART_CATALOGUE);
    const loop = new SimLoop();
    const completedAt: Record<string, number> = {};
    let ticks = 0;
    while (ap.phase !== 'orbit' && ap.phase !== 'lost' && ticks++ < 60 * 60 * 30) {
      const v = active(world)!;
      const coasting = ap.phase === 'coast' && v.situation === 'rails';
      let input = ap.ascend(world);
      if (coasting && ap.phase === 'coast') {
        const t = timeToAp(v, world.state.ut);
        input = { ...input, warpStep: warpToward(world, t > 120 ? MAX_WARP : t > 40 ? 4 : 0) };
      } else if (world.state.warpIndex > 0) {
        input = { ...input, warpStep: -1 };
      }
      frame(world, session, loop, input, events);
      for (const c of career().contracts.list) if (c.status === 'completed' && completedAt[c.id] === undefined) completedAt[c.id] = world.state.ut;
    }
    expect(ap.phase).toBe('orbit');
    for (let i = 0; i < 120 && active(world)!.situation !== 'rails'; i++) frame(world, session, loop, NEUTRAL_INPUT, events);
    while (world.state.warpIndex > 0) frame(world, session, loop, { ...NEUTRAL_INPUT, warpStep: -1 }, events);
    for (const c of career().contracts.list) if (c.status === 'completed' && completedAt[c.id] === undefined) completedAt[c.id] = world.state.ut;

    // In the order they were reached, each by the rocket, each paying its reward.
    expect(Object.keys(completedAt)).toEqual(['m-first-flight', 'm-ten-km', 'm-space', 'm-orbit']);
    expect(completedAt['m-first-flight']).toBeLessThan(completedAt['m-ten-km']);
    expect(completedAt['m-space']).toBeLessThan(completedAt['m-orbit']);
    for (const cid of Object.keys(completedAt)) expect(findContract(career(), cid)!.progress[0].vesselId).toBe(id);
    funds += 4_000 + 6_000 + 10_000 + 20_000;
    expect(career().funds).toBe(funds);
    expect(session.toasts.value.some((t) => t.text.startsWith('Contract complete: Sustained Elevation'))).toBe(true);

    // The next rungs are on offer; sign "Return on Investment" from orbit (advance 4,000).
    expect(findContract(career(), 'm-return')?.status).toBe('offered');
    expect(findContract(career(), 'm-pip-flyby')?.status).toBe('offered');
    expect(session.careerAction((c, ut) => acceptContract(c, 'm-return', ut), 'Accepted m-return').ok).toBe(true);
    funds += 4_000;
    expect(career().funds).toBe(funds);

    // --- Home: deorbit, re-enter, parachute ---------------------------------------------------------------
    const pilot = new Autopilot(HALDEN_SYSTEM, PART_CATALOGUE);
    pilot.phase = 'orbit' as AutopilotPhase;
    ticks = 0;
    while (pilot.phase !== 'landed' && pilot.phase !== 'lost' && ticks++ < 60 * 60 * 60) {
      const v = active(world)!;
      let input = pilot.descend(world);
      const t = telemetry(HALDEN_SYSTEM, v, world.state.ut);
      if (pilot.phase === 'descent') {
        const want = v.situation === 'rails' ? MAX_WARP : t.altitude > 3_000 ? MAX_PHYSICS_WARP_INDEX : 0;
        input = { ...input, warpStep: warpToward(world, want) };
      } else if (pilot.phase === 'parachute') {
        input = { ...input, warpStep: warpToward(world, t.altitude > 2_000 ? MAX_PHYSICS_WARP_INDEX : 0) };
      }
      frame(world, session, loop, input, events);
    }
    expect(pilot.phase).toBe('landed');
    expect(career().funds).toBe(funds); // nothing moves on the way down

    // Progress on the sequence: orbit done (by this vessel), recovery to come.
    expect(findContract(career(), 'm-return')!.progress.map((p) => p.done)).toEqual([true, false]);

    // --- Recover: the refund by hand, and "Return on Investment" pays 16,000 --------------------------------
    const v = active(world)!;
    expect(v.id).toBe(id);
    const distance = Math.abs(wrapAngle(v.landedSurfaceAngle! - HALDEN_SYSTEM.launchSite.surfaceAngle)) * brindle.radius;
    const refund = Math.round(handValue(v) * handBand(distance));
    expect(refund).toBeGreaterThan(0);
    expect(session.careerPort!.recoveryEstimate(id)!.refund).toBe(refund);
    expect(session.recover()).toBe(true);
    funds += refund + 16_000;
    expect(career().funds).toBe(funds);
    expect(findContract(career(), 'm-return')!.status).toBe('completed');
    expect(career().economy.flights).toEqual([]);

    // Hand calculation of the whole flight, written out once more.
    expect(career().funds).toBe(45_000 + 10_000 - 19_900 + 40_000 + 4_000 + 16_000 + refund);

    // The memo has the money in and out.
    const memo = session.memo.value!;
    expect(memo.title).toBe('Flight review');
    const text = memo.lines.join('\n');
    expect(text).toMatch(/Money out: launch §19,900\./);
    expect(text).toContain(`recovery refund §${refund.toLocaleString('en-GB')}`);
    expect(text).toContain(`Net for the flight: +§${(40_000 + 4_000 + 16_000 + refund - 19_900).toLocaleString('en-GB')}`);

    // --- The career survives a reload ----------------------------------------------------------------------
    const again = new GameSession(createWorld(HALDEN_SYSTEM, PART_CATALOGUE), store, () => 0);
    expect(again.continueProgramme().ok).toBe(true);
    expect(again.mode).toBe('career');
    expect(again.career).toEqual(session.career);

    // --- Broke: the board steps in, once nothing is being flown ---------------------------------------------
    // (Spending the money for real would take many launches; the balance is set directly.)
    career().funds = 1_234;
    expect(world.state.activeVesselId).toBeNull();
    frame(world, session, loop, NEUTRAL_INPUT, events);
    expect(career().funds).toBe(20_000);
    expect(career().counters.allocations).toBe(1);
    expect(career().ledger.at(-1)).toMatchObject({ kind: 'allocation', funds: 20_000 - 1_234 });
    expect(session.toasts.value.at(-1)!.kind).toBe('allocation');
    // Enough for another Intern One: the programme is never stuck.
    expect(session.checkLaunch(STARTER_ROCKET).ok).toBe(true);
  });
});
