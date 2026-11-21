import { describe, expect, it } from 'vitest';
import { Autopilot, telemetry, type AutopilotPhase } from '../app/autopilot';
import { SimLoop } from '../app/loop';
import { GameSession, memoryStore } from '../app/session';
import { orbitPeriod } from '../core/orbit';
import type { Blueprint, ControlInput, SimEvent, VesselState, World } from '../core/types';
import { MAX_PHYSICS_WARP_INDEX, NEUTRAL_INPUT, WARP_RATES } from '../core/types';
import { attachedPosition } from '../core/vessel/layout';
import { createWorld } from '../core/world';
import { PART_CATALOGUE } from '../data/parts';
import { STARTER_ROCKET } from '../data/starterRocket';
import { HALDEN_SYSTEM } from '../data/system';
import { buyTech } from './tech';

/**
 * A scripted science flight (S14): a new career launches Intern One with a thermometer on the
 * upper tank, flies it to orbit and home with the autopilot through `world.step` (via the app's
 * loop and session, one frame at a time), recovers it, and checks the science banked against a
 * hand calculation. Then it buys a tech node and a part from it becomes launchable.
 *
 * The approach follows `tests/career.test.ts` (not edited).
 */

const brindle = HALDEN_SYSTEM.bodies.brindle;
const MAX_WARP = WARP_RATES.length - 1;
const active = (w: World): VesselState | undefined => w.state.vessels.find((v) => v.id === w.state.activeVesselId);
const warpToward = (world: World, want: number): -1 | 0 | 1 => (want > world.state.warpIndex ? 1 : want < world.state.warpIndex ? -1 : 0);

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

/** Intern One plus one radial part on the upper tank. */
function withRadial(defId: string, name: string): Blueprint {
  const tank = STARTER_ROCKET.parts.find((p) => p.id === 'tank-u')!;
  const attach = { kind: 'radial' as const, side: 'left' as const, offsetY: 0.3 };
  const pos = attachedPosition(PART_CATALOGUE[tank.defId], tank.pos, PART_CATALOGUE[defId], attach);
  return { ...STARTER_ROCKET, name, parts: [...STARTER_ROCKET.parts, { id: 'extra', defId, parentId: 'tank-u', attach, pos, flip: false, stage: -1 }] };
}

describe('a science flight (scripted)', () => {
  it('logs readings on the way up and down, banks them on recovery as calculated by hand, and buys tech with them', { timeout: 180_000 }, () => {
    const world = createWorld(HALDEN_SYSTEM, PART_CATALOGUE);
    const store = memoryStore();
    const session = new GameSession(world, store, () => 0);
    session.newProgramme('Wexley Science Division', 'career');
    const career = () => session.career!;
    const events: SimEvent[] = [];
    expect(career().science).toBe(0);

    const rocket = withRadial('sci-thermometer', 'Intern One (instrumented)');
    expect(session.launchRocket(rocket).ok).toBe(true);
    const id = world.state.activeVesselId!;

    // Sitting on the pad logs nothing.
    const loop = new SimLoop();
    frame(world, session, loop, NEUTRAL_INPUT, events);
    expect(career().scienceData.log).toEqual([]);

    // --- Up -------------------------------------------------------------------------------------
    const ap = new Autopilot(HALDEN_SYSTEM, PART_CATALOGUE);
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
    }
    expect(ap.phase).toBe('orbit');
    for (let i = 0; i < 120 && active(world)!.situation !== 'rails'; i++) frame(world, session, loop, NEUTRAL_INPUT, events);
    while (world.state.warpIndex > 0) frame(world, session, loop, { ...NEUTRAL_INPUT, warpStep: -1 }, events);
    expect(active(world)!.parts.some((p) => p.defId === 'sci-thermometer')).toBe(true);

    // Crew report and thermometer, flying low, flying high and in low space; nothing paid yet.
    const keys = () => career().scienceData.log.map((r) => r.key);
    expect(keys()).toEqual([
      'crew-report:brindle:flyingLow',
      'thermometer:brindle:flyingLow',
      'crew-report:brindle:flyingHigh',
      'thermometer:brindle:flyingHigh',
      'crew-report:brindle:spaceLow',
      'thermometer:brindle:spaceLow',
    ]);
    expect(career().science).toBe(0);
    expect(career().scienceData.log.every((r) => r.vesselId === id)).toBe(true);
    expect(session.toasts.value.some((t) => t.text.startsWith('Readings logged: Crew report, Thermometer, in space near Brindle'))).toBe(true);

    // --- Down -----------------------------------------------------------------------------------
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
    expect(keys().slice(6)).toEqual(['crew-report:brindle:landed', 'thermometer:brindle:landed']);

    // --- Recover: by hand ------------------------------------------------------------------------
    // Value = base × body factor (Brindle 1) × situation factor; the first reading pays in full.
    //   Crew report (base 2):  flying low 2 × 1 = 2, flying high 2 × 1.5 = 3, low space 2 × 2 = 4, landed at home 2 × 0.5 = 1 → 10
    //   Thermometer (base 4):  4, 6, 8, 2                                                                                 → 20
    const hand = 2 + 3 + 4 + 1 + (4 + 6 + 8 + 2);
    expect(hand).toBe(30);
    expect(session.recover()).toBe(true);
    expect(career().science).toBe(hand);
    expect(career().ledger.filter((e) => e.kind === 'science').map((e) => e.science)).toEqual([hand]);
    expect(session.toasts.value.some((t) => t.text === `Data banked: +${hand} science from ${rocket.name} (8 readings).`)).toBe(true);
    expect(career().scienceData.log.every((r) => r.held === undefined && r.points > 0)).toBe(true);

    // --- Buy a node; the part it approves becomes launchable --------------------------------------
    const gauge = withRadial('sci-barometer', 'Intern One (gauged)');
    const refused = session.checkLaunch(gauge);
    expect(refused.ok).toBe(false);
    expect(!refused.ok && refused.reason).toMatch(/Stakeholder Pressure Gauge is not approved for use yet\. Awaiting approval: .*"Measurement Culture" proposal \(10 science\)/);
    const bought = session.careerAction((c, ut) => buyTech(c, 'measurement-culture', ut), 'Research approved');
    expect(bought.ok).toBe(true);
    expect(career().science).toBe(hand - 10);
    expect(session.checkLaunch(gauge).ok).toBe(true);
    expect(session.careerPort!.lockedReason('sci-barometer')).toBeNull();

    // --- And it all survives a reload --------------------------------------------------------------
    const again = new GameSession(createWorld(HALDEN_SYSTEM, PART_CATALOGUE), store, () => 0);
    expect(again.continueProgramme().ok).toBe(true);
    expect(again.career).toEqual(session.career);
    expect(again.checkLaunch(gauge).ok).toBe(true);
  });
});
