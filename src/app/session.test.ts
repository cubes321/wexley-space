import { describe, expect, it } from 'vitest';
import { NEUTRAL_INPUT, PHYSICS_DT } from '../core/types';
import { createWorld } from '../core/world';
import { PART_CATALOGUE } from '../data/parts';
import { STARTER_ROCKET } from '../data/starterRocket';
import { HALDEN_SYSTEM } from '../data/system';
import { GameSession, STORAGE_KEYS, type KeyValueStore } from './session';

function memoryStore(): KeyValueStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
}

function setup() {
  const world = createWorld(HALDEN_SYSTEM, PART_CATALOGUE);
  const store = memoryStore();
  const session = new GameSession(world, store);
  return { world, store, session };
}

const fly = (world: ReturnType<typeof createWorld>, seconds: number) => {
  world.step(PHYSICS_DT, { ...NEUTRAL_INPUT, stage: true, throttleSet: 1 });
  for (let i = 0; i < seconds * 60; i++) world.step(PHYSICS_DT, NEUTRAL_INPUT);
};

describe('game session', () => {
  it('launch autosaves on the pad, and revert to launch restores it', () => {
    const { world, store, session } = setup();
    session.launchRocket(STARTER_ROCKET);
    expect(store.data.get(STORAGE_KEYS.latest)).toBe('auto');
    const onPad = JSON.parse(JSON.stringify(world.state));
    fly(world, 5);
    expect(world.state.vessels[0].situation).toBe('flight');
    expect(session.revertToLaunch()).toBe(true);
    expect(world.state).toEqual(onPad);
  });

  it('revert to builder removes the rocket, and recovery needs a landed vessel', () => {
    const { world, session } = setup();
    session.launchRocket(STARTER_ROCKET);
    expect(session.canRecover).toBe(true);
    fly(world, 3);
    expect(session.canRecover).toBe(false);
    expect(session.recover()).toBe(false);
    expect(session.revertToBuilder()).toBe(true);
    expect(world.state.vessels).toEqual([]);
  });

  it('a second launch clears the old rocket off the pad', () => {
    const { world, session } = setup();
    session.launchRocket(STARTER_ROCKET);
    session.launchRocket(STARTER_ROCKET);
    expect(world.state.vessels).toHaveLength(1);
    expect(world.state.activeVesselId).toBe('v2');
  });

  it('recovering a landed rocket posts a memo and removes it', () => {
    const { world, session } = setup();
    session.launchRocket(STARTER_ROCKET);
    session.observe();
    expect(session.recover()).toBe(true);
    expect(world.state.vessels).toEqual([]);
    expect(session.memo.value?.subject).toMatch(/Intern One/);
  });

  it('quicksave / quickload and continue round-trip the world', () => {
    const { world, session, store } = setup();
    session.launchRocket(STARTER_ROCKET);
    fly(world, 2);
    expect(session.quicksave()).toMatch(/Quicksaved/);
    const saved = JSON.parse(JSON.stringify(world.state));
    fly(world, 2);
    expect(session.quickload()).toMatch(/complete/);
    expect(world.state).toEqual(saved);
    expect(session.canRevertToLaunch).toBe(true);

    // A fresh session (page reload) continues from the newest save.
    const world2 = createWorld(HALDEN_SYSTEM, PART_CATALOGUE);
    const again = new GameSession(world2, store);
    expect(again.continueLabel).toMatch(/Quicksave/);
    expect(again.continueGame()).toBe(true);
    expect(world2.state).toEqual(saved);
    expect(again.canRevertToLaunch).toBe(true);
  });

  it('quickload with nothing saved changes nothing', () => {
    const { world, session } = setup();
    expect(session.quickload()).toMatch(/No quicksave/);
    expect(world.state.vessels).toEqual([]);
    expect(session.continueGame()).toBe(false);
  });
});
