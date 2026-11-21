import { describe, expect, it } from 'vitest';
import { loadFixture } from '../../app/fixtures';
import { PART_CATALOGUE } from '../../data/parts';
import { STARTER_ROCKET } from '../../data/starterRocket';
import { HALDEN_SYSTEM, LAUNCH_SITE_ANGLE } from '../../data/system';
import { airDensity } from '../bodies/atmosphere';
import { altitudeAt, bodyRotationAngle, heightAboveTerrain } from '../bodies/surface';
import { noseDir, normalize, rotate, wrapAngle } from '../math/vec2';
import type { ControlInput, PartCatalogue, SimEvent, VesselState } from '../types';
import { tiltFromVertical } from './contact';
import { MAX_PHYSICS_WARP_INDEX, NEUTRAL_INPUT, PHYSICS_DT, THROTTLE_RATE } from '../types';
import { vesselFromBlueprint } from '../vessel/fromBlueprint';
import { engineMassFlow, stageStats, vesselMassProps } from '../vessel/massProps';
import { createWorld } from '../world';
import { burnEngines } from './propulsion';
import { partCdA } from './aero';
import { PARACHUTE_DEPLOY_TIME } from './constants';
import { stepFlight } from './integrate';
import { placeOnSurface } from '../vessel/surfacePlacement';
import {
  VOID_SYSTEM,
  activeVessel,
  airVelocity,
  brindle,
  dropAboveLaunchSite,
  input,
  upperStage,
  worldWith,
} from './testHelpers';

describe('propulsion', () => {
  it("measures the second stage's vacuum delta-v within 1% of stageStats", () => {
    const v = upperStage();
    v.parentBodyId = 'void';
    v.pos = { x: 0, y: 10_000_000 };
    v.parts.find((p) => p.id === 'engine-u')!.active = true;
    const world = worldWith(VOID_SYSTEM, v);
    const events: SimEvent[] = [];
    events.push(...world.step(PHYSICS_DT, input({ throttleSet: 1 })));
    for (let i = 0; i < 60 * 60 && !events.some((e) => e.type === 'engineFlameout'); i++) {
      events.push(...world.step(PHYSICS_DT, NEUTRAL_INPUT));
    }
    const expected = stageStats(STARTER_ROCKET, PART_CATALOGUE)[1].deltaVVac;
    const after = activeVessel(world)!;
    const dv = Math.hypot(after.vel.x, after.vel.y);
    expect(Math.abs(dv - expected) / expected).toBeLessThan(0.01);
    // Thrust went along the nose: straight up.
    expect(Math.abs(after.vel.x)).toBeLessThan(1e-6);
    expect(events.filter((e) => e.type === 'engineFlameout')).toHaveLength(1);
  });

  it('drains propellant at engineMassFlow, scaled by throttle, then flames out once', () => {
    const v = upperStage();
    v.parentBodyId = 'void';
    v.pos = { x: 0, y: 10_000_000 };
    v.parts.find((p) => p.id === 'engine-u')!.active = true;
    const world = worldWith(VOID_SYSTEM, v);
    const tank = () => activeVessel(world)!.parts.find((p) => p.id === 'tank-u')!.resources.liquid!;
    const flow = engineMassFlow(PART_CATALOGUE['engine-s-liquid'].engine!);

    world.step(PHYSICS_DT, input({ throttleSet: 1 }));
    for (let i = 1; i < 60; i++) world.step(PHYSICS_DT, NEUTRAL_INPUT);
    expect(2000 - tank()).toBeCloseTo(flow * 1, 6);

    const t0 = tank();
    world.step(PHYSICS_DT, input({ throttleSet: 0.5 }));
    for (let i = 1; i < 60; i++) world.step(PHYSICS_DT, NEUTRAL_INPUT);
    expect(t0 - tank()).toBeCloseTo(flow * 0.5, 6);

    const events: SimEvent[] = [];
    events.push(...world.step(PHYSICS_DT, input({ throttleSet: 1 })));
    for (let i = 0; i < 60 * 60; i++) events.push(...world.step(PHYSICS_DT, NEUTRAL_INPUT));
    expect(tank()).toBe(0);
    const flameouts = events.filter((e) => e.type === 'engineFlameout');
    expect(flameouts).toHaveLength(1);
    expect(flameouts[0]).toMatchObject({ vesselId: 'v1', partId: 'engine-u' });
  });

  it('pushes less at sea level than in vacuum', () => {
    const spec = PART_CATALOGUE['engine-s-liquid'].engine!;
    const thrustAt = (pressure: number) => {
      const v = upperStage();
      v.throttle = 1;
      v.parts.find((p) => p.id === 'engine-u')!.active = true;
      return burnEngines(v, PART_CATALOGUE, pressure, PHYSICS_DT, 0, [])[0].thrust;
    };
    expect(thrustAt(0)).toBeCloseTo(spec.thrustVac, 6);
    expect(thrustAt(1)).toBeLessThan(thrustAt(0));
    expect(thrustAt(1)).toBeCloseTo((spec.thrustVac * spec.ispSL) / spec.ispVac, 6);
  });

  it('a solid motor burns only its own propellant and ignores the throttle', () => {
    const liquid = PART_CATALOGUE['engine-s-liquid'];
    const catalogue: PartCatalogue = {
      ...PART_CATALOGUE,
      srb: { ...liquid, id: 'srb', resources: { solid: 500 }, engine: { ...liquid.engine!, propellant: 'solid', throttleable: false } },
    };
    const v = upperStage();
    const engine = v.parts.find((p) => p.id === 'engine-u')!;
    engine.defId = 'srb';
    engine.resources = { solid: 500 };
    engine.active = true;
    v.throttle = 0;
    const burns = burnEngines(v, catalogue, 0, 1, 0, []);
    expect(burns).toHaveLength(1);
    expect(engine.resources.solid).toBeCloseTo(500 - engineMassFlow(catalogue.srb.engine!), 9);
    expect(v.parts.find((p) => p.id === 'tank-u')!.resources.liquid).toBe(2000);
  });

  it('the first-stage engine drains all three lower tanks evenly and never the upper tank', () => {
    const world = createWorld(HALDEN_SYSTEM, PART_CATALOGUE);
    world.spawnOnPad(STARTER_ROCKET);
    world.step(PHYSICS_DT, input({ stage: true, throttleSet: 1 }));
    for (let i = 0; i < 600; i++) world.step(PHYSICS_DT, NEUTRAL_INPUT);
    const fuel = (id: string) => activeVessel(world)!.parts.find((p) => p.id === id)!.resources.liquid!;
    expect(fuel('tank-u')).toBe(2000);
    expect(fuel('tank-l1')).toBeLessThan(2000);
    expect(fuel('tank-l1')).toBeCloseTo(fuel('tank-l2'), 9);
    expect(fuel('tank-l2')).toBeCloseTo(fuel('tank-l3'), 9);
  });
});

