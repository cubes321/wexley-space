import { describe, expect, it } from 'vitest';
import { Autopilot, telemetry, type AutopilotPhase } from '../src/app/autopilot';
import { SimLoop } from '../src/app/loop';
import { GameSession, memoryStore } from '../src/app/session';
import { acceptContract } from '../src/career';
import { chooseCrew } from '../src/career/crew';
import { HINTS } from '../src/career/tutorial/hints';
import { orbitPeriod } from '../src/core/orbit';
import type { ControlInput, VesselState, World } from '../src/core/types';
import { MAX_PHYSICS_WARP_INDEX, NEUTRAL_INPUT, WARP_RATES } from '../src/core/types';
import { createWorld } from '../src/core/world';
import { PART_CATALOGUE } from '../src/data/parts';
import { STARTER_ROCKET } from '../src/data/starterRocket';
import { HALDEN_SYSTEM } from '../src/data/system';

/**
 * Crew and the guided first missions, scripted (S15). A new career: the onboarding memos at the
 * hub; Intern One launched with a chosen crew member aboard; the autopilot flies to orbit and
 * home, and the memos come up in flight order; recovery puts the flight in her service record.
 * Then a second Intern One, with the next crew member, falls back unpowered and crashes: he goes
 * on the memorial wall and the incident report names him. Everything through GameSession and
 * world.step, frame by frame as the app runs it.
 */

const brindle = HALDEN_SYSTEM.bodies.brindle;
const MAX_WARP = WARP_RATES.length - 1;
const active = (w: World): VesselState | undefined => w.state.vessels.find((v) => v.id === w.state.activeVesselId);
const warpToward = (world: World, want: number): -1 | 0 | 1 => (want > world.state.warpIndex ? 1 : want < world.state.warpIndex ? -1 : 0);

