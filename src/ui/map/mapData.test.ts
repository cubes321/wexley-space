import { describe, expect, it } from 'vitest';
import type { VesselState, WorldState } from '../../core/types';
import { predictPatches } from '../../core/orbit';
import { HALDEN_SYSTEM } from '../../data/system';
import { formatDuration, formatUt } from './format';
import { computeMapInfo } from './mapData';

const sys = HALDEN_SYSTEM;
const brindle = sys.bodies.brindle;

/** A minimal vessel: the map reads only position, velocity, orbit and labels. */
function vessel(over: Partial<VesselState>): VesselState {
  return {
    id: 'v1',
    name: 'Intern One',
    parentBodyId: 'brindle',
    situation: 'flight',
    pos: { x: 0, y: 0 },
    vel: { x: 0, y: 0 },
    angle: 0,
    angVel: 0,
    throttle: 0,
    sasMode: 'off',
    sasTarget: 0,
    nextStage: 0,
    rootPartId: 'pod',
    parts: [],
    orbit: null,
    landedSurfaceAngle: null,
    launchUt: 0,
    ...over,
  };
}

function world(v: VesselState, ut: number): WorldState {
  return { ut, vessels: [v], activeVesselId: v.id, warpIndex: 0, nextVesselSeq: 2 };
}

describe('computeMapInfo', () => {
  it('80 km circular orbit on rails: period about 31.9 minutes (1915 s)', () => {
    const r = brindle.radius + 80_000;
    const ut = 600;
    const v = vessel({
      situation: 'rails',
      // Deliberately stale pos/vel: on rails the elements win.
      pos: { x: 1, y: 1 },
      vel: { x: 0, y: 0 },
      orbit: { a: r, e: 0, argPe: 0, meanAnomalyAtEpoch: Math.PI / 2, epoch: ut, dir: 1 },
    });
    const info = computeMapInfo(world(v, ut), sys, null);
    expect(info.period!).toBeCloseTo(2 * Math.PI * Math.sqrt(r ** 3 / brindle.mu), 6);
    expect(info.period!).toBeCloseTo(1915, 0);
    expect(info.altitude!).toBeCloseTo(80_000, 3);
    expect(info.apAltitude!).toBeCloseTo(80_000, 3);
    expect(info.peAltitude!).toBeCloseTo(80_000, 3);
    expect(info.eccentricity!).toBeLessThan(1e-9);
    expect(info.speed!).toBeCloseTo(Math.sqrt(brindle.mu / r), 6);
    expect(info.bodyName).toBe('Brindle');
  });

  it('reports the next SOI change and the time until it', () => {
    const pip = sys.bodies.pip;
    const rPe = brindle.radius + 80_000;
    const rAp = pip.orbit!.a;
    const a = (rPe + rAp) / 2;
    const tt = Math.PI * Math.sqrt(a ** 3 / brindle.mu);
    const argPe = Math.sqrt(brindle.mu / rAp ** 3) * tt - Math.PI;
    const sp = Math.sqrt(brindle.mu * (2 / rPe - 1 / a));
    const v = vessel({
      pos: { x: rPe * Math.cos(argPe), y: rPe * Math.sin(argPe) },
      vel: { x: -sp * Math.sin(argPe), y: sp * Math.cos(argPe) },
    });
    const patches = predictPatches(sys, 'brindle', { pos: v.pos, vel: v.vel }, 0, 4);
    const info = computeMapInfo(world(v, 0), sys, patches);
    expect(info.peAltitude!).toBeCloseTo(80_000, 0);
    expect(info.nextSoi?.kind).toBe('enter');
    expect(info.nextSoi?.bodyName).toBe('Pip');
    expect(info.nextSoi!.timeTo).toBeGreaterThan(0);
    expect(info.nextSoi!.timeTo).toBeLessThan(tt);
  });

  it('suborbital: the trajectory ends at the atmosphere', () => {
    const v = vessel({ pos: { x: 0, y: brindle.radius + 120_000 }, vel: { x: -800, y: 300 } });
    const patches = predictPatches(sys, 'brindle', { pos: v.pos, vel: v.vel }, 0, 4);
    const info = computeMapInfo(world(v, 0), sys, patches);
    expect(info.trajectoryEnd?.kind).toBe('atmosphere');
    expect(info.peAltitude!).toBeLessThan(0);
  });

  it('landed: position only, no orbit numbers', () => {
    const v = vessel({ situation: 'landed', pos: { x: 0, y: brindle.radius + 10 } });
    const info = computeMapInfo(world(v, 0), sys, null);
    expect(info.altitude!).toBeCloseTo(10);
    expect(info.apAltitude).toBeNull();
    expect(info.period).toBeNull();
  });

  it('no active vessel', () => {
    const info = computeMapInfo({ ut: 5, vessels: [], activeVesselId: null, warpIndex: 4, nextVesselSeq: 1 }, sys, null);
    expect(info.vesselName).toBeNull();
    expect(info.warpRate).toBe(10);
    // The warp buttons (Wave 4, S13 item 14) read the index and its limit.
    expect(info.warpIndex).toBe(4);
    expect(info.maxWarpIndex).toBe(10);
  });
});

describe('format', () => {
  it('durations', () => {
    expect(formatDuration(4.25)).toBe('4.3 s');
    expect(formatDuration(42)).toBe('42 s');
    expect(formatDuration(725)).toBe('12m 05s');
    expect(formatDuration(1915)).toBe('31m 55s');
    expect(formatDuration(3 * 3600 + 130)).toBe('3h 02m 10s');
    expect(formatDuration(4 * 86_400 + 3 * 3600 + 720)).toBe('4d 03h 12m');
    expect(formatDuration(Infinity)).toBe('—');
  });
  it('universal time', () => {
    expect(formatUt(0)).toBe('Day 1 · 00:00:00');
    expect(formatUt(86_400 + 3661)).toBe('Day 2 · 01:01:01');
  });
});
