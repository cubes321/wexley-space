import { describe, expect, it } from 'vitest';
import { Autopilot, telemetry, type AutopilotPhase } from '../src/app/autopilot';
import { GameSession, memoryStore } from '../src/app/session';
import { SimLoop } from '../src/app/loop';
import { cloneState, isCrewed } from '../src/core/save';
import { apoapsisRadius, orbitPeriod, periapsisRadius } from '../src/core/orbit';
import type { ControlInput, OrbitElements, SimEvent, VesselState, World } from '../src/core/types';
import { MAX_PHYSICS_WARP_INDEX, NEUTRAL_INPUT, WARP_RATES } from '../src/core/types';
import { createWorld } from '../src/core/world';
import { PART_CATALOGUE } from '../src/data/parts';
import { STARTER_ROCKET } from '../src/data/starterRocket';
import { HALDEN_SYSTEM } from '../src/data/system';

/**
 * A scripted space programme (S11): launch the reference rocket to orbit with the autopilot and
 * leave it there; launch a second and put it in orbit too; save; reload into a fresh world and
 * session; both vessels are still on the same orbits; switch between them; fly the first one
 * home and recover it. Everything goes through GameSession and world.step, one wall-clock tick
 * at a time the way the app's SimLoop runs it.
 */

const brindle = HALDEN_SYSTEM.bodies.brindle;
const MAX_WARP = WARP_RATES.length - 1;
const active = (w: World): VesselState | undefined => w.state.vessels.find((v) => v.id === w.state.activeVesselId);

function newProgramme(store = memoryStore()) {
  const world = createWorld(HALDEN_SYSTEM, PART_CATALOGUE);
  const session = new GameSession(world, store, () => 0);
  return { world, session, store };
}

/** One frame of the app: tick, then the session sees the events and the world. */
function frame(world: World, session: GameSession, loop: SimLoop, input: ControlInput, events: SimEvent[]): void {
  const e = loop.tick(world, input);
  session.onEvents(e);
  session.observe();
  events.push(...e);
}

const warpToward = (world: World, want: number): -1 | 0 | 1 => (want > world.state.warpIndex ? 1 : want < world.state.warpIndex ? -1 : 0);

