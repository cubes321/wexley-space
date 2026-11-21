import { describe, expect, it } from 'vitest';
import { loadFixture } from '../../app/fixtures';
import { createWorld } from '../../core/world';
import { NEUTRAL_INPUT } from '../../core/types';
import { PART_CATALOGUE } from '../../data/parts';
import { HALDEN_SYSTEM } from '../../data/system';
import { eventMessage } from './events';
import { formatDistance, formatMissionClock, formatSpeed, formatVerticalSpeed } from './format';
import { apsides, computeHud, dialData } from './hudData';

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
});
