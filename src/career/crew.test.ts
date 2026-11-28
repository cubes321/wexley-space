import { describe, expect, it } from 'vitest';
import type { Blueprint, SimEvent, VesselState, WorldState } from '../core/types';
import { PART_CATALOGUE } from '../data/parts';
import { STARTER_ROCKET } from '../data/starterRocket';
import { HALDEN_SYSTEM } from '../data/system';
import {
  assignCrew,
  availableCrew,
  chooseCrew,
  crewAboard,
  crewForLaunch,
  crewForSeats,
  crewLost,
  crewRecovered,
  crewSummary,
  describeFirst,
  foundersFor,
  furthestBody,
  HIRE_BASE,
  HIRE_STEP,
  hireCrew,
  hirePrice,
  levelOf,
  MAX_ROSTER,
  newCrewState,
  observeCrew,
  readCrewState,
  seatsNeeded,
  splitCrew,
  standDownCrew,
} from './crew';
import { FOUNDING_CREW, FOUNDING_POOL } from './data/crewNames';
import { copyCareer, newCareer, readCareer, vesselSplit } from './index';
import { acceptContract } from './contracts';
import type { CareerContext, CareerState } from './types';

const ctx: CareerContext = { system: HALDEN_SYSTEM, catalogue: PART_CATALOGUE };

/** A vessel as the crew module sees it: an id, a name, parts, a stage counter, a launch time. */
function vessel(id: string, defIds: string[] = ['pod-s'], extra: Partial<VesselState> = {}): VesselState {
  return {
    id,
    name: `Vessel ${id}`,
    parentBodyId: 'brindle',
    situation: 'landed',
    pos: { x: 0, y: HALDEN_SYSTEM.bodies.brindle.radius + 1500 },
    vel: { x: 0, y: 0 },
    angle: 0,
    angVel: 0,
    throttle: 0,
    sasMode: 'off',
    sasTarget: 0,
    nextStage: 1,
    rootPartId: 'p0',
    parts: defIds.map((defId, i) => ({ id: `p${i}`, defId, parentId: i === 0 ? null : 'p0', pos: { x: 0, y: -i }, resources: {}, stage: -1, active: false }) as unknown as VesselState['parts'][number]),
    orbit: null,
    landedSurfaceAngle: 0,
    launchUt: 0,
    ...extra,
  } as VesselState;
}

const bp = (defIds: string[], name = 'Test Rocket'): Blueprint => ({ ...STARTER_ROCKET, name, parts: defIds.map((defId, i) => ({ ...STARTER_ROCKET.parts[0], id: `b${i}`, defId })) });

describe('the roster', () => {
  it('a new career starts with the founding crew, all available', () => {
    const c = newCareer();
    expect(c.crew.roster.map((m) => m.name)).toEqual(FOUNDING_CREW.map((p) => p.name));
    expect(c.crew.roster.every((m) => m.status === 'available' && m.record.flights === 0)).toBe(true);
    expect(new Set(c.crew.roster.map((m) => m.id)).size).toBe(c.crew.roster.length);
    expect(crewSummary(c)).toBe('4 flight crew on the roster, 4 available.');
  });

  it('founders are drawn from the pool by the seed; without one they are the reference four', () => {
    expect(foundersFor()).toEqual(FOUNDING_CREW);
    const names = (seed: number) => newCareer(0, seed).crew.roster.map((m) => m.name);
    expect(names(11)).toEqual(names(11));
    const casts = new Set([1, 2, 3, 4, 5, 6, 7, 8].map((s) => names(s).join('|')));
    expect(casts.size).toBeGreaterThan(3);
    for (const s of [1, 2, 3]) {
      expect(new Set(names(s)).size).toBe(4);
      expect(names(s).every((n) => FOUNDING_POOL.some((p) => p.name === n))).toBe(true);
    }
    // The draw does not move the seed hires and contracts come from.
    expect(newCareer(0, 9).counters.seed).toBe(9);
  });

  it('is deterministic: the same seed hires the same people, a different seed different ones', () => {
    const hire3 = (seed: number) => {
      const c = newCareer(0, seed);
      for (let i = 0; i < 3; i++) expect(hireCrew(c, 10 * i).ok).toBe(true);
      return c.crew.roster.slice(4).map((m) => `${m.name}|${m.title}|${m.note}`);
    };
    expect(hire3(7)).toEqual(hire3(7));
    expect(hire3(7)).not.toEqual(hire3(8));
    expect(new Set(hire3(7)).size).toBe(3);
  });

  it('reads back unchanged, and old saves (anonymous volunteers) get the founding crew', () => {
    const c = newCareer(0, 3);
    hireCrew(c, 5);
    assignCrew(c, vessel('v1'), 5, ctx);
    chooseCrew(c, ['crew-2']);
    expect(readCrewState(JSON.parse(JSON.stringify(c.crew)))).toEqual(c.crew);
    // Wave 4a saves hold an empty roster: the unlimited anonymous volunteers.
    expect(readCrewState({ roster: [] })).toEqual(newCrewState());
    expect(readCrewState(undefined)).toEqual(newCrewState());
    const old = JSON.parse(JSON.stringify(newCareer()));
    old.crew = { roster: [] };
    expect(readCareer(old).crew).toEqual(newCrewState());
    // A Wave 4a anonymous member, or half-filled fields, are repaired.
    const repaired = readCrewState({ roster: [{ id: 'crew-9', name: 'Old Hand', status: 'assigned' }, { id: 7 }] });
    expect(repaired.roster).toHaveLength(1);
    expect(repaired.roster[0]).toMatchObject({ id: 'crew-9', status: 'available', record: { flights: 0, firsts: [] } });
    expect(repaired.nextId).toBe(10);
  });
});

