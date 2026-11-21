import { describe, expect, it } from 'vitest';
import { Autopilot, telemetry } from '../src/app/autopilot';
import { createWorld } from '../src/core/world';
import { apoapsisRadius, orbitPeriod, periapsisRadius, stateToElements } from '../src/core/orbit';
import type { ControlInput, SimEvent, VesselState, World } from '../src/core/types';
import { G0, MAX_PHYSICS_WARP_INDEX, NEUTRAL_INPUT, PHYSICS_DT, WARP_RATES } from '../src/core/types';
import { airPressure } from '../src/core/bodies/atmosphere';
import { engineIsp, vesselMassProps } from '../src/core/vessel/massProps';
import { PART_CATALOGUE } from '../src/data/parts';
import { STARTER_ROCKET } from '../src/data/starterRocket';
import { HALDEN_SYSTEM } from '../src/data/system';

/**
 * The flagship scripted flight (Milestone 1, "Pad to orbit"). An autopilot flies the reference
 * rocket "Intern One" from the pad to a low orbit, warps through 10 orbits, burns retrograde,
 * re-enters, opens the parachute and lands. It drives the world only through `world.step` and
 * `ControlInput`, one wall-clock tick at a time the way src/app/loop.ts does, warp included.
 */

const DEBUG = !!(globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.WEX_DEBUG;
const brindle = HALDEN_SYSTEM.bodies.brindle;
const MAX_WARP = WARP_RATES.length - 1;

/** One tick of the game loop (see src/app/loop.ts). */
function tick(w: World, input: ControlInput, events: SimEvent[]): void {
  const idx = w.state.warpIndex;
  if (idx <= MAX_PHYSICS_WARP_INDEX) {
    for (let i = 0; i < WARP_RATES[idx]; i++) events.push(...w.step(PHYSICS_DT, i === 0 ? input : { ...input, warpStep: 0, stage: false, throttleSet: null, sasCycle: false, sasMode: null }));
  } else {
    events.push(...w.step(PHYSICS_DT * WARP_RATES[idx], input));
  }
}

const vessel = (w: World): VesselState | undefined => w.state.vessels.find((v) => v.id === w.state.activeVesselId);
const fuel = (v: VesselState): number => v.parts.reduce((s, p) => s + (p.resources.liquid ?? 0), 0);

/** Run `fn` and return the delta-v (m/s) the active vessel's engines gave it meanwhile. */
function tallied(world: World, fn: () => void): number {
  const before = vessel(world);
  if (!before) {
    fn();
    return 0;
  }
  const parts = before.parts.length;
  const m0 = vesselMassProps(before.parts, PART_CATALOGUE).mass;
  const alt = Math.hypot(before.pos.x, before.pos.y) - HALDEN_SYSTEM.bodies[before.parentBodyId].radius;
  const pressure = airPressure(HALDEN_SYSTEM.bodies[before.parentBodyId], alt);
  fn();
  const after = vessel(world);
  if (!after || after.id !== before.id || after.parts.length !== parts) return 0;
  const m1 = vesselMassProps(after.parts, PART_CATALOGUE).mass;
  if (!(m1 < m0)) return 0;
  return engineIsp(PART_CATALOGUE['engine-s-liquid'].engine!, pressure) * G0 * Math.log(m0 / m1);
}

/** Vacuum delta-v (m/s) left in the active vessel's tanks. */
function deltaVLeft(v: VesselState): number {
  const m = vesselMassProps(v.parts, PART_CATALOGUE).mass;
  return PART_CATALOGUE['engine-s-liquid'].engine!.ispVac * G0 * Math.log(m / (m - fuel(v)));
}

function log(...args: unknown[]): void {
  if (DEBUG) console.log(...args);
}

describe('pad to orbit and back (flagship scripted flight)', () => {
  it('flies Intern One to orbit, warps 10 orbits, deorbits and lands under the parachute', { timeout: 120_000 }, () => {
    const world = createWorld(HALDEN_SYSTEM, PART_CATALOGUE);
    const id = world.spawnOnPad(STARTER_ROCKET);
    const ap = new Autopilot(HALDEN_SYSTEM, PART_CATALOGUE);
    const events: SimEvent[] = [];
    const massAtLaunch = vesselMassProps(vessel(world)!.parts, PART_CATALOGUE).mass;

    // --- Ascent --------------------------------------------------------------------------------
    let ticks = 0;
    let lastLog = -1;
    let usedDeltaV = 0;
    while (ap.phase !== 'orbit' && ap.phase !== 'lost' && ticks++ < 60 * 60 * 30) {
      const v = vessel(world)!;
      const coasting = ap.phase === 'coast' && v.situation === 'rails';
      let input = ap.ascend(world);
      // Warp through the coast to the apoapsis, easing off as it comes up.
      if (coasting && ap.phase === 'coast') {
        const t = telemetry(HALDEN_SYSTEM, v, world.state.ut);
        const el = t.elements;
        const tAp = ((): number => {
          const period = orbitPeriod(el, brindle.mu);
          const n = (2 * Math.PI) / period;
          const M = el.meanAnomalyAtEpoch + n * (world.state.ut - el.epoch);
          const m = ((M % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
          return (Math.PI - m) / n;
        })();
        const want = tAp > 120 ? MAX_WARP : tAp > 40 ? 4 : 0;
        const step = want > world.state.warpIndex ? 1 : want < world.state.warpIndex ? -1 : 0;
        input = { ...input, warpStep: step };
      } else if (world.state.warpIndex > 0) {
        input = { ...input, warpStep: -1 };
      }
      usedDeltaV += tallied(world, () => tick(world, input, events));
      const after = vessel(world);
      if (DEBUG && after && Math.floor(world.state.ut / 10) !== lastLog) {
        lastLog = Math.floor(world.state.ut / 10);
        const t = telemetry(HALDEN_SYSTEM, after, world.state.ut);
        log(
          `t=${world.state.ut.toFixed(1)} ${ap.phase} ${after.situation} alt=${(t.altitude / 1000).toFixed(2)}km air=${t.airSpeed.toFixed(0)} ap=${(t.apoapsisAlt / 1000).toFixed(1)} pe=${(t.periapsisAlt / 1000).toFixed(1)} fuel=${fuel(after).toFixed(0)} stage=${after.nextStage} warp=${world.state.warpIndex} thr=${after.throttle}`,
        );
      }
    }
    log(ap.log);
    const orbiter = vessel(world)!;
    expect(ap.phase).toBe('orbit');
    expect(orbiter.id).toBe(id);
    // Let it settle onto rails.
    for (let i = 0; i < 120 && vessel(world)!.situation !== 'rails'; i++) tick(world, NEUTRAL_INPUT, events);
    const v1 = vessel(world)!;
    expect(v1.situation).toBe('rails');
    const el0 = { ...v1.orbit! };
    const pe0 = periapsisRadius(el0) - brindle.radius;
    const ap0 = apoapsisRadius(el0) - brindle.radius;
    const ascentDeltaV = usedDeltaV;
    const marginInOrbit = deltaVLeft(v1);
    log({ pe0, ap0, fuel: fuel(v1), ascentDeltaV, marginInOrbit, massAtLaunch });
    expect(pe0).toBeGreaterThan(70_000);
    expect(ap0).toBeLessThan(150_000);
    expect(world.state.vessels.filter((v) => v.id !== id)).toEqual([]); // the first stage is gone

    // --- Ten orbits at high warp -----------------------------------------------------------------
    const period = orbitPeriod(el0, brindle.mu);
    const tEnd = world.state.ut + 10 * period;
    let warpTicks = 0;
    let maxWarp = 0;
    while (world.state.ut < tEnd) {
      const left = tEnd - world.state.ut;
      const want = left > 60 * WARP_RATES[world.state.warpIndex] * PHYSICS_DT ? MAX_WARP : 0;
      const step = want > world.state.warpIndex ? 1 : want < world.state.warpIndex ? -1 : 0;
      tick(world, { ...NEUTRAL_INPUT, warpStep: step }, events);
      maxWarp = Math.max(maxWarp, world.state.warpIndex);
      warpTicks++;
    }
    const v2 = vessel(world)!;
    expect(v2.situation).toBe('rails');
    expect(maxWarp).toBeGreaterThan(MAX_PHYSICS_WARP_INDEX);
    // Re-derived from the propagated position and velocity, not the stored elements.
    const el10 = stateToElements({ pos: v2.pos, vel: v2.vel }, brindle.mu, world.state.ut);
    expect(Math.abs(apoapsisRadius(el10) - apoapsisRadius(el0))).toBeLessThan(1);
    expect(Math.abs(periapsisRadius(el10) - periapsisRadius(el0))).toBeLessThan(1);
    expect(world.state.ut - (tEnd - 10 * period)).toBeGreaterThanOrEqual(10 * period);
    log({ warpTicks, maxWarp: WARP_RATES[maxWarp] });
    while (world.state.warpIndex > 0) tick(world, { ...NEUTRAL_INPUT, warpStep: -1 }, events);

    // --- Deorbit, re-entry, parachute, landing ---------------------------------------------------
    ticks = 0;
    lastLog = -1;
    let maxAirSpeedAtChute = 0;
    while (ap.phase !== 'landed' && ap.phase !== 'lost' && ticks++ < 60 * 60 * 60) {
      const v = vessel(world)!;
      let input = ap.descend(world);
      const t = telemetry(HALDEN_SYSTEM, v, world.state.ut);
      // Warp down to the atmosphere (the world drops warp at the entry), then 4x physics warp.
      if (ap.phase === 'descent') {
        const want = v.situation === 'rails' ? MAX_WARP : t.altitude > 3_000 ? MAX_PHYSICS_WARP_INDEX : 0;
        input = { ...input, warpStep: want > world.state.warpIndex ? 1 : want < world.state.warpIndex ? -1 : 0 };
      } else if (ap.phase === 'parachute') {
        maxAirSpeedAtChute = Math.max(maxAirSpeedAtChute, t.airSpeed);
        const want = t.altitude > 2_000 ? MAX_PHYSICS_WARP_INDEX : 0;
        input = { ...input, warpStep: want > world.state.warpIndex ? 1 : want < world.state.warpIndex ? -1 : 0 };
      }
      usedDeltaV += tallied(world, () => tick(world, input, events));
      const after = vessel(world);
      if (DEBUG && after && Math.floor(world.state.ut / 20) !== lastLog) {
        lastLog = Math.floor(world.state.ut / 20);
        const tt = telemetry(HALDEN_SYSTEM, after, world.state.ut);
        log(
          `t=${world.state.ut.toFixed(1)} ${ap.phase} ${after.situation} alt=${(tt.altitude / 1000).toFixed(2)}km air=${tt.airSpeed.toFixed(0)} pe=${(tt.periapsisAlt / 1000).toFixed(1)} fuel=${fuel(after).toFixed(0)} warp=${world.state.warpIndex} parts=${after.parts.length}`,
        );
      }
    }
    log(ap.log, { totalDeltaV: usedDeltaV, ascentDeltaV, marginInOrbit, maxAirSpeedAtChute });
    log(events.filter((e) => e.type !== 'situationChanged' && e.type !== 'warpChanged'));
    const lander = vessel(world);
    expect(ap.phase).toBe('landed');
    expect(lander).toBeDefined();
    expect(lander!.id).toBe(id);
    expect(lander!.situation).toBe('landed');
    expect(lander!.parts.some((p) => p.id === 'pod')).toBe(true);
    expect(lander!.parts.find((p) => p.id === 'chute')?.active).toBe(true);
    expect(events.some((e) => e.type === 'crashed' && e.vesselId === id)).toBe(false);
    expect(events).toContainEqual(expect.objectContaining({ type: 'warpChanged', reason: 'atmosphere entry' }));
  });
});
