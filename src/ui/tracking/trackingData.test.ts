import { describe, expect, it } from 'vitest';
import { loadFixture } from '../../app/fixtures';
import type { WorldState } from '../../core/types';
import { createWorld } from '../../core/world';
import { PART_CATALOGUE } from '../../data/parts';
import { STARTER_ROCKET } from '../../data/starterRocket';
import { HALDEN_SYSTEM } from '../../data/system';
import { orbitSchematic } from '../../render/tracking/schematic';
import { filterRows, formatAltitude, formatClock, formatMet, formatOrbitSummary, sortRows, trackingRows } from './trackingData';

/** The orbit fixture's stage (v1), a rocket on the pad (v2) and a piece of debris (v3: a lone tank). */
function fleet(): WorldState {
  const world = createWorld(HALDEN_SYSTEM, PART_CATALOGUE, loadFixture('orbit', HALDEN_SYSTEM, PART_CATALOGUE));
  world.spawnOnPad(STARTER_ROCKET);
  const s = world.state;
  const debris = JSON.parse(JSON.stringify(s.vessels[0])) as WorldState['vessels'][number];
  debris.id = 'v3';
  debris.name = 'Intern One (spin-off)';
  debris.parts = debris.parts.filter((p) => p.id === 'tank-u').map((p) => ({ ...p, parentId: null }));
  debris.rootPartId = 'tank-u';
  s.vessels.push(debris);
  s.activeVesselId = null;
  return s;
}

describe('tracking station rows', () => {
  it('describes each vessel: situation, body, apsides, mission time, debris', () => {
    const rows = trackingRows(fleet(), HALDEN_SYSTEM, PART_CATALOGUE);
    expect(rows.map((r) => [r.id, r.status, r.crewed])).toEqual([
      ['v1', 'Orbiting', true],
      ['v2', 'Landed', true],
      ['v3', 'Orbiting', false],
    ]);
    const orbiter = rows[0];
    expect(orbiter.bodyName).toBe('Brindle');
    expect(orbiter.ap).toBeCloseTo(80_000, -1);
    expect(orbiter.pe).toBeCloseTo(80_000, -1);
    expect(orbiter.period).toBeGreaterThan(1000);
    expect(formatOrbitSummary(orbiter)).toBe('Ap 80 km × Pe 80 km');
    expect(formatOrbitSummary(rows[1])).toMatch(/^Alt /);
  });

  it('sorts and filters', () => {
    const rows = trackingRows(fleet(), HALDEN_SYSTEM, PART_CATALOGUE);
    expect(filterRows(rows, { hideDebris: true }).map((r) => r.id)).toEqual(['v1', 'v2']);
    expect(filterRows(rows, { hideDebris: false, text: 'spin' }).map((r) => r.id)).toEqual(['v3']);
    expect(sortRows(rows, 'status').map((r) => r.status)).toEqual(['Landed', 'Orbiting', 'Orbiting']);
    expect(sortRows(rows, 'met', true)[0].id).toBe('v1');
  });

  it('formats numbers', () => {
    expect(formatAltitude(512.4)).toBe('512 m');
    expect(formatAltitude(92_140)).toBe('92.1 km');
    expect(formatAltitude(1_204_000)).toBe('1,204 km');
    expect(formatMet(3725)).toBe('T+ 01:02:05');
    expect(formatMet(90_000)).toBe('T+ 1d 01:00:00');
    expect(formatClock(0)).toBe('Day 1 · 00:00:00');
  });
});

describe('schematic orbit picture', () => {
  it('fits a circular orbit in the box with the body inside it', () => {
    const s = fleet();
    const v = s.vessels[0];
    const pic = orbitSchematic(v, HALDEN_SYSTEM.bodies.brindle, s.ut, 200);
    expect(pic.closed).toBe(true);
    expect(pic.suborbital).toBe(false);
    expect(pic.path).toMatch(/^M.* Z$/);
    expect(pic.bodyR).toBeLessThan(92);
    expect(pic.atmosphereR!).toBeGreaterThan(pic.bodyR);
    // The vessel is straight above the centre (the fixture puts it on +y).
    expect(pic.vessel.x).toBeCloseTo(100, 5);
    expect(pic.vessel.y).toBeLessThan(100 - pic.atmosphereR!);
    expect(pic.ap).toBeNull(); // circular: no apsides to mark
  });

  it('draws a landed vessel on the surface and no orbit', () => {
    const s = fleet();
    const pic = orbitSchematic(s.vessels[1], HALDEN_SYSTEM.bodies.brindle, s.ut, 200);
    expect(pic.path).toBeNull();
    expect(pic.landed).toBe(true);
    const r = Math.hypot(pic.vessel.x - 100, pic.vessel.y - 100);
    expect(r).toBeCloseTo(pic.bodyR, 0);
  });

  it('marks the apsides of an eccentric orbit and keeps them inside the box', () => {
    const s = fleet();
    const v = s.vessels[0];
    v.situation = 'flight';
    v.vel = { x: v.vel.x * 1.1, y: 0 };
    const pic = orbitSchematic(v, HALDEN_SYSTEM.bodies.brindle, s.ut, 200);
    expect(pic.ap).not.toBeNull();
    expect(pic.pe).not.toBeNull();
    for (const p of [pic.ap!, pic.pe!]) {
      expect(p.x).toBeGreaterThan(0);
      expect(p.x).toBeLessThan(200);
      expect(p.y).toBeGreaterThan(0);
      expect(p.y).toBeLessThan(200);
    }
  });
});