describe('seats and the launch check', () => {
  it('counts seats from career data: pod 1, Boardroom 3, probe 0, other parts 0', () => {
    expect(seatsNeeded(STARTER_ROCKET.parts, PART_CATALOGUE)).toBe(1);
    expect(seatsNeeded([{ defId: 'pod-m' }], PART_CATALOGUE)).toBe(3);
    expect(seatsNeeded([{ defId: 'probe-s' }, { defId: 'tank-s-2000' }], PART_CATALOGUE)).toBe(0);
  });

  it('refuses a rocket needing more crew than are available, with the reason; probes always go', () => {
    const c = newCareer();
    expect(crewForLaunch(c, STARTER_ROCKET, ctx)).toBeNull();
    expect(crewForLaunch(c, bp(['pod-m', 'pod-s']), ctx)).toBeNull(); // 4 seats, 4 crew
    expect(crewForLaunch(c, bp(['pod-m', 'pod-m']), ctx)).toMatch(/Crew shortage: Test Rocket needs 6 crew members and HR has 4 available/);
    assignCrew(c, vessel('v1', ['pod-m']), 0, ctx);
    expect(crewForLaunch(c, bp(['pod-m']), ctx)).toMatch(/needs 3 crew members and HR has 1 available \(3 aboard other vessels\)/);
    expect(crewForLaunch(c, bp(['probe-s']), ctx)).toBeNull();
  });
});

