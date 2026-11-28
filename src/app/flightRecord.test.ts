import { describe, expect, it } from 'vitest';
import { NEUTRAL_INPUT, PHYSICS_DT } from '../core/types';
import { createWorld } from '../core/world';
import { PART_CATALOGUE } from '../data/parts';
import { STARTER_ROCKET } from '../data/starterRocket';
import { HALDEN_SYSTEM } from '../data/system';
import { loadFixture } from './fixtures';
import { flightMemo, lastSeenAt, newRecord, observeRecord } from './flightRecord';
import { bodyRotationAngle } from '../core/bodies/surface';

describe('flight record', () => {
  it('tracks peak altitude and speed on the way up, and not on the pad', () => {
    const w = createWorld(HALDEN_SYSTEM, PART_CATALOGUE);
    w.spawnOnPad(STARTER_ROCKET);
    const rec = newRecord(w.state.vessels[0]);
    observeRecord(rec, w.state, HALDEN_SYSTEM);
    expect(rec.topSpeed).toBe(0);
    w.step(PHYSICS_DT, { ...NEUTRAL_INPUT, stage: true, throttleSet: 1 });
    for (let i = 0; i < 600; i++) {
      w.step(PHYSICS_DT, NEUTRAL_INPUT);
      observeRecord(rec, w.state, HALDEN_SYSTEM);
    }
    expect(rec.maxAltitude).toBeGreaterThan(1000);
    expect(rec.topSpeed).toBeGreaterThan(50);
    expect(rec.reachedSpace).toBe(false);
    expect(rec.reachedOrbit).toBe(false);
  });

  it('remembers where the vessel was last seen, turning with the body (the flight view after a crash seen from the map)', () => {
    const w = createWorld(HALDEN_SYSTEM, PART_CATALOGUE);
    w.spawnOnPad(STARTER_ROCKET);
    const v = w.state.vessels[0];
    const rec = newRecord(v);
    expect(lastSeenAt(rec, HALDEN_SYSTEM, 0)).toBeNull();
    observeRecord(rec, w.state, HALDEN_SYSTEM);
    const now = lastSeenAt(rec, HALDEN_SYSTEM, w.state.ut)!;
    expect(now.body.id).toBe(v.parentBodyId);
    expect(Math.hypot(now.pos.x - v.pos.x, now.pos.y - v.pos.y)).toBeLessThan(1);
    // An hour later the vessel is gone, but the place has turned with the ground.
    const later = lastSeenAt(rec, HALDEN_SYSTEM, w.state.ut + 3600)!;
    const turn = bodyRotationAngle(now.body, w.state.ut + 3600) - bodyRotationAngle(now.body, w.state.ut);
    const angle = (p: { x: number; y: number }) => Math.atan2(p.y, p.x);
    expect(Math.abs(Math.sin(angle(later.pos) - angle(now.pos) - turn))).toBeLessThan(1e-9);
    expect(lastSeenAt({ ...rec, last: undefined }, HALDEN_SYSTEM, 0)).toBeNull();
  });

  it('notices an orbit', () => {
    const state = loadFixture('orbit', HALDEN_SYSTEM, PART_CATALOGUE);
    const rec = newRecord(state.vessels[0]);
    observeRecord(rec, state, HALDEN_SYSTEM);
    expect(rec.reachedOrbit).toBe(true);
    expect(rec.maxAltitude).toBeCloseTo(80_000, 0);
  });

  it('writes a memo for a recovery and for a loss', () => {
    const state = loadFixture('orbit', HALDEN_SYSTEM, PART_CATALOGUE);
    const rec = newRecord(state.vessels[0]);
    observeRecord(rec, state, HALDEN_SYSTEM);
    const ok = flightMemo(rec, HALDEN_SYSTEM, { kind: 'recovered' });
    expect(ok.lines.join(' ')).toMatch(/Orbit: achieved/);
    expect(ok.lines.join(' ')).toMatch(/recovered on Brindle/);
    const lost = flightMemo({ ...rec, reachedOrbit: false, reachedSpace: false }, HALDEN_SYSTEM, { kind: 'lost', reason: 'crashed' });
    expect(lost.title).toBe('Incident report');
    expect(lost.lines.join(' ')).toMatch(/not achieved/);
  });
});