describe('engine burning flag (S9)', () => {
  it('marks exactly the engines that produced thrust this step', () => {
    const world = createWorld(HALDEN_SYSTEM, PART_CATALOGUE);
    world.spawnOnPad(STARTER_ROCKET);
    world.step(PHYSICS_DT, input({ throttleSet: 1, stage: true }));
    const flag = (id: string) => activeVessel(world)!.parts.find((p) => p.id === id)!.burning;
    expect(flag('engine-l')).toBe(true);
    expect(flag('engine-u')).toBe(false);
    expect(activeVessel(world)!.parts.find((p) => p.id === 'pod')!.burning).toBeUndefined();
    world.step(PHYSICS_DT, input({ throttleSet: 0 }));
    expect(flag('engine-l')).toBe(false);
  });

  it('clears the flag when the engine flames out', () => {
    const v = upperStage();
    v.parts.find((p) => p.id === 'engine-u')!.active = true;
    v.throttle = 1;
    for (const p of v.parts) if (p.resources.liquid) p.resources.liquid = 40; // enough for one half-second step, not two
    const events: SimEvent[] = [];
    burnEngines(v, PART_CATALOGUE, 0, 0.5, 0, events);
    expect(v.parts.find((p) => p.id === 'engine-u')!.burning).toBe(true);
    burnEngines(v, PART_CATALOGUE, 0, 0.5, 0.5, events);
    expect(v.parts.find((p) => p.id === 'engine-u')!.burning).toBe(false);
  });
});

