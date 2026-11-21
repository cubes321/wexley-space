import { describe, expect, it } from 'vitest';
import { loadFixture } from '../app/fixtures';
import type { SimEvent, VesselState, WorldState } from '../core/types';
import { createWorld } from '../core/world';
import { PART_CATALOGUE } from '../data/parts';
import { STARTER_ROCKET } from '../data/starterRocket';
import { HALDEN_SYSTEM } from '../data/system';
import {
  abandonContract,
  acceptContract,
  contractEvent,
  declineContract,
  meets,
  observeContracts,
  onStableOrbit,
  refreshOffers,
  REOFFER_DELAY,
  type ContractCondition,
  type ContractDef,
  type Fact,
} from './contracts';
import { MILESTONES } from './data/milestones';
import { newCareer } from './index';
import type { CareerState } from './types';

const ctx = { system: HALDEN_SYSTEM, catalogue: PART_CATALOGUE };
const brindle = HALDEN_SYSTEM.bodies.brindle;
const fixture = (name: Parameters<typeof loadFixture>[0]): WorldState => loadFixture(name, HALDEN_SYSTEM, PART_CATALOGUE);
const activeOf = (s: WorldState): VesselState => s.vessels.find((v) => v.id === s.activeVesselId)!;

/** A pad world, with the rocket lifted straight up to `alt` metres (in flight, at rest). */
function lifted(alt: number): WorldState {
  const world = createWorld(HALDEN_SYSTEM, PART_CATALOGUE);
  world.spawnOnPad(STARTER_ROCKET);
  const v = activeOf(world.state);
  const r = Math.hypot(v.pos.x, v.pos.y);
  const k = (brindle.radius + alt) / r;
  v.pos = { x: v.pos.x * k, y: v.pos.y * k };
  v.vel = { x: 0, y: 0 };
  v.situation = 'flight';
  v.landedSurfaceAngle = null;
  return world.state;
}

const facts = (events: SimEvent[], id: string): Fact[] =>
  events.flatMap((e): Fact[] =>
    e.type === 'soiChanged' && e.vesselId === id
      ? [{ vesselId: id, kind: 'soi' as const, body: e.to }]
      : e.type === 'landed' && e.vesselId === id
        ? [{ vesselId: id, kind: 'landed' as const, body: e.bodyId }]
        : [],
  );

describe('contract conditions', () => {
  it('altitude: above the mark over the right body, in flight', () => {
    const cond: ContractCondition = { kind: 'altitude', body: 'brindle', min: 10_000 };
    expect(meets(cond, activeOf(lifted(9_000)), [], ctx, 0)).toBe(false);
    expect(meets(cond, activeOf(lifted(11_000)), [], ctx, 0)).toBe(true);
    expect(meets({ ...cond, body: 'pip' }, activeOf(lifted(11_000)), [], ctx, 0)).toBe(false);
    expect(meets(cond, activeOf(fixture('pad')), [], ctx, 0)).toBe(false); // landed never counts
  });

  it('space: above the atmosphere', () => {
    const cond: ContractCondition = { kind: 'space', body: 'brindle' };
    expect(meets(cond, activeOf(lifted(brindle.atmosphere!.height - 100)), [], ctx, 0)).toBe(false);
    expect(meets(cond, activeOf(lifted(brindle.atmosphere!.height + 100)), [], ctx, 0)).toBe(true);
  });

  it('orbit: stable around the body, not a sub-orbital lob', () => {
    const cond: ContractCondition = { kind: 'orbit', body: 'brindle' };
    const orbit = fixture('orbit');
    expect(meets(cond, activeOf(orbit), [], ctx, orbit.ut)).toBe(true);
    const up = lifted(100_000); // at rest 100 km up: falls straight down
    expect(meets(cond, activeOf(up), [], ctx, 0)).toBe(false);
    const pip = fixture('pip-orbit');
    expect(meets({ kind: 'orbit', body: 'pip' }, activeOf(pip), [], ctx, pip.ut)).toBe(true);
    expect(meets(cond, activeOf(pip), [], ctx, pip.ut)).toBe(false);
    const transfer = fixture('transfer'); // a high ellipse out to Pip, inside Brindle's sphere of influence
    expect(onStableOrbit(activeOf(transfer), brindle, transfer.ut)).toBe(true);
  });

  it('soi: inside the sphere of influence now, or entered this frame', () => {
    const cond: ContractCondition = { kind: 'soi', body: 'pip' };
    const pip = fixture('pip-orbit');
    expect(meets(cond, activeOf(pip), [], ctx, 0)).toBe(true);
    const orbit = fixture('orbit');
    const v = activeOf(orbit);
    expect(meets(cond, v, [], ctx, 0)).toBe(false);
    // Passed through within one frame: the event alone is enough.
    const e: SimEvent[] = [{ type: 'soiChanged', ut: 1, vesselId: v.id, from: 'brindle', to: 'pip' }];
    expect(meets(cond, v, facts(e, v.id), ctx, 0)).toBe(true);
  });

  it('landed: away from home by state; at home only by a touchdown (not the pad)', () => {
    const pipLanded = fixture('pip-landed');
    expect(meets({ kind: 'landed', body: 'pip' }, activeOf(pipLanded), [], ctx, 0)).toBe(true);
    expect(meets({ kind: 'landed', body: 'ochre' }, activeOf(pipLanded), [], ctx, 0)).toBe(false);
    const pad = activeOf(fixture('pad'));
    expect(meets({ kind: 'landed', body: 'brindle' }, pad, [], ctx, 0)).toBe(false);
    const e: SimEvent[] = [{ type: 'landed', ut: 1, vesselId: pad.id, bodyId: 'brindle', speed: 4 }];
    expect(meets({ kind: 'landed', body: 'brindle' }, pad, facts(e, pad.id), ctx, 0)).toBe(true);
  });

  it('recovered: only from a recovery', () => {
    const pad = activeOf(fixture('pad'));
    expect(meets({ kind: 'recovered' }, pad, [], ctx, 0)).toBe(false);
    expect(meets({ kind: 'recovered' }, pad, [{ vesselId: pad.id, kind: 'recovered', body: 'brindle' }], ctx, 0)).toBe(true);
  });
});

