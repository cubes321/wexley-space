import { describe, expect, it } from 'vitest';
import { loadFixture } from '../../app/fixtures';
import { createWorld } from '../../core/world';
import { NEUTRAL_INPUT, PHYSICS_DT, type SimEvent } from '../../core/types';
import { PART_CATALOGUE } from '../../data/parts';
import { HALDEN_SYSTEM } from '../../data/system';
import { NODE_WARP_REASON, WARP_REFUSED_PREFIX, WARP_TO_ADJUST, WARP_TO_START_PREFIX, warpToArrivedReason } from '../../core/world';
import { stateToElements } from '../../core/orbit';
import { eventMessage, warpMessage } from './events';
import { formatDistance, formatMissionClock, formatSpeed, formatVerticalSpeed } from './format';
import { apsides, computeHud, dialData, warpToOffer } from './hudData';

const sys = HALDEN_SYSTEM;
const cat = PART_CATALOGUE;
const brindle = sys.bodies.brindle;

describe('computeHud on the pad', () => {
  const state = loadFixture('pad', sys, cat);
  const hud = computeHud(state, sys, cat)!;

  it('reads the vessel standing on the terrain', () => {
    expect(hud.vesselName).toBe('Intern One');
    expect(hud.situation).toBe('landed');
    expect(hud.radarAltitude).toBeCloseTo(0, 6);
    expect(hud.altitude).toBeGreaterThan(0);
    expect(hud.verticalSpeed).toBeCloseTo(0, 6);
    expect(hud.surfaceSpeed).toBeCloseTo(0, 6);
  });

  it('shows the planet rotation as orbital speed (about 186 m/s)', () => {
    expect(hud.orbitalSpeed).toBeGreaterThan(185);
    expect(hud.orbitalSpeed).toBeLessThan(188);
  });

  it('lists the staging stack with stage 0 next, and propellant per stage', () => {
    expect(hud.stages.map((s) => s.stage)).toEqual([2, 1, 0]);
    expect(hud.stages.find((s) => s.next)!.stage).toBe(0);
    const s1 = hud.stages.find((s) => s.stage === 1)!;
    expect(s1.items.map((i) => i.category).sort()).toEqual(['decoupler', 'engine']);
    // Stage 0's engine reaches the three lower tanks; stage 1's reaches the upper tank.
    expect(hud.propellant).toEqual([
      { stage: 0, propellant: 'liquid', amount: 6000, capacity: 6000, lit: false },
      { stage: 1, propellant: 'liquid', amount: 2000, capacity: 2000, lit: false },
    ]);
    expect(hud.mass).toBeCloseTo(11_240, 6);
  });

  it('updates the staging stack after the world stages', () => {
    const world = createWorld(sys, cat, loadFixture('pad', sys, cat));
    world.step(1 / 60, { ...NEUTRAL_INPUT, stage: true });
    const after = computeHud(world.state, sys, cat)!;
    expect(after.stages.map((s) => s.stage)).toEqual([2, 1]);
    expect(after.stages.find((s) => s.next)!.stage).toBe(1);
    expect(after.propellant[0].lit).toBe(true);
  });
});

describe('computeHud in orbit', () => {
  const state = loadFixture('orbit', sys, cat);
  const hud = computeHud(state, sys, cat)!;

  it('shows about 2362 m/s orbital speed at 80 km', () => {
    expect(hud.orbitalSpeed).toBeCloseTo(2362, 0);
    expect(hud.altitude).toBeCloseTo(80_000, 3);
    expect(hud.velocityFrame).toBe('orbit');
  });

  it('has apoapsis = periapsis = 80 km for the circular orbit', () => {
    expect(hud.apoapsis!).toBeCloseTo(80_000, 0);
    expect(hud.periapsis).toBeCloseTo(80_000, 0);
  });

  it('shows the second stage propellant and the parachute stage next', () => {
    expect(hud.stages).toHaveLength(1);
    expect(hud.stages[0]).toMatchObject({ stage: 2, next: true });
    expect(hud.propellant).toEqual([{ stage: 1, propellant: 'liquid', amount: 1000, capacity: 2000, lit: true }]);
  });

  it('puts the nose on the prograde marker (fixture points prograde)', () => {
    const v = state.vessels[0];
    const d = dialData(v, brindle, 0);
    expect(d.prograde).not.toBeNull();
    expect(Math.cos(d.nose - d.prograde!)).toBeCloseTo(1, 9);
    // Camera locked to local vertical at the top of the planet: radial out is at the top.
    expect(Math.cos(d.radialOut)).toBeCloseTo(1, 9);
    // Prograde is counter-clockwise (screen-left): dial angle +PI/2.
    expect(Math.sin(d.prograde!)).toBeCloseTo(1, 9);
  });
});