describe('parachutes open gradually (S9)', () => {
  it('a staged parachute unfurls over PARACHUTE_DEPLOY_TIME, its drag growing with it', () => {
    const v = upperStage();
    dropAboveLaunchSite(v, 3000);
    const down = normalize(v.pos);
    v.vel = { x: v.vel.x - down.x * 150, y: v.vel.y - down.y * 150 };
    const world = worldWith(HALDEN_SYSTEM, v);
    world.step(PHYSICS_DT, input({ stage: true }));
    const chute = () => activeVessel(world)!.parts.find((p) => p.id === 'chute')!;
    const full = PART_CATALOGUE['chute-s'].parachute!.deployedCdA;
    expect(chute().active).toBe(true);
    expect(chute().deploy).toBeCloseTo(PHYSICS_DT / PARACHUTE_DEPLOY_TIME, 9);
    expect(partCdA(PART_CATALOGUE, chute())).toBeLessThan(0.01 * full);
    for (let i = 1; i < (PARACHUTE_DEPLOY_TIME / 2) * 60; i++) world.step(PHYSICS_DT, NEUTRAL_INPUT);
    expect(chute().deploy).toBeCloseTo(0.5, 6);
    const half = partCdA(PART_CATALOGUE, chute());
    expect(half).toBeGreaterThan(0.2 * full);
    expect(half).toBeLessThan(0.3 * full);
    for (let i = 0; i < PARACHUTE_DEPLOY_TIME * 60; i++) world.step(PHYSICS_DT, NEUTRAL_INPUT);
    expect(chute().deploy).toBe(1);
    expect(partCdA(PART_CATALOGUE, chute())).toBe(full);
  });

  it('the drogue survives a speed that tears the main chute off, with a fraction of its drag', () => {
    const drogue = PART_CATALOGUE['chute-drogue'].parachute!;
    const main = PART_CATALOGUE['chute-s'].parachute!;
    expect(drogue.maxSafeSpeed).toBeGreaterThan(2 * main.maxSafeSpeed);
    expect(drogue.deployedCdA).toBeLessThan(0.1 * main.deployedCdA);
    const fly = (defId: string) => {
      const v = upperStage();
      v.parts.find((p) => p.id === 'chute')!.defId = defId;
      v.parts.find((p) => p.id === 'chute')!.active = true;
      dropAboveLaunchSite(v, 12_000);
      const down = normalize(v.pos);
      v.vel = { x: v.vel.x - down.x * 600, y: v.vel.y - down.y * 600 };
      const world = worldWith(HALDEN_SYSTEM, v);
      const events: SimEvent[] = [];
      for (let i = 0; i < 120; i++) events.push(...world.step(PHYSICS_DT, NEUTRAL_INPUT));
      return events.filter((e) => e.type === 'partDestroyed');
    };
    expect(fly('chute-s')).toHaveLength(1);
    expect(fly('chute-drogue')).toEqual([]);
  });
});

describe('on the pad', () => {
  it('an untouched rocket stays landed and stationary relative to the ground for 60 s', () => {
    const world = createWorld(HALDEN_SYSTEM, PART_CATALOGUE);
    world.spawnOnPad(STARTER_ROCKET);
    const bodyFixed = (v: VesselState) => rotate(v.pos, -bodyRotationAngle(brindle, world.state.ut));
    const start = bodyFixed(world.state.vessels[0]);
    const events: SimEvent[] = [];
    for (let i = 0; i < 60 * 60; i++) {
      events.push(...world.step(PHYSICS_DT, NEUTRAL_INPUT));
      expect(world.state.vessels[0].situation).toBe('landed');
    }
    const v = world.state.vessels[0];
    const end = bodyFixed(v);
    expect(Math.hypot(end.x - start.x, end.y - start.y)).toBeLessThan(1e-6);
    const rel = airVelocity(v);
    expect(Math.hypot(rel.x, rel.y)).toBeLessThan(1e-9);
    expect(events).toEqual([]);
  });

  it('stays down with the throttle up but nothing staged, and lifts off once the engine lights', () => {
    const world = createWorld(HALDEN_SYSTEM, PART_CATALOGUE);
    world.spawnOnPad(STARTER_ROCKET);
    for (let i = 0; i < 60; i++) world.step(PHYSICS_DT, input({ throttleSet: 1 }));
    expect(activeVessel(world)!.situation).toBe('landed');

    const events = world.step(PHYSICS_DT, input({ stage: true }));
    expect(events.map((e) => e.type)).toEqual(['staged', 'situationChanged']);
    for (let i = 0; i < 600; i++) world.step(PHYSICS_DT, NEUTRAL_INPUT);
    const v = activeVessel(world)!;
    expect(v.situation).toBe('flight');
    expect(heightAboveTerrain(brindle, v.pos, world.state.ut)).toBeGreaterThan(30);
  });
});