describe('a flight', () => {
  it('assigns the first available by default, or the picker\'s choice; the choice is used once', () => {
    const c = newCareer();
    const n = assignCrew(c, vessel('v1'), 0, ctx);
    expect(crewAboard(c, 'v1').map((m) => m.id)).toEqual(['crew-1']);
    expect(n[0]).toMatchObject({ kind: 'crew', text: 'Aboard Vessel v1: Margaret Okonjo-Bell.' });
    expect(chooseCrew(c, ['crew-1', 'crew-4', 'crew-3']).ok).toBe(true); // crew-1 is flying: dropped
    expect(c.crew.chosen).toEqual(['crew-4', 'crew-3']);
    expect(crewForSeats(c, 3).map((m) => m.id)).toEqual(['crew-4', 'crew-3', 'crew-2']);
    assignCrew(c, vessel('v2', ['pod-m']), 0, ctx);
    expect(crewAboard(c, 'v2').map((m) => m.id).sort()).toEqual(['crew-2', 'crew-3', 'crew-4']);
    expect(c.crew.chosen).toBeUndefined();
    expect(availableCrew(c)).toEqual([]);
    // A probe takes nobody, and clears a stale choice.
    const d = newCareer();
    chooseCrew(d, ['crew-2']);
    expect(assignCrew(d, vessel('p1', ['probe-s']), 0, ctx)).toEqual([]);
    expect(d.crew.chosen).toBeUndefined();
    expect(availableCrew(d)).toHaveLength(4);
  });

  it('recovery brings the crew back with the flight on record; levels come with flights', () => {
    const c = newCareer();
    acceptContract(c, 'm-orbit', 0);
    assignCrew(c, vessel('v1'), 100, ctx);
    // The orbit contract was met by this vessel: the record learns it reached orbit.
    const orbit = c.contracts.list.find((x) => x.id === 'm-orbit')!;
    orbit.progress[0] = { done: true, vesselId: 'v1', vesselName: 'Vessel v1', ut: 400 };
    const notices = crewRecovered(c, vessel('v1', ['pod-s'], { launchUt: 100 }), 1_000);
    const m = c.crew.roster[0];
    expect(m).toMatchObject({ status: 'available', record: { flights: 1, flightTime: 900 } });
    expect(m.vesselId).toBeUndefined();
    expect(m.record.firsts).toEqual([{ kind: 'flight' }, { kind: 'orbit', body: 'brindle' }]);
    expect(levelOf(m)).toBe(1);
    expect(notices.map((x) => x.text)).toEqual([
      'Margaret Okonjo-Bell is back on the ground and on the roster.',
      'Margaret Okonjo-Bell is now Certified flight crew (1 flight).',
    ]);
    // A second crew member to orbit earns no first: the first was taken.
    assignCrew(c, vessel('v2'), 2_000, ctx);
    orbit.progress[0] = { done: true, vesselId: 'v2', vesselName: 'Vessel v2', ut: 2_400 };
    crewRecovered(c, vessel('v2', ['pod-s'], { launchUt: 2_000 }), 3_000);
    expect(c.crew.roster[1].record.firsts).toEqual([]);
    // Levels: 1 after one flight, 2 after three, 3 after six.
    const flights = [0, 1, 2, 3, 5, 6, 9].map((n) => levelOf({ ...m, record: { ...m.record, flights: n } }));
    expect(flights).toEqual([0, 1, 1, 2, 2, 3, 3]);
  });

  it('a vessel recovered without ever staging is not a flight', () => {
    const c = newCareer();
    assignCrew(c, vessel('v1'), 0, ctx);
    const n = crewRecovered(c, vessel('v1', ['pod-s'], { nextStage: 0 }), 50);
    expect(c.crew.roster[0]).toMatchObject({ status: 'available', record: { flights: 0, firsts: [] } });
    expect(n[0].text).toMatch(/stood down from the pad/);
  });

  it('a lost vessel puts its crew on the memorial wall; debris and recovered vessels lose nobody', () => {
    const c = newCareer();
    assignCrew(c, vessel('v1', ['pod-m']), 0, ctx);
    expect(crewLost(c, 'v9', 10)).toEqual([]); // a spent stage
    const n = crewLost(c, 'v1', 500);
    expect(n).toHaveLength(1);
    expect(n[0].text).toMatch(/^HR regrets to report the loss of Margaret Okonjo-Bell \(Head of Ascent Compliance\), Desmond Arkwright .* and Priya Venkataraman .* aboard Vessel v1\. Plaques have been ordered/);
    expect(c.crew.roster.slice(0, 3).every((m) => m.status === 'lost' && m.record.lost?.ut === 500 && m.record.lost.vesselName === 'Vessel v1')).toBe(true);
    expect(c.crew.roster.slice(0, 3)[0].record.firsts).toEqual([{ kind: 'flight' }]);
    expect(crewSummary(c)).toBe('1 flight crew on the roster, 1 available. 3 on the memorial wall.');
    // Recovered first, then a (stray) loss of the same id: nobody is lost.
    assignCrew(c, vessel('v2'), 600, ctx);
    crewRecovered(c, vessel('v2'), 700);
    expect(crewLost(c, 'v2', 701)).toEqual([]);
    expect(c.crew.roster[3].status).toBe('available');
  });

  it('crew of a vessel scrapped on the pad walk back to their desks', () => {
    const c = newCareer();
    assignCrew(c, vessel('v1'), 0, ctx);
    expect(standDownCrew(c, 'v1')[0].text).toMatch(/stood down/);
    expect(crewLost(c, 'v1', 1)).toEqual([]);
    expect(availableCrew(c)).toHaveLength(4);
  });

  it('observeCrew follows a crewed vessel: space, orbit, other worlds, landings', () => {
    const c = newCareer();
    assignCrew(c, vessel('v1'), 0, ctx);
    const brindle = HALDEN_SYSTEM.bodies.brindle;
    const r = brindle.radius + 80_000;
    const v = Math.sqrt(brindle.mu / r);
    const state = (vs: VesselState[]): WorldState => ({ ut: 10, vessels: vs, activeVesselId: 'v1', warpIndex: 0, nextVesselSeq: 2 }) as WorldState;
    observeCrew(c, state([vessel('v1', ['pod-s'], { situation: 'flight', pos: { x: 0, y: r }, vel: { x: -v, y: 0 } })]), [], ctx);
    expect(c.crew.trails![0].feats).toEqual([
      { kind: 'space', body: 'brindle' },
      { kind: 'orbit', body: 'brindle' },
    ]);
    const events: SimEvent[] = [
      { type: 'soiChanged', ut: 20, vesselId: 'v1', from: 'brindle', to: 'pip' },
      { type: 'landed', ut: 30, vesselId: 'v1', bodyId: 'pip', speed: 2 },
    ] as SimEvent[];
    observeCrew(c, state([]), events, ctx);
    expect(c.crew.trails![0].feats.slice(2)).toEqual([
      { kind: 'soi', body: 'pip' },
      { kind: 'landed', body: 'pip' },
    ]);
    crewRecovered(c, vessel('v1'), 100);
    const m = c.crew.roster[0];
    expect(m.record.visited).toEqual(['pip']);
    expect(m.record.firsts.map((f) => describeFirst(f, (id) => HALDEN_SYSTEM.bodies[id].name))).toEqual([
      'First employee to fly',
      "First employee above Brindle's atmosphere",
      'First employee in orbit of Brindle',
      'First employee to reach Pip',
      'First employee to land on Pip',
    ]);
    expect(c.crew.trails).toEqual([]);
  });
});