describe('apsides', () => {
  it('handles escape trajectories', () => {
    const r = brindle.radius + 100_000;
    const vEsc = Math.sqrt((2 * brindle.mu) / r);
    const { rAp, rPe } = apsides(brindle.mu, { x: r, y: 0 }, { x: 0, y: vEsc * 1.1 });
    expect(rAp).toBeNull();
    expect(rPe).toBeCloseTo(r, 0);
  });
});

describe('formatting', () => {
  it('formats distances, speeds and the mission clock', () => {
    expect(formatDistance(12.34)).toBe('12.3 m');
    expect(formatDistance(4321)).toBe('4,321 m');
    expect(formatDistance(80_000)).toBe('80.0 km');
    expect(formatDistance(null)).toBe('—');
    expect(formatSpeed(2362.4)).toBe('2,362 m/s');
    expect(formatVerticalSpeed(5)).toBe('+5.0 m/s');
    expect(formatMissionClock(600)).toBe('T+ 00:10:00');
    expect(formatMissionClock(90_061)).toBe('T+ 1d 01:01:01');
  });
});

describe('eventMessage', () => {
  it('describes staging of the active vessel only', () => {
    expect(eventMessage({ type: 'staged', ut: 0, vesselId: 'v1', stage: 1 }, 'v1', sys, cat)).toBe(
      'Stage 1 activated',
    );
    expect(eventMessage({ type: 'staged', ut: 0, vesselId: 'v2', stage: 1 }, 'v1', sys, cat)).toBeNull();
  });

  it('words a refused warp request as held, and an automatic drop as reduced', () => {
    const held = { type: 'warpChanged' as const, ut: 0, warpIndex: 3, reason: `${WARP_REFUSED_PREFIX}in the atmosphere` };
    expect(eventMessage(held, 'v1', sys, cat)).toBe('Time warp held at 4×: in the atmosphere');
    expect(warpMessage(0, NODE_WARP_REASON)).toBe(`Time warp reduced to 1×: ${NODE_WARP_REASON}`);
    expect(warpMessage(5, 'player')).toBe('Time warp 50×');
  });
});

describe('liftoff message (Wave 4, S13 item 8)', () => {
  const liftoffs = (events: SimEvent[], state: Parameters<typeof eventMessage>[4]) =>
    events.map((e) => eventMessage(e, 'v1', sys, cat, state)).filter((t) => t === 'Liftoff. Synergy achieved.');

  it('is said when an engine lifts the vessel off', () => {
    const world = createWorld(sys, cat, loadFixture('pad', sys, cat));
    const events = world.step(PHYSICS_DT, { ...NEUTRAL_INPUT, stage: true, throttleSet: 1 });
    expect(events).toContainEqual(expect.objectContaining({ type: 'situationChanged', from: 'landed', to: 'flight' }));
    expect(liftoffs(events, world.state)).toHaveLength(1);
  });

  it('is not said when the ground lets go without an engine burning (legs, a decoupler)', () => {
    const world = createWorld(sys, cat, loadFixture('pad', sys, cat));
    const v = world.state.vessels[0];
    v.nextStage = 1; // the decoupler and upper engine, throttle at zero
    const events = world.step(PHYSICS_DT, { ...NEUTRAL_INPUT, stage: true });
    expect(events).toContainEqual(expect.objectContaining({ type: 'situationChanged', from: 'landed', to: 'flight' }));
    expect(liftoffs(events, world.state)).toEqual([]);
    // Without the state (older callers) it is still said.
    expect(liftoffs(events, undefined)).toHaveLength(1);
  });
});

describe('node readout', () => {
  it('is absent without a node', () => {
    expect(computeHud(loadFixture('orbit', sys, cat), sys, cat)!.node).toBeNull();
  });

  it('shows delta-v, burn time, the countdown to burn start, and the burn direction for the dial', () => {
    const state = loadFixture('orbit', sys, cat);
    const v = state.vessels[0];
    v.nodes = [{ id: 'n', ut: state.ut + 100, prograde: 30, radial: 40 }];
    const node = computeHud(state, sys, cat)!.node!;
    expect(node.deltaV).toBe(50);
    expect(node.timeToNode).toBe(100);
    expect(node.burnTime).toBeGreaterThan(0);
    expect(node.timeToBurnStart).toBeCloseTo(100 - node.burnTime! / 2, 9);
    // On a counter-clockwise circular orbit prograde is 90 degrees counter-clockwise of radial out;
    // the burn sits atan2(40, 30) back from prograde towards radial out, and the whole frame has
    // turned by the angle travelled in the 100 s to the node.
    const travelled = (100 * Math.hypot(v.vel.x, v.vel.y)) / Math.hypot(v.pos.x, v.pos.y);
    const want = travelled + Math.PI / 2 - Math.atan2(40, 30);
    expect(Math.atan2(Math.sin(node.fromRadialOut! - want), Math.cos(node.fromRadialOut! - want))).toBeCloseTo(0, 6);
  });
});