describe('the milestone ladder', () => {
  it('has about a dozen contracts with unique ids, known bodies and prerequisites that exist', () => {
    expect(MILESTONES.length).toBeGreaterThanOrEqual(12);
    const ids = new Set(MILESTONES.map((m) => m.id));
    expect(ids.size).toBe(MILESTONES.length);
    for (const m of MILESTONES) {
      for (const r of m.requires ?? []) expect(ids.has(r), `${m.id} requires ${r}`).toBe(true);
      for (const c of m.conditions) if ('body' in c) expect(HALDEN_SYSTEM.bodies[c.body], `${m.id}: ${c.body}`).toBeTruthy();
      expect(m.reward).toBeGreaterThan(m.advance);
    }
  });

  it('the first rung needs a real climb: the pad itself is well above sea level', () => {
    const first = MILESTONES.find((m) => m.id === 'm-first-flight')!.conditions[0] as Extract<ContractCondition, { kind: 'altitude' }>;
    const pad = activeOf(fixture('pad'));
    const padAltitude = Math.hypot(pad.pos.x, pad.pos.y) - brindle.radius;
    expect(padAltitude).toBeGreaterThan(1_000);
    expect(first.min - padAltitude).toBeGreaterThan(1_000);
    expect(meets(first, activeOf(lifted(padAltitude + 50)), [], ctx, 0)).toBe(false);
  });

  it('a new career has the first rungs on offer, nothing active', () => {
    const c = newCareer();
    expect(c.contracts.list.map((x) => x.id)).toEqual(['m-first-flight', 'm-ten-km', 'm-space', 'm-orbit']);
    expect(c.contracts.list.every((x) => x.status === 'offered')).toBe(true);
  });
});

describe('accepting, declining and abandoning', () => {
  it('accepting pays the advance; it cannot be accepted twice', () => {
    const c = newCareer();
    const f = c.funds;
    const r = acceptContract(c, 'm-orbit', 10);
    expect(r.ok).toBe(true);
    expect(c.funds).toBe(f + 5_000);
    expect(c.contracts.list.find((x) => x.id === 'm-orbit')).toMatchObject({ status: 'active', acceptedUt: 10 });
    expect(acceptContract(c, 'm-orbit', 11).ok).toBe(false);
    expect(c.funds).toBe(f + 5_000);
  });

  it('a declined milestone comes back on offer a day later', () => {
    const c = newCareer();
    expect(declineContract(c, 'm-space', 100).ok).toBe(true);
    expect(refreshOffers(c, 100 + REOFFER_DELAY - 1)).toEqual([]);
    const n = refreshOffers(c, 100 + REOFFER_DELAY);
    expect(n.map((x) => x.contractId)).toEqual(['m-space']);
    expect(c.contracts.list.find((x) => x.id === 'm-space')!.status).toBe('offered');
  });

  it('abandoning an active contract returns the advance', () => {
    const c = newCareer();
    const f = c.funds;
    acceptContract(c, 'm-space', 0);
    expect(abandonContract(c, 'm-space', 5).ok).toBe(true);
    expect(c.funds).toBe(f);
    expect(c.contracts.list.find((x) => x.id === 'm-space')!.status).toBe('declined');
  });
});

/** Put one custom contract on the books and accept it. */
function withContract(def: Partial<ContractDef> & Pick<ContractDef, 'conditions'>): CareerState {
  const c = newCareer();
  c.contracts.list.push({
    id: 'test',
    def: { id: 'test', kind: 'generated', title: 'Test', memo: '', from: 'QA', advance: 0, reward: 1_000, ...def },
    status: 'offered',
    offeredUt: 0,
    progress: def.conditions.map(() => ({ done: false })),
    ...(def.sequence ? { vessels: [] } : {}),
  });
  acceptContract(c, 'test', 0);
  return c;
}