describe('orbit', () => {
  it('the integrator holds a coasting vessel in the 80 km orbit for 3 revolutions', { timeout: 120_000 }, () => {
    // Integrated directly with stepFlight: the world itself would put this vessel on rails.
    const state = loadFixture('orbit', HALDEN_SYSTEM, PART_CATALOGUE);
    const v = state.vessels[0];
    v.situation = 'flight';
    v.orbit = null;
    const ctx = { system: HALDEN_SYSTEM, catalogue: PART_CATALOGUE, events: [] as SimEvent[] };
    const r0 = brindle.radius + 80_000;
    const period = 2 * Math.PI * Math.sqrt((r0 * r0 * r0) / brindle.mu);
    const steps = Math.ceil((3 * period) / PHYSICS_DT);
    let worst = 0;
    let swept = 0;
    let lastAngle = Math.atan2(v.pos.y, v.pos.x);
    let ut = state.ut;
    for (let i = 0; i < steps; i++) {
      expect(stepFlight(v, PHYSICS_DT, 0, ctx, ut)).toBe('flight');
      ut += PHYSICS_DT;
      if (i % 30 === 0 || i === steps - 1) {
        worst = Math.max(worst, Math.abs(altitudeAt(brindle, v.pos) - 80_000));
        const a = Math.atan2(v.pos.y, v.pos.x);
        swept += wrapAngle(a - lastAngle);
        lastAngle = a;
      }
    }
    expect(worst).toBeLessThan(100);
    expect(swept / (2 * Math.PI)).toBeCloseTo(3, 2);
  });

  it('the world keeps a coasting vessel on rails', () => {
    const world = createWorld(HALDEN_SYSTEM, PART_CATALOGUE, loadFixture('orbit', HALDEN_SYSTEM, PART_CATALOGUE));
    const events = world.step(PHYSICS_DT, NEUTRAL_INPUT);
    expect(events.filter((e) => e.type === 'situationChanged')).toEqual([]);
    expect(activeVessel(world)!.situation).toBe('rails');
    expect(activeVessel(world)!.orbit).not.toBeNull();
  });
});

describe('attitude control', () => {
  const orbitWorld = () =>
    createWorld(HALDEN_SYSTEM, PART_CATALOGUE, loadFixture('orbit', HALDEN_SYSTEM, PART_CATALOGUE));

  it('SAS hold damps an initial spin to rest', () => {
    const world = orbitWorld();
    activeVessel(world)!.angVel = 1.0;
    world.step(PHYSICS_DT, input({ sasMode: 'hold' }));
    const target = activeVessel(world)!.sasTarget;
    for (let i = 0; i < 20 * 60; i++) world.step(PHYSICS_DT, NEUTRAL_INPUT);
    const v = activeVessel(world)!;
    expect(Math.abs(v.angVel)).toBeLessThan(1e-3);
    expect(Math.abs(wrapAngle(v.angle - target))).toBeLessThan(1e-3);
  });

  it('SAS prograde turns the nose onto the velocity and keeps it there', () => {
    const world = orbitWorld();
    const v0 = activeVessel(world)!;
    v0.angle += 1.2;
    v0.angVel = -0.2;
    for (let i = 0; i < 30 * 60; i++) world.step(PHYSICS_DT, NEUTRAL_INPUT);
    const v = activeVessel(world)!;
    const nose = noseDir(v.angle);
    const along = normalize(v.vel);
    expect(nose.x * along.x + nose.y * along.y).toBeGreaterThan(0.9999);
  });

  it('SAS retrograde points the nose against the velocity', () => {
    const world = orbitWorld();
    world.step(PHYSICS_DT, input({ sasMode: 'retrograde' }));
    for (let i = 0; i < 30 * 60; i++) world.step(PHYSICS_DT, NEUTRAL_INPUT);
    const v = activeVessel(world)!;
    const nose = noseDir(v.angle);
    const along = normalize(v.vel);
    expect(nose.x * along.x + nose.y * along.y).toBeLessThan(-0.9999);
  });

  it('rotate +1 turns the vessel counter-clockwise, and hold keeps the new heading', () => {
    const world = orbitWorld();
    world.step(PHYSICS_DT, input({ sasMode: 'hold' }));
    const before = activeVessel(world)!.angle;
    for (let i = 0; i < 60; i++) world.step(PHYSICS_DT, input({ rotate: 1 }));
    expect(activeVessel(world)!.angVel).toBeGreaterThan(0);
    for (let i = 0; i < 10 * 60; i++) world.step(PHYSICS_DT, NEUTRAL_INPUT);
    const v = activeVessel(world)!;
    expect(Math.abs(v.angVel)).toBeLessThan(1e-3);
    expect(wrapAngle(v.angle - before)).toBeGreaterThan(0.3);
  });

  it('engine gimbal adds turning authority while the engine burns', () => {
    const turnRate = (throttle: number) => {
      const v = upperStage();
      v.parentBodyId = 'void';
      v.pos = { x: 0, y: 10_000_000 };
      v.parts.find((p) => p.id === 'engine-u')!.active = true;
      const world = worldWith(VOID_SYSTEM, v);
      world.step(PHYSICS_DT, input({ throttleSet: throttle }));
      for (let i = 0; i < 30; i++) world.step(PHYSICS_DT, input({ rotate: 1 }));
      return activeVessel(world)!.angVel;
    };
    expect(turnRate(0)).toBeGreaterThan(0);
    expect(turnRate(1)).toBeGreaterThan(2 * turnRate(0));
  });
});

