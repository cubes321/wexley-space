import { describe, expect, it } from 'vitest';
import type { Blueprint } from '../../core/types';
import { PART_CATALOGUE as CAT } from '../../data/parts';
import { STARTER_ROCKET } from '../../data/starterRocket';
import { HALDEN_SYSTEM } from '../../data/system';
import { createBuilderStore } from './store';

function makeStore() {
  const launched: Blueprint[] = [];
  const store = createBuilderStore(CAT, HALDEN_SYSTEM, (bp) => launched.push(bp), null);
  return { store, launched };
}

const stages = (s: ReturnType<typeof makeStore>['store']) =>
  Object.fromEntries(s.design.value.parts.map((p) => [p.id, p.stage]));

describe('builder store', () => {
  it('starts with Intern One and launches a deep copy of it', () => {
    const { store, launched } = makeStore();
    expect(store.report.value.wetMass).toBe(11_240);
    expect(store.launch()).toBe(true);
    expect(launched).toHaveLength(1);
    expect(launched[0]).toEqual(STARTER_ROCKET);
    launched[0].parts[0].pos.x = 99;
    expect(store.design.value.parts[0].pos.x).toBe(0);
  });

  it('cancelling a pick-up puts the parts back exactly', () => {
    const { store } = makeStore();
    store.moveToStage(['chute'], 1);
    const before = store.design.value;
    expect(store.pickUpPart('decoupler')).toBe(true);
    expect(store.design.value.parts).toHaveLength(4);
    store.cancelHeld();
    expect(store.held.value).toBeNull();
    expect(store.design.value).toBe(before);
    expect(store.canUndo()).toBe(true); // the stage move, not the pick-up
  });

  it('binning a pick-up closes the stage gap it leaves', () => {
    const { store } = makeStore();
    store.moveToStage(['chute'], 1);
    store.pickUpPart('decoupler');
    expect(stages(store).chute).toBe(1); // stage 0 is empty while held
    store.discardHeld();
    expect(store.design.value.parts.map((p) => p.id)).toEqual(['pod', 'chute', 'tank-u', 'engine-u']);
    expect(stages(store)).toMatchObject({ chute: 0, 'engine-u': 0 });
  });

  it('refuses to launch an empty design', () => {
    const { store, launched } = makeStore();
    store.newDesign();
    expect(store.launch()).toBe(false);
    expect(launched).toHaveLength(0);
    expect(store.message.value?.kind).toBe('error');
  });
});