describe('hiring', () => {
  it('costs funds through the ledger, rising with the roster; refused when broke or full', () => {
    const c = newCareer();
    const funds = c.funds;
    expect(hirePrice(c)).toBe(HIRE_BASE);
    const r = hireCrew(c, 42);
    expect(r.ok).toBe(true);
    expect(c.funds).toBe(funds - HIRE_BASE);
    expect(c.ledger.at(-1)).toMatchObject({ kind: 'crew', funds: -HIRE_BASE, ut: 42 });
    expect(c.crew.roster).toHaveLength(5);
    expect(c.crew.roster[4]).toMatchObject({ id: 'crew-5', status: 'available', hiredUt: 42 });
    expect(hirePrice(c)).toBe(HIRE_BASE + HIRE_STEP);
    // Losses make room (and the price comes down again).
    c.crew.roster[4].status = 'lost';
    expect(hirePrice(c)).toBe(HIRE_BASE);
    // Broke.
    const broke = copyCareer(c);
    broke.funds = 100;
    const no = hireCrew(broke, 50);
    expect(no.ok).toBe(false);
    expect(broke.crew.roster).toHaveLength(5);
    // Full.
    const big: CareerState = copyCareer(c);
    big.funds = 1e9;
    while (big.crew.roster.filter((m) => m.status !== 'lost').length < MAX_ROSTER) expect(hireCrew(big, 60).ok).toBe(true);
    expect(hireCrew(big, 61)).toMatchObject({ ok: false });
  });

  it('mentoring: levels held by available crew take 5% each off a hire, up to 30%', () => {
    const c = newCareer();
    c.crew.roster[0].record.flights = 3; // Senior: level 2
    c.crew.roster[1].record.flights = 1; // Certified: level 1
    expect(hirePrice(c)).toBe(Math.round((HIRE_BASE * 0.85) / 50) * 50);
    for (const m of c.crew.roster) m.record.flights = 6; // 4 x level 3: capped
    expect(hirePrice(c)).toBe(Math.round((HIRE_BASE * 0.7) / 50) * 50);
    // Crew in flight are not around to mentor.
    assignCrew(c, vessel('v1', ['pod-m']), 0, ctx);
    expect(hirePrice(c)).toBe(Math.round((HIRE_BASE * 0.85) / 50) * 50);
  });
});