describe('aerodynamics', () => {
  it('terminal velocity under parachute is within 10% of the analytic value', () => {
    const v = upperStage();
    v.parts.find((p) => p.id === 'chute')!.active = true;
    dropAboveLaunchSite(v, 3000);
    const world = worldWith(HALDEN_SYSTEM, v);
    const height = () => heightAboveTerrain(brindle, activeVessel(world)!.pos, world.state.ut);
    while (height() > 1000) world.step(PHYSICS_DT, NEUTRAL_INPUT);
    const now = activeVessel(world)!;
    const mp = vesselMassProps(now.parts, PART_CATALOGUE);
    const r = Math.hypot(now.pos.x, now.pos.y);
    const g = brindle.mu / (r * r);
    const rho = airDensity(brindle, altitudeAt(brindle, now.pos));
    const cdA = PART_CATALOGUE['chute-s'].parachute!.deployedCdA + 0.5 + 0.3 + 0.3;
    const analytic = Math.sqrt((2 * mp.mass * g) / (rho * cdA));
    const rel = airVelocity(now);
    const speed = Math.hypot(rel.x, rel.y);
    expect(Math.abs(speed - analytic) / analytic).toBeLessThan(0.1);
  });

  it('a big parachute opened fast on a light capsule stays stable', () => {
    const v = vesselFromBlueprint(STARTER_ROCKET, PART_CATALOGUE, 'v1');
    v.parts = v.parts.filter((p) => p.id === 'pod' || p.id === 'chute');
    v.parts.find((p) => p.id === 'chute')!.active = true;
    dropAboveLaunchSite(v, 2000);
    const down = normalize(v.pos);
    v.vel = { x: v.vel.x - down.x * 240, y: v.vel.y - down.y * 240 };
    v.angle += 0.2; // a little off vertical too
    const world = worldWith(HALDEN_SYSTEM, v);
    let lastSpeed = Infinity;
    for (let i = 0; i < 10 * 60; i++) {
      world.step(PHYSICS_DT, NEUTRAL_INPUT);
      const now = activeVessel(world)!;
      const rel = airVelocity(now);
      const radial = rel.x * down.x + rel.y * down.y;
      expect(Number.isFinite(radial) && Number.isFinite(now.angVel)).toBe(true);
      expect(radial).toBeLessThan(0.5); // never thrown back upwards
      const speed = Math.hypot(rel.x, rel.y);
      if (i > 60) expect(speed).toBeLessThan(lastSpeed + 0.5);
      lastSpeed = speed;
    }
    const now = activeVessel(world)!;
    expect(now.parts.some((p) => p.id === 'chute')).toBe(true);
    expect(Math.abs(now.angVel)).toBeLessThan(0.05);
    expect(lastSpeed).toBeLessThan(10);
  });

  it('a parachute opened above its safe speed in air is torn off', () => {
    const v = upperStage();
    v.parts.find((p) => p.id === 'chute')!.active = true;
    dropAboveLaunchSite(v, 10_000);
    const down = normalize(v.pos);
    v.vel = { x: v.vel.x - down.x * 400, y: v.vel.y - down.y * 400 };
    const world = worldWith(HALDEN_SYSTEM, v);
    const events = world.step(PHYSICS_DT, NEUTRAL_INPUT);
    expect(events).toContainEqual(expect.objectContaining({ type: 'partDestroyed', partId: 'chute', defId: 'chute-s' }));
    expect(activeVessel(world)!.parts.some((p) => p.id === 'chute')).toBe(false);
  });

  it('fins at the back turn a tilted rocket into the airflow; without them it turns away', () => {
    // The full stack coasting upward at 200 m/s with the nose 0.1 rad off the flow.
    const spinAfterOneSecond = (withFins: boolean) => {
      const v = vesselFromBlueprint(STARTER_ROCKET, PART_CATALOGUE, 'v1');
      if (!withFins) v.parts = v.parts.filter((p) => !p.id.startsWith('fin'));
      dropAboveLaunchSite(v, 3000);
      const up = normalize(v.pos);
      v.vel = { x: v.vel.x + up.x * 200, y: v.vel.y + up.y * 200 };
      v.angle += 0.1;
      const world = worldWith(HALDEN_SYSTEM, v);
      for (let i = 0; i < 60; i++) world.step(PHYSICS_DT, NEUTRAL_INPUT);
      return activeVessel(world)!.angVel;
    };
    expect(spinAfterOneSecond(true)).toBeLessThan(0); // back towards the velocity
    expect(spinAfterOneSecond(false)).toBeGreaterThan(0); // further off
  });
});

