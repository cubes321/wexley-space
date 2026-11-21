import { describe, expect, it } from 'vitest';
import type { VesselState } from '../../core/types';
import { vesselFromBlueprint } from '../../core/vessel/fromBlueprint';
import { PART_CATALOGUE } from '../../data/parts';
import { STARTER_ROCKET } from '../../data/starterRocket';
import { HALDEN_SYSTEM } from '../../data/system';
import { engineLevel, HEATING_FULL, HEATING_ONSET, plasmaLevel, PLASMA_SPEED_FULL, sampleFlight } from './flightSample';

const brindle = HALDEN_SYSTEM.bodies.brindle;

function rocket(): VesselState {
  const v = vesselFromBlueprint(STARTER_ROCKET, PART_CATALOGUE, 'v1');
  v.pos = { x: brindle.radius + 1000, y: 0 };
  v.vel = { x: 0, y: 0 };
  v.situation = 'flight';
  return v;
}
const lower = (v: VesselState) => v.parts.find((p) => p.id === 'engine-l')!;

describe('engineLevel', () => {
  it('falls back to inference when burning is absent', () => {
    const v = rocket();
    const e = lower(v);
    delete e.burning;
    v.throttle = 0.6;
    expect(engineLevel(v, e, PART_CATALOGUE)).toBe(0); // not ignited
    e.active = true;
    expect(engineLevel(v, e, PART_CATALOGUE)).toBeCloseTo(0.6);
    v.throttle = 0;
    expect(engineLevel(v, e, PART_CATALOGUE)).toBe(0);
  });

  it('inference needs reachable propellant', () => {
    const v = rocket();
    const e = lower(v);
    e.active = true;
    v.throttle = 1;
    for (const p of v.parts) if (p.id.startsWith('tank-l')) p.resources = {};
    expect(engineLevel(v, e, PART_CATALOGUE)).toBe(0);
  });

  it('burning=true wins even when inference would say no', () => {
    const v = rocket();
    const e = lower(v);
    e.active = false;
    e.burning = true;
    v.throttle = 0.5;
    expect(engineLevel(v, e, PART_CATALOGUE)).toBeCloseTo(0.5);
  });

  it('burning=false wins even when inference would say yes', () => {
    const v = rocket();
    const e = lower(v);
    e.active = true;
    e.burning = false;
    v.throttle = 1;
    expect(engineLevel(v, e, PART_CATALOGUE)).toBe(0);
  });

  it('non-engines are never burning', () => {
    const v = rocket();
    const pod = v.parts.find((p) => p.id === 'pod')!;
    pod.burning = true;
    expect(engineLevel(v, pod, PART_CATALOGUE)).toBe(0);
  });
});

describe('sampleFlight', () => {
  it('sums thrust from burning engines only', () => {
    const v = rocket();
    v.throttle = 1;
    expect(sampleFlight(v, brindle, 0, PART_CATALOGUE).liquidThrust).toBe(0);
    lower(v).active = true;
    const s = sampleFlight(v, brindle, 0, PART_CATALOGUE);
    expect(s.burning).toBe(1);
    expect(s.liquidThrust).toBeGreaterThan(100_000);
    expect(s.solidThrust).toBe(0);
  });

  it('a vessel moving with the rotating ground has no air speed', () => {
    const v = rocket();
    const w = (2 * Math.PI) / brindle.rotationPeriod;
    v.vel = { x: -w * v.pos.y, y: w * v.pos.x };
    const s = sampleFlight(v, brindle, 0, PART_CATALOGUE);
    expect(s.airSpeed).toBeLessThan(1e-6);
    expect(s.dynPressure).toBeLessThan(1e-6);
    expect(s.density).toBeGreaterThan(0.5);
  });
});

describe('plasmaLevel', () => {
  it('needs both heating and speed', () => {
    expect(plasmaLevel(HEATING_FULL * 10, 800)).toBe(0);
    expect(plasmaLevel(0, 2500)).toBe(0);
    expect(plasmaLevel(HEATING_FULL, PLASMA_SPEED_FULL)).toBe(1);
    expect(plasmaLevel(HEATING_ONSET, PLASMA_SPEED_FULL)).toBe(0);
  });
});