describe('furthest body', () => {
  it('ranks moons of home, then escape, then other planets by distance, then their moons', () => {
    expect(furthestBody([], HALDEN_SYSTEM)).toBeNull();
    expect(furthestBody(['pip'], HALDEN_SYSTEM)).toBe('pip');
    expect(furthestBody(['pip', 'morrow'], HALDEN_SYSTEM)).toBe('morrow');
    expect(furthestBody(['morrow', 'halden', 'pip'], HALDEN_SYSTEM)).toBe('halden');
    expect(furthestBody(['halden', 'ochre', 'veil'], HALDEN_SYSTEM)).toBe('ochre'); // 7 Gm out vs 4.2 Gm in
    expect(furthestBody(['ochre', 'bombast'], HALDEN_SYSTEM)).toBe('bombast');
  });
});

describe('staging pods apart', () => {
  const world = (...vessels: VesselState[]): WorldState => ({ ut: 10, vessels, activeVesselId: vessels[0]?.id ?? null, warpIndex: 0, nextVesselSeq: 9 });
  /** Two one-seat pods stacked (p0 on top, a decoupler p1, a second pod p2 below), split at the decoupler. */
  function twoPods() {
    const c = newCareer();
    const whole = vessel('v1', ['pod-s', 'decoupler-s', 'pod-s']);
    assignCrew(c, whole, 0, ctx);
    const [a, b] = crewAboard(c, 'v1');
    expect([a.seatPartId, b.seatPartId]).toEqual(['p0', 'p2']);
    const top = { ...whole, parts: whole.parts.slice(0, 1) };
    const bottom = { ...vessel('v9', ['decoupler-s', 'pod-s']), name: 'Vessel v1 (lower)' };
    bottom.parts = whole.parts.slice(1);
    return { c, a, b, top, bottom };
  }

  it('the pod staged away takes its own crew, and a trail of what the flight reached', () => {
    const { c, a, b, top, bottom } = twoPods();
    c.crew.trails = [{ vesselId: 'v1', feats: [{ kind: 'space', body: 'brindle' }] }];
    const n = splitCrew(c, 'v1', 'v9', world(top, bottom), ctx);
    expect(n[0].text).toMatch(/separated aboard Vessel v1 \(lower\)/);
    expect([a.vesselId, b.vesselId]).toEqual(['v1', 'v9']);
    expect(b.vesselName).toBe('Vessel v1 (lower)');
    expect(c.crew.trails!.find((t) => t.vesselId === 'v9')!.feats).toEqual([{ kind: 'space', body: 'brindle' }]);
    // Recovering the lower pod brings its crew home; the upper one is still flying.
    crewRecovered(c, bottom, 20);
    expect(b.status).toBe('available');
    expect(a.status).toBe('assigned');
  });

  it("a pod staged away and destroyed in the same frame loses its own crew, not the other pod's", () => {
    const { c, a, b, top } = twoPods();
    vesselSplit(c, 'v1', 'v9', world(top), ctx); // v9 is already gone
    crewLost(c, 'v9', 11);
    expect(b.status).toBe('lost');
    expect(a.status).toBe('assigned');
  });

  it('crew seated before seats were kept move only when the original keeps no seat', () => {
    const { c, a, b, top, bottom } = twoPods();
    delete a.seatPartId;
    delete b.seatPartId;
    expect(splitCrew(c, 'v1', 'v9', world(top, bottom), ctx)).toEqual([]); // both have pods: nobody moves
    const probeTop = { ...top, parts: [{ ...top.parts[0], defId: 'probe-s' }] };
    splitCrew(c, 'v1', 'v9', world(probeTop, bottom), ctx);
    expect([a.vesselId, b.vesselId]).toEqual(['v9', 'v9']);
    // The seat survives a save.
    const c2 = newCareer();
    assignCrew(c2, vessel('v1'), 0, ctx);
    expect(readCareer(JSON.parse(JSON.stringify(c2))).crew.roster[0].seatPartId).toBe('p0');
  });
});