/**
 * The scripted vertical hop from the brief: burn the first stage for 30 s, cut the throttle,
 * drop the first stage (stage 1, zero throttle), coast up and back down, and open the parachute
 * (stage 2) once descending slower than its safe speed.
 */
function hop(opts: { parachute: boolean; sas?: boolean }) {
  const world = createWorld(HALDEN_SYSTEM, PART_CATALOGUE);
  const id = world.spawnOnPad(STARTER_ROCKET);
  const events: SimEvent[] = [];
  const step = (over: Partial<ControlInput> = {}) => events.push(...world.step(PHYSICS_DT, input(over)));
  const maxSafe = PART_CATALOGUE['chute-s'].parachute!.maxSafeSpeed;

  step({ throttleSet: 1, stage: true, sasMode: opts.sas ? 'hold' : null });
  for (let i = 0; i < 30 * 60; i++) step();
  step({ throttleSet: 0 });
  step({ stage: true });
  let deployed = false;
  let apex = 0;
  let touchdown: { tilt: number; spin: number; speed: number } | null = null;
  for (let i = 0; i < 20 * 60 * 60; i++) {
    const v = world.state.vessels.find((x) => x.id === id);
    if (!v || v.situation === 'landed') break;
    apex = Math.max(apex, heightAboveTerrain(brindle, v.pos, world.state.ut));
    const rel = airVelocity(v);
    const radial = rel.x * v.pos.x + rel.y * v.pos.y;
    if (opts.parachute && !deployed && radial < 0 && Math.hypot(rel.x, rel.y) < maxSafe) {
      step({ stage: true });
      deployed = true;
      continue;
    }
    const before = events.length;
    step();
    if (!touchdown && events.slice(before).some((e) => e.type === 'partDestroyed' || e.type === 'landed')) {
      touchdown = { tilt: tiltFromVertical(v), spin: v.angVel, speed: Math.hypot(rel.x, rel.y) };
    }
  }
  return { world, id, events, apex, touchdown, deployed };
}

describe('the vertical hop', () => {
  it('with the parachute, ends landed with the pod intact', { timeout: 60_000 }, () => {
    const { world, id, events, apex, touchdown, deployed } = hop({ parachute: true });
    const v = world.state.vessels.find((x) => x.id === id);
    const info = JSON.stringify({ apex, touchdown, events: events.filter((e) => e.type !== 'engineFlameout') });
    expect(deployed, info).toBe(true);
    expect(v, info).toBeDefined();
    expect(v!.situation, info).toBe('landed');
    expect(v!.parts.some((p) => p.id === 'pod'), info).toBe(true);
    expect(events.some((e) => e.type === 'landed' && e.vesselId === id), info).toBe(true);
    expect(events.some((e) => e.type === 'crashed' && e.vesselId === id), info).toBe(false);
    expect(apex, info).toBeGreaterThan(2000);
    // The first stage fell back on its own and was destroyed.
    expect(events.some((e) => e.type === 'vesselSplit' && e.vesselId === id)).toBe(true);
    // Landed means at rest on the ground.
    expect(heightAboveTerrain(brindle, v!.pos, world.state.ut)).toBeGreaterThan(0);
    const rel = airVelocity(v!);
    expect(Math.hypot(rel.x, rel.y)).toBeLessThan(1e-6);
  });

  it('without the parachute, ends crashed', { timeout: 60_000 }, () => {
    const { world, id, events } = hop({ parachute: false });
    expect(world.state.vessels.find((x) => x.id === id)).toBeUndefined();
    expect(events.some((e) => e.type === 'crashed' && e.vesselId === id)).toBe(true);
    expect(events).toContainEqual(expect.objectContaining({ type: 'vesselRemoved', vesselId: id, reason: 'crashed' }));
    expect(world.state.activeVesselId).toBeNull();
  });

  it('is deterministic: the same inputs give the same state', { timeout: 60_000 }, () => {
    const a = hop({ parachute: true, sas: true });
    const b = hop({ parachute: true, sas: true });
    expect(JSON.stringify(a.world.state)).toBe(JSON.stringify(b.world.state));
    expect(JSON.stringify(a.events)).toBe(JSON.stringify(b.events));
  });
});

