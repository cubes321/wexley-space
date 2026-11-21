import { describe, expect, it } from 'vitest';
import { loadFixture } from '../app/fixtures';
import { elementsToState, stateToElements } from '../core/orbit/conic';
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
  describeCondition,
  findContract,
  inOrbitWindow,
  meets,
  observeContracts,
  onStableOrbit,
  refreshOffers,
  REOFFER_DELAY,
  type ContractCondition,
  type ContractDef,
  vesselMass,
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
    def: { id: 'test', kind: 'milestone', title: 'Test', memo: '', from: 'QA', advance: 0, reward: 1_000, ...def },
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

// --- S16: generated-contract conditions and the after-signing rule -------------------------------------

/** Put a vessel on rails in an orbit of `bodyId` with these apsis altitudes (m), at mean anomaly `meanAnomaly` at `ut`. */
function setOrbit(v: VesselState, bodyId: string, peAlt: number, apAlt: number, ut: number, meanAnomaly = 0): VesselState {
  const body = HALDEN_SYSTEM.bodies[bodyId];
  const rp = body.radius + peAlt;
  const ra = body.radius + apAlt;
  const el = { a: (rp + ra) / 2, e: (ra - rp) / (ra + rp), argPe: 0, meanAnomalyAtEpoch: meanAnomaly, epoch: ut, dir: 1 as const };
  const sv = elementsToState(el, body.mu, ut);
  Object.assign(v, { parentBodyId: bodyId, situation: 'rails', orbit: el, pos: sv.pos, vel: sv.vel, landedSurfaceAngle: null });
  return v;
}

const win = { peMin: 100_000, peMax: 120_000, apMin: 300_000, apMax: 400_000 };

describe('orbit to order (orbitWindow)', () => {
  it('the window test includes its limits', () => {
    expect(inOrbitWindow(100_000, 300_000, win)).toBe(true);
    expect(inOrbitWindow(120_000, 400_000, win)).toBe(true);
    expect(inOrbitWindow(99_999, 350_000, win)).toBe(false);
    expect(inOrbitWindow(120_001, 350_000, win)).toBe(false);
    expect(inOrbitWindow(110_000, 299_999, win)).toBe(false);
    expect(inOrbitWindow(110_000, 400_001, win)).toBe(false);
  });

  it('met by a stable orbit of the right body inside both windows, not otherwise', () => {
    const cond: ContractCondition = { kind: 'orbitWindow', body: 'brindle', ...win };
    const s = fixture('orbit');
    const v = activeOf(s);
    expect(meets(cond, v, [], ctx, s.ut)).toBe(false); // 80 km circular: periapsis too low
    setOrbit(v, 'brindle', 110_000, 350_000, s.ut);
    expect(meets(cond, v, [], ctx, s.ut)).toBe(true);
    // The same windows from a vessel in flight (state vectors, not rails) and half an orbit on.
    const w = setOrbit(structuredClone(v), 'brindle', 110_000, 350_000, s.ut, Math.PI);
    w.situation = 'flight';
    expect(meets(cond, w, [], ctx, s.ut)).toBe(true);
    setOrbit(v, 'brindle', 110_000, 450_000, s.ut);
    expect(meets(cond, v, [], ctx, s.ut)).toBe(false); // apoapsis too high
    expect(meets({ ...cond, body: 'pip' }, setOrbit(v, 'brindle', 110_000, 350_000, s.ut), [], ctx, s.ut)).toBe(false);
    expect(meets(cond, activeOf(fixture('pad')), [], ctx, 0)).toBe(false);
  });

  it('describes itself with both windows (and the hold)', () => {
    expect(describeCondition({ kind: 'orbitWindow', body: 'pip', peMin: 10_000, peMax: 14_000, apMin: 40_000, apMax: 48_000 }, ctx)).toBe('Orbit Pip: periapsis 10–14 km, apoapsis 40–48 km');
    expect(describeCondition({ kind: 'orbitWindow', body: 'pip', peMin: 10_000, peMax: 14_000, apMin: 40_000, apMax: 48_000, hold: 5 * 86_400 }, ctx)).toBe(
      'Hold an orbit of Pip (periapsis 10–14 km, apoapsis 40–48 km) for 5 days',
    );
  });
});

