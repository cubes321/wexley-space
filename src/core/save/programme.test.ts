import { describe, expect, it } from 'vitest';
import { loadFixture } from '../../app/fixtures';
import { PART_CATALOGUE } from '../../data/parts';
import { STARTER_ROCKET } from '../../data/starterRocket';
import { HALDEN_SYSTEM } from '../../data/system';
import type { ControlInput, WorldState } from '../types';
import { NEUTRAL_INPUT, PHYSICS_DT } from '../types';
import { createWorld } from '../world';
import {
  cloneState,
  DEFAULT_PROGRAMME_NAME,
  makeProgrammeSave,
  migrateSave,
  newProgrammeMeta,
  programmeFromText,
  programmeToText,
  PROGRAMME_VERSION,
  SaveError,
  serialize,
  type SaveCheck,
} from '.';

const HOME = HALDEN_SYSTEM.launchSite.bodyId;
const CHECK: SaveCheck = { system: HALDEN_SYSTEM, catalogue: PART_CATALOGUE };

/** An orbiting second stage plus a fresh rocket a few seconds into its ascent (in flight). */
function busyWorld() {
  const world = createWorld(HALDEN_SYSTEM, PART_CATALOGUE, loadFixture('orbit', HALDEN_SYSTEM, PART_CATALOGUE));
  world.spawnOnPad(STARTER_ROCKET);
  world.step(PHYSICS_DT, { ...NEUTRAL_INPUT, throttleSet: 1, stage: true });
  for (let i = 0; i < 180; i++) world.step(PHYSICS_DT, NEUTRAL_INPUT);
  return world;
}

const snapshot = (s: WorldState) => JSON.stringify(cloneState(s));