describe('progress and completion', () => {
  it('completes when the conditions hold, pays the reward, records the vessel, and offers the next rungs', () => {
    const c = newCareer();
    acceptContract(c, 'm-orbit', 0);
    const f = c.funds;
    const orbit = fixture('orbit');
    const n = observeContracts(c, orbit, [], ctx);
    const entry = c.contracts.list.find((x) => x.id === 'm-orbit')!;
    expect(entry.status).toBe('completed');
    expect(entry.progress[0]).toMatchObject({ done: true, vesselId: orbit.activeVesselId });
    expect(c.funds).toBe(f + 20_000);
    expect(n.map((x) => x.text).join(' ')).toMatch(/Contract complete: Sustained Elevation/);
    expect(n.filter((x) => x.text.startsWith('New contract')).map((x) => x.contractId)).toEqual(['m-return', 'm-pip-flyby']);
    // Completing it again does nothing.
    expect(observeContracts(c, orbit, [], ctx)).toEqual([]);
    expect(c.funds).toBe(f + 20_000);
  });

  it('only crewed vessels count: a spent stage at altitude does not', () => {
    const c = newCareer();
    acceptContract(c, 'm-ten-km', 0);
    const s = lifted(12_000);
    const v = activeOf(s);
    // Keep only the lower stage: rooted at the decoupler, no command part.
    v.parts = v.parts.filter((p) => ['decoupler', 'tank-l1', 'tank-l2', 'tank-l3', 'engine-l', 'fin-left', 'fin-right'].includes(p.id));
    v.rootPartId = 'decoupler';
    v.parts.find((p) => p.id === 'decoupler')!.parentId = null;
    observeContracts(c, s, [], ctx);
    expect(c.contracts.list.find((x) => x.id === 'm-ten-km')!.status).toBe('active');
  });

  it('several contracts at once, each tracking its own vessel and time', () => {
    const c = newCareer();
    for (const id of ['m-first-flight', 'm-ten-km', 'm-space']) acceptContract(c, id, 0);
    const s = lifted(20_000);
    s.ut = 42;
    observeContracts(c, s, [], ctx);
    const st = (id: string) => c.contracts.list.find((x) => x.id === id)!;
    expect(st('m-first-flight').status).toBe('completed');
    expect(st('m-ten-km')).toMatchObject({ status: 'completed', progress: [{ done: true, ut: 42 }] });
    expect(st('m-space').status).toBe('active');
  });

  it('a sequence must be done in order by one vessel; a lost vessel loses its progress', () => {
    const c = withContract({ sequence: true, conditions: [{ kind: 'orbit', body: 'brindle' }, { kind: 'recovered' }] });
    const orbit = fixture('orbit');
    const v = activeOf(orbit);
    // Recovering a vessel that never orbited does nothing.
    const pad = activeOf(fixture('pad'));
    contractEvent(c, { type: 'recovered', ut: 1, vesselId: 'other', bodyId: 'brindle' }, ctx, { ...pad, id: 'other' });
    expect(c.contracts.list.at(-1)!.status).toBe('active');
    // Orbit: first step done by v.
    observeContracts(c, orbit, [], ctx);
    expect(c.contracts.list.at(-1)!.progress.map((p) => p.done)).toEqual([true, false]);
    // v is lost: back to nothing.
    contractEvent(c, { type: 'lost', ut: 5, vesselId: v.id }, ctx);
    expect(c.contracts.list.at(-1)!.progress.map((p) => p.done)).toEqual([false, false]);
    // Orbit again, then recovered: complete.
    observeContracts(c, orbit, [], ctx);
    const f = c.funds;
    const home: VesselState = { ...pad, id: v.id, name: v.name };
    const n = contractEvent(c, { type: 'recovered', ut: 9, vesselId: v.id, bodyId: 'brindle' }, ctx, home);
    expect(c.contracts.list.at(-1)!.status).toBe('completed');
    expect(c.funds).toBe(f + 1_000);
    expect(n.some((x) => x.text.startsWith('Contract complete: Test'))).toBe(true);
  });

  it('a contract with a deadline fails when it passes, with its penalty', () => {
    const c = withContract({ deadline: 100, penalty: 2_500, conditions: [{ kind: 'soi', body: 'ochre' }] });
    const s = fixture('orbit');
    s.ut = 50;
    observeContracts(c, s, [], ctx);
    expect(c.contracts.list.at(-1)!.status).toBe('active');
    const f = c.funds;
    s.ut = 101;
    const n = observeContracts(c, s, [], ctx);
    expect(c.contracts.list.at(-1)!.status).toBe('failed');
    expect(c.funds).toBe(f - 2_500);
    expect(n[0].text).toMatch(/Contract failed: Test/);
  });
});