describe('survey flyby (closeApproach), delivery mass and precise recovery', () => {
  it('close approach: low enough now, or heading out after a low enough periapsis', () => {
    const cond: ContractCondition = { kind: 'closeApproach', body: 'pip', maxAlt: 20_000 };
    const s = fixture('pip-orbit');
    const v = activeOf(s);
    setOrbit(v, 'pip', 15_000, 200_000, s.ut, 0.01); // just past periapsis at 15 km
    expect(meets(cond, v, [], ctx, s.ut)).toBe(true);
    setOrbit(v, 'pip', 15_000, 200_000, s.ut, Math.PI + 0.5); // high, falling towards periapsis
    expect(meets(cond, v, [], ctx, s.ut)).toBe(false);
    setOrbit(v, 'pip', 15_000, 200_000, s.ut, Math.PI - 0.5); // high, climbing away from it: it passed
    expect(meets(cond, v, [], ctx, s.ut)).toBe(true);
    setOrbit(v, 'pip', 20_000, 200_000, s.ut, Math.PI - 0.5); // periapsis exactly at the limit
    expect(meets(cond, v, [], ctx, s.ut)).toBe(true);
    setOrbit(v, 'pip', 25_000, 200_000, s.ut, 0.01); // never that low
    expect(meets(cond, v, [], ctx, s.ut)).toBe(false);
    expect(meets({ ...cond, body: 'morrow' }, setOrbit(v, 'pip', 15_000, 200_000, s.ut, 0.01), [], ctx, s.ut)).toBe(false);
    expect(meets(cond, activeOf(fixture('pip-landed')), [], ctx, 0)).toBe(false);
  });

  it('close approach on a hyperbolic pass (the usual arrival from Brindle)', () => {
    const cond: ContractCondition = { kind: 'closeApproach', body: 'pip', maxAlt: 20_000 };
    const pip = HALDEN_SYSTEM.bodies.pip;
    const s = fixture('pip-orbit');
    const v = activeOf(s);
    /** Faster than escape at periapsis `peAlt`, then `dt` seconds along the path (negative: before periapsis). */
    const pass = (peAlt: number, dt: number) => {
      const rp = pip.radius + peAlt;
      const speed = 1.3 * Math.sqrt((2 * pip.mu) / rp);
      const el = stateToElements({ pos: { x: rp, y: 0 }, vel: { x: 0, y: speed } }, pip.mu, 0);
      expect(el.e).toBeGreaterThan(1);
      const sv = elementsToState(el, pip.mu, dt);
      return Object.assign(v, { parentBodyId: 'pip', situation: 'rails', orbit: el, pos: sv.pos, vel: sv.vel, landedSurfaceAngle: null });
    };
    expect(meets(cond, pass(15_000, 600), [], ctx, 600)).toBe(true); // outbound, periapsis under the limit
    expect(meets(cond, pass(30_000, 600), [], ctx, 600)).toBe(false); // outbound, periapsis over it
    expect(meets(cond, pass(15_000, -600), [], ctx, -600)).toBe(false); // inbound, still high
  });

  it('landed with a minimum mass: the whole vessel, propellant included', () => {
    const v = activeOf(fixture('pip-landed'));
    const m = vesselMass(v, ctx);
    expect(meets({ kind: 'landed', body: 'pip', minMass: m }, v, [], ctx, 0)).toBe(true);
    expect(meets({ kind: 'landed', body: 'pip', minMass: m + 1 }, v, [], ctx, 0)).toBe(false);
    expect(describeCondition({ kind: 'landed', body: 'pip', minMass: 2_500 }, ctx)).toBe('Land a vessel of at least 2.5 t on Pip');
  });

  it('recovered within a distance of the launch site, along the surface', () => {
    const pad = activeOf(fixture('pad'));
    const rec: Fact[] = [{ vesselId: pad.id, kind: 'recovered', body: 'brindle' }];
    expect(meets({ kind: 'recovered', within: 2_000 }, pad, rec, ctx, 0)).toBe(true);
    const away = { ...pad, landedSurfaceAngle: HALDEN_SYSTEM.launchSite.surfaceAngle + 3_000 / brindle.radius };
    expect(meets({ kind: 'recovered', within: 2_000 }, away, rec, ctx, 0)).toBe(false);
    expect(meets({ kind: 'recovered', within: 3_001 }, away, rec, ctx, 0)).toBe(true);
    expect(meets({ kind: 'recovered', within: 2_000 }, pad, [], ctx, 0)).toBe(false);
    expect(describeCondition({ kind: 'recovered', within: 5_000 }, ctx)).toBe('Be recovered within 5 km of the launch site');
  });
});