/** Seconds to the apoapsis of the active vessel's current orbit. */
function timeToAp(v: VesselState, ut: number): number {
  const el = telemetry(HALDEN_SYSTEM, v, ut).elements;
  const n = (2 * Math.PI) / orbitPeriod(el, brindle.mu);
  const M = el.meanAnomalyAtEpoch + n * (ut - el.epoch);
  const m = ((M % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  return (Math.PI - m) / n;
}

/** Launch the reference rocket and fly it to orbit with the autopilot; returns its id. */
function launchToOrbit(world: World, session: GameSession, events: SimEvent[]): string {
  session.launchRocket(STARTER_ROCKET);
  const id = world.state.activeVesselId!;
  const ap = new Autopilot(HALDEN_SYSTEM, PART_CATALOGUE);
  const loop = new SimLoop();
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
  const v = active(world)!;
  expect(v.id).toBe(id);
  expect(v.situation).toBe('rails');
  return id;
}

const orbitOf = (world: World, id: string): OrbitElements => {
  const v = world.state.vessels.find((x) => x.id === id);
  expect(v?.situation).toBe('rails');
  return { ...v!.orbit! };
};

const apsides = (el: OrbitElements) => ({ ap: apoapsisRadius(el) - brindle.radius, pe: periapsisRadius(el) - brindle.radius });

describe('a space programme with several vessels (scripted)', () => {
  it('two rockets to orbit, save, reload, switch between them, bring one home and recover it', { timeout: 180_000 }, () => {
    const { world, session, store } = newProgramme();
    session.newProgramme('Project Two-Up');
    const events: SimEvent[] = [];

    // --- First flight: to orbit, then back to the hub, leaving it there ----------------------------
    const first = launchToOrbit(world, session, events);
    expect(session.departure()).toMatchObject({ kind: 'safe', how: 'orbit' });
    session.leaveFlight();
    expect(world.state.activeVesselId).toBeNull();
    const orbit1 = orbitOf(world, first);
    expect(apsides(orbit1).pe).toBeGreaterThan(70_000);

    // --- Time passes at the hub: neutral input apart from warp ---------------------------------------
    const loop = new SimLoop();
    const t0 = world.state.ut;
    while (world.state.ut < t0 + 3 * 3600) frame(world, session, loop, { ...NEUTRAL_INPUT, warpStep: warpToward(world, MAX_WARP) }, events);
    while (world.state.warpIndex > 0) frame(world, session, loop, { ...NEUTRAL_INPUT, warpStep: -1 }, events);
    expect(orbitOf(world, first)).toEqual(orbit1); // rails elements are never re-fitted

    // --- Second flight: the pad is clear, the first vessel stays in orbit meanwhile -------------------
    expect(session.padOccupants()).toEqual([]);
    const second = launchToOrbit(world, session, events);
    expect(second).not.toBe(first);
    session.leaveFlight();
    const orbit2 = orbitOf(world, second);
    expect(orbitOf(world, first)).toEqual(orbit1);
    const crewed = world.state.vessels.filter((v) => isCrewed(v, PART_CATALOGUE));
    expect(crewed.map((v) => v.id).sort()).toEqual([first, second].sort());
    expect(session.programme!.stats).toMatchObject({ flightsLaunched: 2, orbitsAchieved: 2, vesselsLost: 0 });

    // --- Save, then reload into a fresh world and session (a page reload) ------------------------------
    expect(session.saveToSlot(1, 'Two in orbit').ok).toBe(true);
    const reloaded = newProgramme(store);
    expect(reloaded.session.continueProgramme().ok).toBe(true); // the autosave written on leaving
    expect(reloaded.world.state).toEqual(cloneState(world.state));
    expect(reloaded.session.loadSlot(1).ok).toBe(true);
    expect(orbitOf(reloaded.world, first)).toEqual(orbit1);
    expect(orbitOf(reloaded.world, second)).toEqual(orbit2);
    expect(reloaded.session.programme).toEqual(session.programme);

    // Saved and unsaved worlds stay in step: an hour at warp with both vessels.
    const loopA = new SimLoop();
    const loopB = new SimLoop();
    for (let i = 0; i < 600; i++) {
      const input = { ...NEUTRAL_INPUT, warpStep: warpToward(world, 6) };
      loopA.tick(world, input);
      loopB.tick(reloaded.world, input);
    }
    expect(JSON.stringify(cloneState(reloaded.world.state))).toBe(JSON.stringify(cloneState(world.state)));

    // --- Carry on in the reloaded programme: switch between the two vessels ----------------------------
    const w = reloaded.world;
    const s = reloaded.session;
    while (w.state.warpIndex > 0) frame(w, s, loopB, { ...NEUTRAL_INPUT, warpStep: -1 }, events);
    expect(s.fly(second).ok).toBe(true);
    expect(w.state.activeVesselId).toBe(second);
    expect(s.fly(first).ok).toBe(true); // free: the active vessel is on rails
    expect(w.state.activeVesselId).toBe(first);
    expect(s.canRevertToLaunch).toBe(false); // flights resumed from tracking have no launch to revert to

    // --- Bring the first one home and recover it -------------------------------------------------------
    const pilot = new Autopilot(HALDEN_SYSTEM, PART_CATALOGUE);
    pilot.phase = 'orbit' as AutopilotPhase; // start the descent from orbit
    let ticks = 0;
    while (pilot.phase !== 'landed' && pilot.phase !== 'lost' && ticks++ < 60 * 60 * 60) {
      const v = active(w)!;
      let input = pilot.descend(w);
      const t = telemetry(HALDEN_SYSTEM, v, w.state.ut);
      if (pilot.phase === 'descent') {
        const want = v.situation === 'rails' ? MAX_WARP : t.altitude > 3_000 ? MAX_PHYSICS_WARP_INDEX : 0;
        input = { ...input, warpStep: warpToward(w, want) };
      } else if (pilot.phase === 'parachute') {
        input = { ...input, warpStep: warpToward(w, t.altitude > 2_000 ? MAX_PHYSICS_WARP_INDEX : 0) };
      }
      frame(w, s, loopB, input, events);
    }
    expect(pilot.phase).toBe('landed');
    expect(active(w)!.id).toBe(first);
    expect(s.canRecoverVessel(first)).toBe(true);
    expect(s.recoverById(first)).toBe(true);
    expect(s.memo.value?.title).toBe('Flight review');

    // The second vessel never noticed.
    expect(w.state.vessels.map((v) => v.id).filter((id) => id === first || id === second)).toEqual([second]);
    expect(orbitOf(w, second)).toEqual(orbit2);
    expect(s.programme!.stats).toMatchObject({ flightsLaunched: 2, orbitsAchieved: 2, vesselsRecovered: 1, vesselsLost: 0 });
    expect(s.programme!.stats.bodiesLanded).toContain(brindle.id);
    expect(s.programmeMemo()!.lines.join(' ')).toMatch(/Vessels in orbit: 1\./);
  });
});