function timeToAp(v: VesselState, ut: number): number {
  const el = telemetry(HALDEN_SYSTEM, v, ut).elements;
  const n = (2 * Math.PI) / orbitPeriod(el, brindle.mu);
  const M = el.meanAnomalyAtEpoch + n * (ut - el.epoch);
  const m = ((M % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  return (Math.PI - m) / n;
}

describe('crew and onboarding (scripted)', () => {
  it('a career flies its crew to orbit and home, then loses one; the memos come up in order', { timeout: 180_000 }, () => {
    const world = createWorld(HALDEN_SYSTEM, PART_CATALOGUE);
    const store = memoryStore();
    const session = new GameSession(world, store, () => 0);
    const loop = new SimLoop();
    const hints: string[] = [];
    const frame = (input: ControlInput) => {
      session.onEvents(loop.tick(world, input));
      session.observe();
      const h = session.hint.value?.id;
      if (h && hints.at(-1) !== h) hints.push(h);
    };
    const scene = (name: string) => {
      session.setScene(name);
      const h = session.hint.value?.id;
      if (h && hints.at(-1) !== h) hints.push(h);
    };

    session.newProgramme('Crew Division', 'career');
    const career = () => session.career!;
    expect(career().crew.roster.map((m) => m.status)).toEqual(['available', 'available', 'available', 'available']);

    // --- The hub: sign contracts, as the first memo asks --------------------------------------------------------
    scene('hub');
    scene('missions');
    for (const id of ['m-first-flight', 'm-ten-km', 'm-space', 'm-orbit']) session.careerAction((c, ut) => acceptContract(c, id, ut), id);
    scene('hub');
    scene('builder');

    // --- Launch with the crew picker's choice: the third founder --------------------------------------------------
    const chosen = career().crew.roster[2];
    expect(session.careerAction((c) => chooseCrew(c, [chosen.id]), 'crew').ok).toBe(true);
    expect(session.launchRocket(STARTER_ROCKET).ok).toBe(true);
    scene('flight');
    const id = world.state.activeVesselId!;
    expect(career().crew.roster.filter((m) => m.status === 'assigned').map((m) => m.id)).toEqual([chosen.id]);
    expect(career().crew.roster[2]).toMatchObject({ vesselId: id, vesselName: 'Intern One' });
    expect(session.toasts.value.some((t) => t.text === `Aboard Intern One: ${chosen.name}.`)).toBe(true);
    frame(NEUTRAL_INPUT); // a frame on the pad: the launch memo

    // --- To orbit --------------------------------------------------------------------------------------------------
    const ap = new Autopilot(HALDEN_SYSTEM, PART_CATALOGUE);
    let ticks = 0;
    while (ap.phase !== 'orbit' && ap.phase !== 'lost' && ticks++ < 60 * 60 * 30) {
      const v = active(world)!;
      let input = ap.ascend(world);
      if (ap.phase === 'coast' && v.situation === 'rails') {
        const t = timeToAp(v, world.state.ut);
        input = { ...input, warpStep: warpToward(world, t > 120 ? MAX_WARP : t > 40 ? 4 : 0) };
      } else if (world.state.warpIndex > 0) input = { ...input, warpStep: -1 };
      frame(input);
    }
    expect(ap.phase).toBe('orbit');
    for (let i = 0; i < 120 && active(world)!.situation !== 'rails'; i++) frame(NEUTRAL_INPUT);
    while (world.state.warpIndex > 0) frame({ ...NEUTRAL_INPUT, warpStep: -1 });
    scene('map');
    scene('flight');
    frame(NEUTRAL_INPUT);

    // --- Home --------------------------------------------------------------------------------------------------------
    const pilot = new Autopilot(HALDEN_SYSTEM, PART_CATALOGUE);
    pilot.phase = 'orbit' as AutopilotPhase;
    ticks = 0;
    while (pilot.phase !== 'landed' && pilot.phase !== 'lost' && ticks++ < 60 * 60 * 60) {
      const v = active(world)!;
      let input = pilot.descend(world);
      const t = telemetry(HALDEN_SYSTEM, v, world.state.ut);
      if (pilot.phase === 'descent') input = { ...input, warpStep: warpToward(world, v.situation === 'rails' ? MAX_WARP : t.altitude > 3_000 ? MAX_PHYSICS_WARP_INDEX : 0) };
      else if (pilot.phase === 'parachute') input = { ...input, warpStep: warpToward(world, t.altitude > 2_000 ? MAX_PHYSICS_WARP_INDEX : 0) };
      frame(input);
    }
    expect(pilot.phase).toBe('landed');
    for (let i = 0; i < 30; i++) frame(NEUTRAL_INPUT);

    // Every onboarding memo came up, once each, in order.
    expect(hints).toEqual(HINTS.map((h) => h.id));

    // --- Recovery: the flight goes in her record -----------------------------------------------------------------
    const launchUt = active(world)!.launchUt;
    const ut = world.state.ut;
    expect(session.recover()).toBe(true);
    scene('hub');
    const back = career().crew.roster[2];
    expect(back.status).toBe('available');
    expect(back.vesselId).toBeUndefined();
    expect(back.record.flights).toBe(1);
    expect(back.record.flightTime).toBeCloseTo(ut - launchUt, 6);
    expect(back.record.firsts).toEqual([{ kind: 'flight' }, { kind: 'space', body: 'brindle' }, { kind: 'orbit', body: 'brindle' }]);
    expect(session.toasts.value.some((t) => t.text === `${chosen.name} is now Certified flight crew (1 flight).`)).toBe(true);
    expect(session.memo.value!.lines.join(' ')).toContain(`Flight crew: ${chosen.name}, back on the roster`);
    expect(career().crew.trails).toEqual([]);

    // --- A second flight, default crew (the first available), falls back and crashes ----------------------------
    expect(session.launchRocket(STARTER_ROCKET).ok).toBe(true);
    scene('flight');
    const id2 = world.state.activeVesselId!;
    const pilotOf2 = career().crew.roster[0];
    expect(pilotOf2).toMatchObject({ status: 'assigned', vesselId: id2 });
    frame({ ...NEUTRAL_INPUT, throttleSet: 1, stage: true });
    for (let i = 0; i < 60 * 8; i++) frame(NEUTRAL_INPUT);
    frame({ ...NEUTRAL_INPUT, throttleSet: 0 });
    let memo = null;
    for (let i = 0; i < 60 * 120 && world.state.vessels.some((v) => v.id === id2); i++) frame(NEUTRAL_INPUT);
    expect(world.state.vessels.some((v) => v.id === id2)).toBe(false);
    memo = session.lossMemo('crashed')!;
    const lost = career().crew.roster[0];
    expect(lost.status).toBe('lost');
    expect(lost.record.lost).toMatchObject({ vesselName: 'Intern One' });
    expect(lost.record.flights).toBe(0);
    expect(session.toasts.value.some((t) => t.text.startsWith(`HR regrets to report the loss of ${lost.name} (${lost.title}) aboard Intern One.`))).toBe(true);
    expect(memo.lines.join(' ')).toContain(`Crew lost: ${lost.name} (${lost.title}).`);
    // The rest of the crew are fine, and Intern One can still fly.
    expect(career().crew.roster.filter((m) => m.status === 'available')).toHaveLength(3);
    expect(session.checkLaunch(STARTER_ROCKET).ok).toBe(true);

    // --- It all survives a reload: roster, memorial, the memos already seen ------------------------------------------
    session.autosave('test');
    const again = new GameSession(createWorld(HALDEN_SYSTEM, PART_CATALOGUE), store, () => 0);
    expect(again.continueProgramme().ok).toBe(true);
    expect(again.career!.crew).toEqual(career().crew);
    expect(again.tutorial).toEqual(session.tutorial);
    again.setScene('hub');
    expect(again.hint.value).toBeNull();
  });
});