/** A generated contract, signed at `ut`. */
function withGenerated(def: Partial<ContractDef> & Pick<ContractDef, 'conditions'>, ut = 0): CareerState {
  const c = newCareer();
  c.contracts.list.push({
    id: 'g-test',
    def: { id: 'g-test', kind: 'generated', title: 'Generated', memo: '', from: 'QA', advance: 500, reward: 2_000, ...def },
    status: 'offered',
    offeredUt: 0,
    progress: def.conditions.map(() => ({ done: false })),
    ...(def.sequence ? { vessels: [] } : {}),
  });
  acceptContract(c, 'g-test', ut);
  return c;
}
const gen = (c: CareerState) => c.contracts.list.find((x) => x.id === 'g-test')!;

describe('generated contracts count only what happens after signing', () => {
  it('a vessel already in the target orbit does not complete it; leaving and coming back does', () => {
    const c = withGenerated({ conditions: [{ kind: 'orbitWindow', body: 'brindle', ...win }] });
    const s = fixture('orbit');
    const v = setOrbit(activeOf(s), 'brindle', 110_000, 350_000, s.ut);
    observeContracts(c, s, [], ctx);
    observeContracts(c, s, [], ctx);
    expect(gen(c).status).toBe('active');
    expect(gen(c).baseline).toEqual([[v.id]]);
    setOrbit(v, 'brindle', 80_000, 350_000, s.ut); // out of the window
    observeContracts(c, s, [], ctx);
    expect(gen(c).baseline).toEqual([[]]);
    const f = c.funds;
    setOrbit(v, 'brindle', 110_000, 350_000, s.ut); // and back in
    observeContracts(c, s, [], ctx);
    expect(gen(c).status).toBe('completed');
    expect(c.funds).toBe(f + 2_000);
  });

  it('a vessel that arrives after signing completes it at once; milestones keep the old rule', () => {
    const c = withGenerated({ conditions: [{ kind: 'orbitWindow', body: 'brindle', ...win }] });
    const s = fixture('orbit');
    observeContracts(c, s, [], ctx); // the baseline: nobody there
    setOrbit(activeOf(s), 'brindle', 110_000, 350_000, s.ut);
    observeContracts(c, s, [], ctx);
    expect(gen(c).status).toBe('completed');
    // A milestone is met by a vessel already in orbit when it is signed.
    const m = newCareer();
    acceptContract(m, 'm-orbit', 0);
    observeContracts(m, fixture('orbit'), [], ctx);
    expect(findContract(m, 'm-orbit')!.status).toBe('completed');
  });

  it('a fresh event counts even for a vessel in the baseline', () => {
    const c = withGenerated({ sequence: true, conditions: [{ kind: 'soi', body: 'pip' }, { kind: 'closeApproach', body: 'pip', maxAlt: 20_000 }] });
    const s = fixture('pip-orbit');
    const v = setOrbit(activeOf(s), 'pip', 15_000, 200_000, s.ut, 0.01);
    observeContracts(c, s, [], ctx); // parked at Pip already: in the baseline, nothing counts
    expect(gen(c).progress.map((p) => p.done)).toEqual([false, false]);
    // It leaves and comes back within one frame (high warp): the sphere-of-influence entry is fresh.
    const e: SimEvent[] = [{ type: 'soiChanged', ut: s.ut, vesselId: v.id, from: 'brindle', to: 'pip' }];
    observeContracts(c, s, e, ctx);
    expect(gen(c).status).toBe('completed');
  });

  it('an eccentric orbit swinging past the flyby altitude does not farm the contract', () => {
    const c = withGenerated({ sequence: true, conditions: [{ kind: 'soi', body: 'pip' }, { kind: 'closeApproach', body: 'pip', maxAlt: 20_000 }] });
    const s = fixture('pip-orbit');
    const v = activeOf(s);
    for (let i = 0; i < 6; i++) {
      setOrbit(v, 'pip', 15_000, 200_000, s.ut, (i * Math.PI) / 3);
      observeContracts(c, s, [], ctx);
    }
    expect(gen(c).status).toBe('active');
  });

  it('a recovery before the first look waits for it, and does not count for the earlier step', () => {
    const c = withGenerated({ sequence: true, conditions: [{ kind: 'altitude', body: 'brindle', min: 25_000 }, { kind: 'recovered', within: 2_000 }] });
    const pad = activeOf(fixture('pad'));
    contractEvent(c, { type: 'recovered', ut: 1, vesselId: pad.id, bodyId: 'brindle' }, ctx, pad);
    expect(gen(c).status).toBe('active');
    expect(gen(c).baseline).toBeUndefined();
  });

  it('station-keeping: the hold starts when the vessel enters the window and must last unbroken', () => {
    const day = 86_400;
    const c = withGenerated({ deadline: 10 * day, conditions: [{ kind: 'orbitWindow', body: 'brindle', ...win, hold: 3 * day }] });
    const s = fixture('orbit');
    const v = activeOf(s);
    s.ut = 0;
    observeContracts(c, s, [], ctx); // baseline: not in the window
    setOrbit(v, 'brindle', 110_000, 350_000, 100);
    s.ut = 100;
    observeContracts(c, s, [], ctx);
    expect(gen(c).holds).toEqual([{ vesselId: v.id, cond: 0, since: 100 }]);
    s.ut = 100 + 2 * day;
    observeContracts(c, s, [], ctx);
    expect(gen(c).status).toBe('active');
    setOrbit(v, 'brindle', 110_000, 450_000, s.ut); // drifts out: the clock resets
    observeContracts(c, s, [], ctx);
    expect(gen(c).holds).toEqual([]);
    const back = s.ut + 10;
    setOrbit(v, 'brindle', 110_000, 350_000, back);
    s.ut = back;
    observeContracts(c, s, [], ctx);
    s.ut = back + 3 * day - 1;
    observeContracts(c, s, [], ctx);
    expect(gen(c).status).toBe('active');
    s.ut = back + 3 * day;
    observeContracts(c, s, [], ctx);
    expect(gen(c).status).toBe('completed');
    expect(gen(c).progress[0]).toMatchObject({ done: true, vesselId: v.id, ut: back + 3 * day });
  });

  it('station-keeping: a warp that jumps past the deadline only counts the time held before it', () => {
    const day = 86_400;
    const c = withGenerated({ deadline: 4 * day, penalty: 700, conditions: [{ kind: 'orbitWindow', body: 'brindle', ...win, hold: 3 * day }] });
    const s = fixture('orbit');
    const v = activeOf(s);
    s.ut = 0;
    observeContracts(c, s, [], ctx);
    setOrbit(v, 'brindle', 110_000, 350_000, 2 * day);
    s.ut = 2 * day; // enters with two days left: three cannot fit
    observeContracts(c, s, [], ctx);
    s.ut = 9 * day;
    const f = c.funds;
    observeContracts(c, s, [], ctx);
    expect(gen(c).status).toBe('failed');
    expect(c.funds).toBe(f - 700);
  });

  it('a lost vessel takes its hold and its baseline entry with it', () => {
    const c = withGenerated({ conditions: [{ kind: 'orbitWindow', body: 'brindle', ...win, hold: 86_400 }] });
    const s = fixture('orbit');
    const v = setOrbit(activeOf(s), 'brindle', 110_000, 350_000, s.ut);
    observeContracts(c, s, [], ctx);
    expect(gen(c).baseline).toEqual([[v.id]]);
    contractEvent(c, { type: 'lost', ut: s.ut, vesselId: v.id }, ctx);
    expect(gen(c).baseline).toEqual([[]]);
    expect(gen(c).holds).toEqual([]);
  });
});
