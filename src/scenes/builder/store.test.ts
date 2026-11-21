import { describe, expect, it } from 'vitest';
import type { Blueprint } from '../../core/types';
import { PART_CATALOGUE as CAT } from '../../data/parts';
import { STARTER_ROCKET } from '../../data/starterRocket';
import { HALDEN_SYSTEM } from '../../data/system';
import { createBuilderStore } from './store';
import type { CareerPort } from '../../career/port';
import { blueprintCost, partPrice } from '../../career/economy';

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

describe('builder store: career mode (S12)', () => {
  const port = (funds: number, locked: string[] = []): CareerPort => ({
    funds,
    science: 0,
    partPrice: (def) => partPrice(def),
    lockedReason: (id) => (locked.includes(id) ? 'Not approved.' : null),
    checkLaunch: (bp) => {
      const cost = blueprintCost(bp, CAT);
      const bad = bp.parts.find((p) => locked.includes(p.defId));
      if (bad) return { ok: false, cost, reason: `${bad.defId} is locked` };
      return cost > funds ? { ok: false, cost, reason: 'Over budget' } : { ok: true, cost };
    },
    recoveryEstimate: () => null,
  });

  it('in sandbox there is no budget and nothing changes', () => {
    const { store } = makeStore();
    expect(store.career()).toBeNull();
    expect(store.budget.value).toBeNull();
  });

  it('shows the cost and what is left, and refuses a launch it cannot afford', () => {
    const launched: Blueprint[] = [];
    let funds = 10_000;
    const store = createBuilderStore(CAT, HALDEN_SYSTEM, (bp) => launched.push(bp), null, () => port(funds));
    expect(store.budget.value).toMatchObject({ funds: 10_000, cost: 19_900, left: -9_900, ok: false });
    expect(store.launch()).toBe(false);
    expect(launched).toHaveLength(0);
    expect(store.message.value).toEqual({ text: 'Over budget', kind: 'error' });
    funds = 50_000;
    store.loadInternOne(); // any design change re-reads the career
    expect(store.budget.value).toMatchObject({ cost: 19_900, left: 30_100, ok: true });
    expect(store.launch()).toBe(true);
    expect(launched).toHaveLength(1);
  });

  it('a rocket with a locked part is refused with the reason', () => {
    const store = createBuilderStore(CAT, HALDEN_SYSTEM, () => {}, null, () => port(1e6, ['fin-s']));
    expect(store.budget.value).toMatchObject({ ok: false, reason: 'fin-s is locked' });
    expect(store.launch()).toBe(false);
  });
});
