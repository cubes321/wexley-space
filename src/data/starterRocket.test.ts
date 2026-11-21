import { describe, expect, it } from 'vitest';
import { G0 } from '../core/types';
import { blueprintMass, stageStats, totalDeltaVVac } from '../core/vessel/massProps';
import { PART_CATALOGUE } from './parts';
import { STARTER_ROCKET } from './starterRocket';
import { HALDEN_SYSTEM } from './system';

/**
 * The starter-rocket budget. Low Brindle orbit costs roughly 3.2-3.6 km/s from the pad; the
 * reference rocket must clear that with margin, or the flagship flight test cannot pass.
 * If you change the six starter parts, this is the test that tells you whether you broke it.
 */
describe('starter rocket budget', () => {
  const brindle = HALDEN_SYSTEM.bodies.brindle;
  const surfaceGravity = brindle.mu / (brindle.radius * brindle.radius);
  const stats = stageStats(STARTER_ROCKET, PART_CATALOGUE, { gravity: surfaceGravity, pressureAtm: 1 });

  it('has the expected stage layout', () => {
    expect(stats.map((s) => s.stage)).toEqual([0, 1, 2]);
    expect(stats[0].propellant).toBe(6000);
    expect(stats[1].propellant).toBe(2000);
    expect(stats[2].propellant).toBe(0);
  });

  it('has at least 3.8 km/s of vacuum delta-v', () => {
    expect(totalDeltaVVac(stats)).toBeGreaterThanOrEqual(3800);
  });

  it('lifts off with thrust-to-weight of at least 1.3 on Brindle', () => {
    expect(stats[0].twr).toBeGreaterThanOrEqual(1.3);
  });

  it('matches a hand calculation of the rocket equation', () => {
    const { wet } = blueprintMass(STARTER_ROCKET, PART_CATALOGUE);
    expect(wet).toBe(11240);
    expect(stats[0].startMass).toBe(wet);
    expect(stats[0].deltaVVac).toBeCloseTo(320 * G0 * Math.log(11240 / 5240), 6);
    // After dropping the decoupler, three empty tanks, the first engine and two fins:
    expect(stats[1].startMass).toBe(3750);
    expect(stats[1].deltaVVac).toBeCloseTo(320 * G0 * Math.log(3750 / 1750), 6);
  });
});