describe('the next event along the path', () => {
  /** The 80 km orbit fixture with the vessel's speed changed by `dv` (m/s, along its velocity). */
  const orbitWith = (dv: number) => {
    const state = loadFixture('orbit', sys, cat);
    const v = state.vessels.find((x) => x.id === state.activeVesselId)!;
    const speed = Math.hypot(v.vel.x, v.vel.y);
    const k = (speed + dv) / speed;
    v.vel = { x: v.vel.x * k, y: v.vel.y * k };
    v.situation = 'flight';
    v.orbit = null;
    return state;
  };
  const next = (state: ReturnType<typeof loadFixture>) => computeHud(state, sys, cat)!.next;

  it('is nothing on the pad, or on a round orbit with no node', () => {
    expect(next(loadFixture('pad', sys, cat))).toBeNull();
    expect(next(loadFixture('orbit', sys, cat))).toBeNull();
  });

  it('after a prograde burn, the apoapsis half an orbit on', () => {
    const n = next(orbitWith(100))!;
    expect(n.kind).toBe('apoapsis');
    expect(n.label).toBe('Apoapsis');
    expect(n.timeTo).toBeGreaterThan(1_000);
  });

  it('after a retrograde burn into the air, atmosphere entry before the periapsis', () => {
    const n = next(orbitWith(-150))!;
    expect(n.kind).toBe('atmosphere');
    expect(n.label).toBe('Atmosphere entry');
    expect(n.timeTo).toBeGreaterThan(0);
  });

  it('a manoeuvre node when it comes first', () => {
    const state = loadFixture('orbit', sys, cat);
    const v = state.vessels.find((x) => x.id === state.activeVesselId)!;
    v.nodes = [{ id: 'n1', ut: state.ut + 90, prograde: 50, radial: 0 }];
    expect(next(state)).toMatchObject({ kind: 'node', label: 'Manoeuvre node' });
    expect(next(state)!.timeTo).toBeCloseTo(90, 6);
  });

  it('the Pip encounter on the transfer, when it comes before the apoapsis', () => {
    const n = next(loadFixture('transfer', sys, cat))!;
    expect(['encounter', 'apoapsis']).toContain(n.kind);
    if (n.kind === 'encounter') expect(n.label).toBe('Pip encounter');
  });
});

describe('warp to', () => {
  it('offers the apsides only on a clearly elliptic orbit, and the node only ahead of its burn', () => {
    const round = loadFixture('orbit', sys, cat);
    expect(warpToOffer(round, sys, cat)).toEqual({ apoapsis: false, periapsis: false, node: false, active: null });
    const pad = loadFixture('pad', sys, cat);
    expect(warpToOffer(pad, sys, cat)).toMatchObject({ apoapsis: false, periapsis: false });

    const w = createWorld(sys, cat, loadFixture('orbit', sys, cat));
    const v = w.state.vessels[0];
    v.vel = { x: v.vel.x * 1.08, y: v.vel.y * 1.08 };
    v.orbit = stateToElements({ pos: v.pos, vel: v.vel }, brindle.mu, w.state.ut);
    w.setManeuverNodes(v.id, [{ id: 'n', ut: w.state.ut + 20, prograde: 10, radial: 0 }]);
    expect(warpToOffer(w.state, sys, cat)).toEqual({ apoapsis: true, periapsis: true, node: false, active: null });
    w.setManeuverNodes(v.id, [{ id: 'n', ut: w.state.ut + 600, prograde: 10, radial: 0 }]);
    w.step(PHYSICS_DT, { ...NEUTRAL_INPUT, warpTo: 'node' });
    expect(warpToOffer(w.state, sys, cat)).toMatchObject({ node: true, active: 'node' });
  });

  it('announces the start, keeps quiet on the way, and words the arrival as a drop', () => {
    expect(warpMessage(9, `${WARP_TO_START_PREFIX}apoapsis`)).toBe('Warping to apoapsis. Arrival 30 s ahead of schedule.');
    expect(warpMessage(7, WARP_TO_ADJUST)).toBeNull();
    expect(warpMessage(0, warpToArrivedReason('periapsis'))).toBe('Time warp reduced to 1×: periapsis in 30 s');
  });
});