describe('terrain contact', () => {
  it('a gentle upright touchdown lands without losing parts', () => {
    const v = vesselFromBlueprint(STARTER_ROCKET, PART_CATALOGUE, 'v1');
    v.parts = v.parts.filter((p) => p.id === 'pod' || p.id === 'chute');
    dropAboveLaunchSite(v, 0.5);
    const down = normalize(v.pos);
    v.vel = { x: v.vel.x - down.x * 5, y: v.vel.y - down.y * 5 };
    const world = worldWith(HALDEN_SYSTEM, v);
    const events: SimEvent[] = [];
    for (let i = 0; i < 120; i++) events.push(...world.step(PHYSICS_DT, NEUTRAL_INPUT));
    expect(events.map((e) => e.type)).toEqual(['situationChanged', 'landed']);
    expect((events[1] as { speed: number }).speed).toBeGreaterThan(4);
    expect(activeVessel(world)!.situation).toBe('landed');
    expect(activeVessel(world)!.parts).toHaveLength(2);
  });

  it('hitting the ground faster than the root part can take destroys the vessel', () => {
    const v = vesselFromBlueprint(STARTER_ROCKET, PART_CATALOGUE, 'v1');
    v.parts = v.parts.filter((p) => p.id === 'pod' || p.id === 'chute');
    dropAboveLaunchSite(v, 0.5);
    const down = normalize(v.pos);
    v.vel = { x: v.vel.x - down.x * 20, y: v.vel.y - down.y * 20 };
    const world = worldWith(HALDEN_SYSTEM, v);
    const events: SimEvent[] = [];
    for (let i = 0; i < 60; i++) events.push(...world.step(PHYSICS_DT, NEUTRAL_INPUT));
    expect(events.map((e) => e.type)).toEqual(['partDestroyed', 'partDestroyed', 'crashed', 'vesselRemoved']);
    expect(world.state.vessels).toHaveLength(0);
    expect(world.state.activeVesselId).toBeNull();
  });

  it('a vessel set down tilted topples over and comes to rest landed on its side', () => {
    const v = upperStage();
    dropAboveLaunchSite(v, 0.3);
    v.angle += 0.5;
    const world = worldWith(HALDEN_SYSTEM, v);
    const events: SimEvent[] = [];
    for (let i = 0; i < 10 * 60 && activeVessel(world)!.situation !== 'landed'; i++) {
      events.push(...world.step(PHYSICS_DT, NEUTRAL_INPUT));
    }
    const landed = activeVessel(world)!;
    expect(landed.situation).toBe('landed');
    const tilt = tiltFromVertical(landed);
    const height = heightAboveTerrain(brindle, landed.pos, world.state.ut);
    expect(tilt).toBeGreaterThan(1.3);
    expect(events.some((e) => e.type === 'partDestroyed')).toBe(false);
    // ...and then lies still, riding the surface.
    for (let i = 0; i < 600; i++) world.step(PHYSICS_DT, NEUTRAL_INPUT);
    const later = activeVessel(world)!;
    expect(later.situation).toBe('landed');
    expect(tiltFromVertical(later)).toBeCloseTo(tilt, 9);
    expect(heightAboveTerrain(brindle, later.pos, world.state.ut)).toBeCloseTo(height, 6);
  });

  it('a landed vessel with thrust above its weight lifts off', () => {
    const world = createWorld(HALDEN_SYSTEM, PART_CATALOGUE);
    world.spawnOnPad(STARTER_ROCKET);
    const events = world.step(PHYSICS_DT, input({ throttleSet: 1, stage: true }));
    expect(events).toContainEqual(expect.objectContaining({ type: 'situationChanged', from: 'landed', to: 'flight' }));
  });
});