describe('programme saves (format version 2)', () => {
  it('round-trips through text unchanged', () => {
    const world = busyWorld();
    const meta = newProgrammeMeta('Project Upward', HOME);
    meta.stats.flightsLaunched = 2;
    const save = makeProgrammeSave(world.state, meta, 'Test', { anything: [1, 2] });
    const back = programmeFromText(programmeToText(save), HOME, CHECK);
    expect(back).toEqual(save);
    expect(back.version).toBe(PROGRAMME_VERSION);
    expect(programmeFromText(programmeToText(save, true), HOME, CHECK)).toEqual(save);
  });

  it('save -> load -> step equals step without saving, with several vessels', () => {
    const a = busyWorld();
    expect(a.state.vessels.length).toBeGreaterThanOrEqual(2);
    expect(a.state.vessels.some((v) => v.situation === 'flight')).toBe(true);
    expect(a.state.vessels.some((v) => v.situation === 'rails')).toBe(true);
    const text = programmeToText(makeProgrammeSave(a.state, newProgrammeMeta('X', HOME), 'mid-flight'));
    const b = createWorld(HALDEN_SYSTEM, PART_CATALOGUE, programmeFromText(text, HOME, CHECK).world);
    const inputs: ControlInput[] = [
      { ...NEUTRAL_INPUT, rotate: 0.3 },
      { ...NEUTRAL_INPUT, stage: true },
      { ...NEUTRAL_INPUT, throttleRate: -1 },
    ];
    for (let i = 0; i < 900; i++) {
      const input = inputs[Math.floor(i / 300)];
      const first = i % 300 === 0 ? input : { ...input, stage: false };
      a.step(PHYSICS_DT, first);
      b.step(PHYSICS_DT, first);
    }
    expect(snapshot(b.state)).toBe(snapshot(a.state));
  });

  it('migrates a version-1 save, inferring the statistics from its vessels', () => {
    const world = busyWorld();
    const v1 = serialize(world, 'Quicksave · yesterday');
    const migrated = migrateSave(JSON.parse(JSON.stringify(v1)), HOME, CHECK);
    expect(migrated.version).toBe(2);
    expect(migrated.format).toBe('wexley-programme');
    expect(migrated.label).toBe('Quicksave · yesterday (migrated)');
    expect(migrated.programme.name).toBe(DEFAULT_PROGRAMME_NAME);
    expect(migrated.world).toEqual(cloneState(world.state));
    // Two crewed vessels (both have the pod as their root), one of them on rails.
    expect(migrated.programme.stats.flightsLaunched).toBe(2);
    expect(migrated.programme.stats.orbitsAchieved).toBe(1);
    expect(migrated.programme.stats.bodiesVisited).toEqual([HOME]);
    expect(migrated.app).toBeNull();
  });

  it('reports bad saves with a message instead of failing later', () => {
    const good = makeProgrammeSave(busyWorld().state, newProgrammeMeta('X', HOME), 'ok');
    const mutate = (fn: (x: Record<string, unknown>) => void) => {
      const x = JSON.parse(programmeToText(good)) as Record<string, unknown>;
      fn(x);
      return () => migrateSave(x, HOME, CHECK);
    };
    expect(() => programmeFromText('{not json', HOME)).toThrow(SaveError);
    expect(() => migrateSave(42, HOME)).toThrow(/Not a save/);
    expect(mutate((x) => (x.version = 3))).toThrow(/newer edition/);
    expect(mutate((x) => delete x.version)).toThrow(/no version/);
    expect(mutate((x) => (x.format = 'other'))).toThrow(/Not a Wexley/);
    expect(mutate((x) => ((x.world as WorldState).ut = Number.NaN))).toThrow(/malformed/);
    expect(mutate((x) => ((x.world as WorldState).vessels[0].parentBodyId = 'atlantis'))).toThrow(/not in this star system/);
    expect(mutate((x) => ((x.world as WorldState).vessels[0].parts[0].defId = 'flux-capacitor'))).toThrow(/does not stock/);
    expect(mutate((x) => ((x.world as WorldState).activeVesselId = 'v99'))).toThrow(/active vessel/);
    expect(
      mutate((x) => {
        const w = x.world as WorldState;
        w.vessels[1].id = w.vessels[0].id;
      }),
    ).toThrow(/two vessels/);
  });

  it('repairs damaged metadata rather than refusing the whole programme', () => {
    const x = JSON.parse(programmeToText(makeProgrammeSave(busyWorld().state, newProgrammeMeta('X', HOME), 'ok'))) as Record<string, unknown>;
    x.programme = { name: '   ', stats: { flightsLaunched: -4, bodiesVisited: ['pip', 'nowhere', 'pip'], maxAltitude: 'high' } };
    const s = migrateSave(x, HOME, CHECK);
    expect(s.programme.name).toBe(DEFAULT_PROGRAMME_NAME);
    expect(s.programme.stats.flightsLaunched).toBe(0);
    expect(s.programme.stats.bodiesVisited).toEqual([HOME, 'pip']);
    expect(s.programme.stats.maxAltitude).toBe(0);
  });

  it('carries a career programme and its career data through a round trip (Wave 4)', () => {
    const meta = newProgrammeMeta('Wexley Career', HOME, 'career');
    const career = { version: 1, funds: 12_345, anything: ['opaque', { here: true }] };
    const save = makeProgrammeSave(busyWorld().state, meta, 'Career', null, career);
    const back = programmeFromText(programmeToText(save), HOME, CHECK);
    expect(back.programme.mode).toBe('career');
    expect(back.career).toEqual(career);
    expect(back).toEqual(save);
    career.funds = 0; // the save shares nothing with its arguments
    expect((back.career as { funds: number }).funds).toBe(12_345);
  });

  it('loads a version-2 save from before Wave 4 (no mode, no career) as a sandbox programme', () => {
    const x = JSON.parse(programmeToText(makeProgrammeSave(busyWorld().state, newProgrammeMeta('Old', HOME), 'ok'))) as Record<string, unknown>;
    delete (x.programme as Record<string, unknown>).mode;
    delete x.career;
    const s = migrateSave(x, HOME, CHECK);
    expect(s.programme.mode).toBe('sandbox');
    expect(s.career).toBeNull();
    // A sandbox programme never carries career data, whatever the file says.
    x.career = { funds: 1e9 };
    expect(migrateSave(x, HOME, CHECK).career).toBeNull();
  });
});
