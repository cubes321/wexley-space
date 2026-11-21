import { describe, expect, it } from 'vitest';
import { PART_CATALOGUE } from '../../data/parts';
import { STARTER_ROCKET } from '../../data/starterRocket';
import type { SimEvent, VesselState, WorldState } from '../types';
import { emptyWorldState } from '../world';
import { vesselFromBlueprint } from './fromBlueprint';
import { vesselMassProps } from './massProps';
import { destroyParts, fireNextStage } from './staging';
import { localToWorld } from './frame';

function flyingStarter(): { state: WorldState; v: VesselState } {
  const v = vesselFromBlueprint(STARTER_ROCKET, PART_CATALOGUE, 'v1');
  v.situation = 'flight';
  v.parentBodyId = 'brindle';
  v.pos = { x: 1000, y: 700_000 };
  v.vel = { x: -2000, y: 300 };
  v.angle = 0.3;
  v.angVel = 0.05;
  const state: WorldState = { ...emptyWorldState(), vessels: [v], activeVesselId: 'v1', nextVesselSeq: 2 };
  return { state, v };
}

function momentum(vessels: VesselState[]): { px: number; py: number; mx: number; my: number; m: number } {
  let px = 0;
  let py = 0;
  let mx = 0;
  let my = 0;
  let m = 0;
  for (const v of vessels) {
    const mass = vesselMassProps(v.parts, PART_CATALOGUE).mass;
    px += mass * v.vel.x;
    py += mass * v.vel.y;
    mx += mass * v.pos.x;
    my += mass * v.pos.y;
    m += mass;
  }
  return { px, py, mx, my, m };
}

describe('staging the starter rocket', () => {
  it('stage 0 ignites engine-l and nothing else', () => {
    const { state, v } = flyingStarter();
    const events: SimEvent[] = [];
    expect(fireNextStage(state, v, PART_CATALOGUE, events)).toBe(true);
    expect(events).toEqual([{ type: 'staged', ut: 0, vesselId: 'v1', stage: 0 }]);
    expect(v.parts.filter((p) => p.active).map((p) => p.id)).toEqual(['engine-l']);
    expect(v.nextStage).toBe(1);
    expect(state.vessels).toHaveLength(1);
  });

  it('stage 1 splits off the decoupler, three tanks, engine and fins, conserving momentum', () => {
    const { state, v } = flyingStarter();
    const events: SimEvent[] = [];
    fireNextStage(state, v, PART_CATALOGUE, events);
    const before = momentum(state.vessels);
    // Where every part is in the world before the split.
    const com = vesselMassProps(v.parts, PART_CATALOGUE).com;
    const worldBefore = new Map(v.parts.map((p) => [p.id, localToWorld(v, com, p.pos)]));

    fireNextStage(state, v, PART_CATALOGUE, events);
    expect(state.vessels).toHaveLength(2);
    const [upper, lower] = state.vessels;
    expect(upper.id).toBe('v1');
    expect(lower.id).toBe('v2');
    expect(state.nextVesselSeq).toBe(3);
    expect(events.map((e) => e.type)).toEqual(['staged', 'staged', 'vesselSplit']);
    expect(events[2]).toMatchObject({ vesselId: 'v1', newVesselId: 'v2' });

    expect(upper.parts.map((p) => p.id).sort()).toEqual(['chute', 'engine-u', 'pod', 'tank-u']);
    expect(lower.parts.map((p) => p.id).sort()).toEqual(
      ['decoupler', 'engine-l', 'fin-left', 'fin-right', 'tank-l1', 'tank-l2', 'tank-l3'].sort(),
    );
    expect(lower.rootPartId).toBe('decoupler');
    expect(lower.parts.find((p) => p.id === 'decoupler')!.parentId).toBeNull();
    expect(upper.parts.find((p) => p.id === 'engine-u')!.active).toBe(true);
    expect(upper.nextStage).toBe(2);
    expect(lower.nextStage).toBe(2);

    // Mass, momentum and centre of mass are all conserved by the split.
    const after = momentum(state.vessels);
    expect(after.m).toBeCloseTo(before.m, 9);
    expect(after.px).toBeCloseTo(before.px, 3);
    expect(after.py).toBeCloseTo(before.py, 3);
    expect(after.mx / after.m).toBeCloseTo(before.mx / before.m, 6);
    expect(after.my / after.m).toBeCloseTo(before.my / before.m, 6);

    // No part moved.
    for (const half of [upper, lower]) {
      const c = vesselMassProps(half.parts, PART_CATALOGUE).com;
      for (const p of half.parts) {
        const w = localToWorld(half, c, p.pos);
        expect(w.x).toBeCloseTo(worldBefore.get(p.id)!.x, 6);
        expect(w.y).toBeCloseTo(worldBefore.get(p.id)!.y, 6);
      }
    }

    // The halves separate along the stack at the ejection impulse shared by mass.
    const mu = vesselMassProps(upper.parts, PART_CATALOGUE).mass;
    const ml = vesselMassProps(lower.parts, PART_CATALOGUE).mass;
    const rel = { x: upper.vel.x - lower.vel.x, y: upper.vel.y - lower.vel.y };
    const sep = { x: upper.pos.x - lower.pos.x, y: upper.pos.y - lower.pos.y };
    const sepLen = Math.hypot(sep.x, sep.y);
    const closing = (rel.x * sep.x + rel.y * sep.y) / sepLen;
    // Rigid rotation contributes nothing along the line between the halves.
    expect(closing).toBeCloseTo(3000 / mu + 3000 / ml, 6);
  });

  it('stage 2 deploys the parachute, and then there are no stages left', () => {
    const { state, v } = flyingStarter();
    const events: SimEvent[] = [];
    fireNextStage(state, v, PART_CATALOGUE, events);
    fireNextStage(state, v, PART_CATALOGUE, events);
    fireNextStage(state, v, PART_CATALOGUE, events);
    expect(v.parts.find((p) => p.id === 'chute')!.active).toBe(true);
    expect(fireNextStage(state, v, PART_CATALOGUE, events)).toBe(false);
  });
});

describe('destroyParts', () => {
  it('takes the part and its descendants, keeping the rest in place', () => {
    const { v } = flyingStarter();
    const events: SimEvent[] = [];
    const com = vesselMassProps(v.parts, PART_CATALOGUE).com;
    const podBefore = localToWorld(v, com, v.parts.find((p) => p.id === 'pod')!.pos);
    expect(destroyParts(v, ['tank-l2'], PART_CATALOGUE, 5, events)).toBe(false);
    expect(events.filter((e) => e.type === 'partDestroyed').map((e) => (e as { partId: string }).partId)).toEqual(
      ['tank-l2', 'tank-l3', 'engine-l', 'fin-left', 'fin-right'],
    );
    const com2 = vesselMassProps(v.parts, PART_CATALOGUE).com;
    const podAfter = localToWorld(v, com2, v.parts.find((p) => p.id === 'pod')!.pos);
    expect(podAfter.x).toBeCloseTo(podBefore.x, 9);
    expect(podAfter.y).toBeCloseTo(podBefore.y, 9);
  });

  it('reports the vessel lost when the root goes', () => {
    const { v } = flyingStarter();
    expect(destroyParts(v, ['pod'], PART_CATALOGUE, 0, [])).toBe(true);
  });
});