describe('lift-off away from the flat pad', () => {
  it('a rocket standing on sloped ground lifts off once and climbs', () => {
    const v = vesselFromBlueprint(STARTER_ROCKET, PART_CATALOGUE, 'v1');
    placeOnSurface(v, HALDEN_SYSTEM, PART_CATALOGUE, 'brindle', LAUNCH_SITE_ANGLE + 0.1, 0);
    const world = worldWith(HALDEN_SYSTEM, v);
    const events: SimEvent[] = [];
    events.push(...world.step(PHYSICS_DT, input({ throttleSet: 1, stage: true })));
    const h0 = heightAboveTerrain(brindle, activeVessel(world)!.pos, world.state.ut);
    for (let i = 0; i < 5 * 60; i++) events.push(...world.step(PHYSICS_DT, NEUTRAL_INPUT));
    const changes = events.filter((e) => e.type === 'situationChanged');
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ from: 'landed', to: 'flight' });
    expect(events.some((e) => e.type === 'landed')).toBe(false);
    expect(heightAboveTerrain(brindle, activeVessel(world)!.pos, world.state.ut)).toBeGreaterThan(h0 + 10);
  });
});

describe('the world', () => {
  it('caps time warp at the physics-warp limit while the active vessel is under thrust', () => {
    const world = createWorld(HALDEN_SYSTEM, PART_CATALOGUE);
    world.spawnOnPad(STARTER_ROCKET);
    world.step(PHYSICS_DT, input({ stage: true, throttleSet: 1 }));
    for (let i = 0; i < 6; i++) world.step(PHYSICS_DT, input({ warpStep: 1 }));
    expect(world.state.warpIndex).toBe(MAX_PHYSICS_WARP_INDEX);
    world.state.warpIndex = 7;
    const events = world.step(PHYSICS_DT, NEUTRAL_INPUT);
    expect(world.state.warpIndex).toBe(MAX_PHYSICS_WARP_INDEX);
    expect(events[0]).toMatchObject({ type: 'warpChanged', warpIndex: MAX_PHYSICS_WARP_INDEX });
  });

  it('splits a long step into physics steps', () => {
    const a = createWorld(HALDEN_SYSTEM, PART_CATALOGUE, loadFixture('orbit', HALDEN_SYSTEM, PART_CATALOGUE));
    const b = createWorld(HALDEN_SYSTEM, PART_CATALOGUE, loadFixture('orbit', HALDEN_SYSTEM, PART_CATALOGUE));
    a.step(PHYSICS_DT * 4, NEUTRAL_INPUT);
    for (let i = 0; i < 4; i++) b.step(PHYSICS_DT, NEUTRAL_INPUT);
    expect(a.state.ut).toBeCloseTo(b.state.ut, 9);
    expect(a.state.vessels[0].pos.x).toBeCloseTo(b.state.vessels[0].pos.x, 6);
    expect(a.state.vessels[0].pos.y).toBeCloseTo(b.state.vessels[0].pos.y, 6);
  });

  it('throttle keys move the throttle at THROTTLE_RATE and clamp to 0..1', () => {
    const world = createWorld(HALDEN_SYSTEM, PART_CATALOGUE);
    world.spawnOnPad(STARTER_ROCKET);
    for (let i = 0; i < 60; i++) world.step(PHYSICS_DT, input({ throttleRate: 1 }));
    expect(activeVessel(world)!.throttle).toBeCloseTo(THROTTLE_RATE, 9);
    for (let i = 0; i < 600; i++) world.step(PHYSICS_DT, input({ throttleRate: 1 }));
    expect(activeVessel(world)!.throttle).toBe(1);
    world.step(PHYSICS_DT, input({ throttleSet: 0 }));
    expect(activeVessel(world)!.throttle).toBe(0);
  });

  it('cycles SAS off -> hold -> prograde -> retrograde -> off', () => {
    const world = createWorld(HALDEN_SYSTEM, PART_CATALOGUE);
    world.spawnOnPad(STARTER_ROCKET);
    const modes = [];
    for (let i = 0; i < 4; i++) {
      world.step(PHYSICS_DT, input({ sasCycle: true }));
      modes.push(activeVessel(world)!.sasMode);
    }
    expect(modes).toEqual(['hold', 'prograde', 'retrograde', 'off']);
  });
});
