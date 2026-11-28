import { describe, expect, it } from 'vitest';
import { loadFixture } from '../../app/fixtures';
import { PART_CATALOGUE } from '../../data/parts';
import { HALDEN_SYSTEM } from '../../data/system';
import {
  abandonContract,
  acceptContract,
  declineContract,
  describeCondition,
  generatorDue,
  observeContracts,
  readContractsState,
  refreshGenerated,
  refreshOffers,
  type ContractEntry,
} from '../contracts';
import { copyCareer, newCareer, readCareer } from '../index';
import type { CareerState } from '../types';
import { GEN_BODIES, genBody } from './generatedBodies';
import {
  capability,
  contractValue,
  deadlineDays,
  drillValue,
  eligibleSlots,
  GEN_OFFER_CAP,
  GEN_REFRESH_INTERVAL,
  holdMult,
  massMult,
  closeMult,
  slotKey,
  terms,
} from './generatedContracts';
import { GEN_TEXT } from './generatedText';
import { MILESTONES } from './milestones';

const ctx = { system: HALDEN_SYSTEM, catalogue: PART_CATALOGUE };
const DAY = 86_400;

const EARLY = ['m-first-flight', 'm-ten-km', 'm-space', 'm-orbit'];
const MID = [...EARLY, 'm-return', 'm-pip-flyby', 'm-pip-orbit', 'm-morrow-flyby', 'm-escape'];

/** A career with these milestones completed (marked directly), and its offers refreshed. */
function careerWith(done: string[], seed = 7): CareerState {
  const c = newCareer(0, seed);
  for (const id of done) {
    const def = MILESTONES.find((m) => m.id === id)!;
    let e = c.contracts.list.find((x) => x.id === id);
    if (!e) {
      e = { id, def: structuredClone(def), status: 'offered', offeredUt: 0, progress: def.conditions.map(() => ({ done: false })), ...(def.sequence ? { vessels: [] } : {}) };
      c.contracts.list.push(e);
    }
    e.status = 'completed';
    e.closedUt = 0;
  }
  refreshOffers(c, 0);
  return c;
}

const generated = (c: CareerState, status?: ContractEntry['status']) => c.contracts.list.filter((x) => x.def.kind === 'generated' && (!status || x.status === status));

describe('generation is deterministic', () => {
  it('the same career in gives the same offers out', () => {
    const a = careerWith(MID, 99);
    const b = careerWith(MID, 99);
    expect(generated(a)).toEqual(generated(b));
    expect(generated(a).length).toBe(GEN_OFFER_CAP);
    // And again from a copy, a day later.
    const a2 = copyCareer(a);
    for (const x of [a, a2]) for (const e of generated(x)) declineContract(x, e.id, 10);
    refreshGenerated(a, DAY);
    refreshGenerated(a2, DAY);
    expect(a2).toEqual(a);
  });

  it('another seed gives another board, and making offers advances the seed and the counter', () => {
    const a = careerWith(MID, 1);
    const b = careerWith(MID, 2);
    expect(generated(a).map((e) => e.def.title)).not.toEqual(generated(b).map((e) => e.def.title));
    const c = careerWith(EARLY, 3);
    const before = { ...c.counters };
    declineContract(c, generated(c)[0].id, 1);
    declineContract(c, generated(c)[1].id, 1);
    refreshGenerated(c, DAY);
    expect(c.counters.seed).not.toBe(before.seed);
    expect(c.counters.contractSeq).toBe(before.contractSeq + 2); // at most two per timed refresh
    // An emptied board is filled at once.
    for (const e of generated(c, 'offered')) declineContract(c, e.id, 2);
    refreshGenerated(c, 2 * DAY);
    expect(generated(c, 'offered').length).toBe(GEN_OFFER_CAP);
  });

  it('nothing is drawn when nothing is offered', () => {
    const c = newCareer(0, 5);
    const before = { ...c.counters };
    refreshGenerated(c, DAY);
    expect(c.counters).toEqual(before);
  });
});

describe('eligibility follows the milestones', () => {
  it('a new career gets milestones only', () => {
    const c = newCareer();
    expect(generated(c)).toEqual([]);
    expect(eligibleSlots(capability(c))).toEqual([]);
  });

  it('after the first orbit: Brindle, Pip and Morrow only, nothing landing or interplanetary', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const c = careerWith(EARLY, seed);
      const offers = generated(c);
      expect(offers.length).toBeGreaterThan(0);
      for (const e of offers) {
        expect(['brindle', 'pip', 'morrow']).toContain(e.def.gen!.body);
        expect(['delivery', 'return-land']).not.toContain(e.def.gen!.template);
        if (e.def.gen!.body !== 'brindle') expect(e.def.gen!.template).toBe('flyby'); // one step beyond: first a flyby
      }
    }
  });

  it('no Ochre (or any planet) before escaping Brindle; no outer system before a first planet', () => {
    const noEscape = eligibleSlots(capability(careerWith([...EARLY, 'm-pip-flyby', 'm-pip-orbit', 'm-pip-landing'])));
    expect(noEscape.some((s) => !['brindle', 'pip', 'morrow'].includes(s.body.id))).toBe(false);
    const escaped = eligibleSlots(capability(careerWith(MID)));
    expect(escaped.some((s) => s.body.id === 'ochre')).toBe(true);
    expect(escaped.some((s) => genBody(s.body.id)!.region === 'far')).toBe(false);
    const visited = eligibleSlots(capability(careerWith([...MID, 'm-ochre-flyby'])));
    expect(visited.some((s) => s.body.id === 'cinder')).toBe(true);
  });

  it('one stage beyond what is proven at each body, and the frontier weighs most', () => {
    const slots = eligibleSlots(capability(careerWith([...EARLY, 'm-pip-flyby'])));
    const pip = slots.filter((s) => s.body.id === 'pip').map((s) => s.template);
    expect(pip.sort()).toEqual(['flyby', 'orbit']); // orbit is the next step; landing is two away
    const w = (t: string, b: string) => slots.find((s) => s.template === t && s.body.id === b)!.weight;
    expect(w('orbit', 'pip')).toBeGreaterThan(w('flyby', 'pip'));
    const later = eligibleSlots(capability(careerWith([...EARLY, 'm-pip-flyby', 'm-pip-orbit', 'm-pip-landing'])));
    expect(later.some((s) => s.template === 'return-land' && s.body.id === 'pip')).toBe(true);
    expect(later.some((s) => s.template === 'delivery' && s.body.id === 'pip')).toBe(true);
  });

  it('completed generated contracts prove stages too (a Grist flyby opens Grist orbits)', () => {
    const c = careerWith(MID);
    expect(eligibleSlots(capability(c)).some((s) => s.template === 'orbit' && s.body.id === 'grist')).toBe(false);
    const e = generated(c)[0];
    e.def.gen = { ...e.def.gen!, template: 'flyby', body: 'grist', stage: 0, dv: 1.09 };
    e.status = 'completed';
    expect(eligibleSlots(capability(c)).some((s) => s.template === 'orbit' && s.body.id === 'grist')).toBe(true);
  });
});

describe('the supply', () => {
  it('stays under the cap with no near-duplicates, however long it runs', () => {
    const c = careerWith(MID, 11);
    let ut = 0;
    for (let day = 0; day < 200; day++) {
      ut += DAY;
      // Sign one now and then, decline one now and then, let the rest expire.
      const offers = generated(c, 'offered');
      if (day % 7 === 0 && offers[0]) acceptContract(c, offers[0].id, ut);
      if (day % 5 === 0 && offers[1]) declineContract(c, offers[1].id, ut);
      refreshGenerated(c, ut);
      const board = c.contracts.list.filter((x) => x.def.kind === 'generated' && (x.status === 'offered' || x.status === 'active'));
      expect(generated(c, 'offered').length).toBeLessThanOrEqual(GEN_OFFER_CAP);
      const keys = board.map((x) => x.def.gen!.key);
      expect(new Set(keys).size).toBe(keys.length);
      const titles = generated(c, 'offered').map((x) => x.def.title);
      expect(new Set(titles).size).toBe(titles.length);
    }
    expect(new Set(c.contracts.list.map((x) => x.id)).size).toBe(c.contracts.list.length);
  });

  it('an offer past its expiry cannot be signed, even before the board is tidied', () => {
    const c = careerWith(EARLY, 9);
    const e = generated(c, 'offered')[0];
    const r = acceptContract(c, e.id, e.expiresUt!);
    expect(r.ok).toBe(false);
    expect(e.status).toBe('offered');
    expect(acceptContract(c, e.id, e.expiresUt! - 1).ok).toBe(true);
  });

  it('a surface delivery needs an arrival first: a lander parked there cannot hop to deliver', () => {
    for (let seed = 1; seed < 40; seed++) {
      for (const e of generated(careerWith([...EARLY, 'm-pip-flyby', 'm-pip-orbit'], seed)).filter((x) => x.def.gen!.template === 'delivery')) {
        expect(e.def.sequence).toBe(true);
        expect(e.def.conditions.map((x) => x.kind)).toEqual(['soi', 'landed']);
      }
    }
  });

  it('offers expire and are replaced; declined ones leave the board; the timed refresh is quiet', () => {
    const c = careerWith(EARLY, 4);
    const first = generated(c).map((e) => e.id);
    expect(first.length).toBe(GEN_OFFER_CAP);
    declineContract(c, first[0], 10);
    expect(generatorDue(c, 10)).toBe(true); // a fresh career has no timer yet
    expect(refreshGenerated(c, 10)).toBe(true);
    expect(c.contracts.list.some((e) => e.id === first[0])).toBe(false);
    expect(c.contracts.nextGenUt).toBe(10 + GEN_REFRESH_INTERVAL);
    expect(generatorDue(c, 10 + GEN_REFRESH_INTERVAL - 1)).toBe(false);
    // Twenty days on, the old offers are gone.
    refreshGenerated(c, 21 * DAY);
    for (const id of first) expect(c.contracts.list.some((e) => e.id === id)).toBe(false);
    expect(generated(c, 'offered').length).toBeGreaterThan(0);
    // Quiet: the timed refresh inside observe adds no notices.
    const orbit = loadFixture('orbit', HALDEN_SYSTEM, PART_CATALOGUE);
    orbit.ut = 40 * DAY;
    expect(observeContracts(c, orbit, [], ctx)).toEqual([]);
  });

  it('a completion tops the board up, with one line for the toasts', () => {
    const c = newCareer(0, 8);
    for (const id of EARLY) acceptContract(c, id, 0);
    const orbit = loadFixture('orbit', HALDEN_SYSTEM, PART_CATALOGUE);
    const n = observeContracts(c, orbit, [], ctx);
    expect(generated(c, 'offered').length).toBe(GEN_OFFER_CAP);
    expect(n.filter((x) => x.text === `Mission Control has ${GEN_OFFER_CAP} new contracts on offer.`).length).toBe(1);
  });

  it('closed generated contracts do not keep asking for re-offers', () => {
    const c = careerWith(EARLY, 6);
    const e = generated(c, 'offered')[0];
    acceptContract(c, e.id, 0);
    expect(abandonContract(c, e.id, 1).ok).toBe(true);
    const orbit = loadFixture('orbit', HALDEN_SYSTEM, PART_CATALOGUE);
    orbit.ut = 1; // not due for a timed refresh
    c.contracts.nextGenUt = 10 * DAY;
    // Nothing active and no milestone to re-offer: observe has nothing to do.
    const before = JSON.stringify(c);
    expect(observeContracts(c, orbit, [], ctx)).toEqual([]);
    expect(JSON.stringify(c)).toBe(before);
  });
});

describe('money', () => {
  it('rewards rise with delta-v, hold time, mass, closeness, altitude and precision, and with distance', () => {
    let last = 0;
    for (let dv = 0; dv <= 5; dv += 0.25) {
      const v = contractValue('orbit', dv, 'moon');
      expect(v).toBeGreaterThan(last);
      last = v;
    }
    expect(contractValue('flyby', 1, 'planet')).toBeGreaterThan(contractValue('flyby', 1, 'moon'));
    expect(contractValue('flyby', 1, 'far')).toBeGreaterThan(contractValue('flyby', 1, 'planet'));
    expect(contractValue('return-orbit', 1, 'moon')).toBeGreaterThan(contractValue('orbit', 1, 'moon'));
    expect(holdMult(5)).toBeGreaterThan(holdMult(2));
    expect(massMult(3)).toBeGreaterThan(massMult(1.5));
    expect(closeMult(2)).toBeGreaterThan(closeMult(8));
    expect(drillValue(80, 25_000)).toBeGreaterThan(drillValue(40, 25_000));
    expect(drillValue(40, 2_000)).toBeGreaterThan(drillValue(40, 10_000));
  });

  it('stay in proportion to the milestone ladder: under what the equivalent milestone pays', () => {
    const total = (id: string) => {
      const m = MILESTONES.find((x) => x.id === id)!;
      return m.advance + m.reward;
    };
    const pip = genBody('pip')!;
    expect(contractValue('orbit', 0, 'home')).toBeLessThan(total('m-orbit'));
    expect(contractValue('flyby', pip.transfer, 'moon', closeMult(2))).toBeLessThan(total('m-pip-flyby'));
    expect(contractValue('orbit', pip.toOrbit, 'moon')).toBeLessThan(total('m-pip-orbit'));
    expect(contractValue('delivery', pip.land!, 'moon', massMult(4))).toBeLessThan(total('m-pip-landing'));
    expect(contractValue('flyby', genBody('ochre')!.transfer, 'planet', closeMult(2))).toBeLessThan(total('m-ochre-flyby'));
    // And above a third of it: worth doing.
    expect(contractValue('orbit', pip.toOrbit, 'moon')).toBeGreaterThan(total('m-pip-orbit') / 3);
  });

  it('terms: a fifth in advance; failing costs more than the advance, so signing to fail never pays', () => {
    const t = terms(20_000, true);
    expect(t).toEqual({ advance: 4_000, reward: 16_000, penalty: 6_000 });
    expect(terms(20_000, false).penalty).toBeUndefined();
    for (const e of generated(careerWith(MID, 21))) {
      if (e.def.deadline !== undefined) expect(e.def.penalty!).toBeGreaterThan(e.def.advance);
      else expect(e.def.penalty).toBeUndefined();
      expect(e.def.reward).toBeGreaterThan(e.def.advance);
    }
  });

  it('deadlines cover the trip, launch windows included, with room to spare', () => {
    const ochre = genBody('ochre')!;
    expect(deadlineDays(ochre, 1)).toBeGreaterThan(ochre.windowDays + ochre.travel);
    expect(deadlineDays(ochre, 2)).toBeGreaterThan(2 * (ochre.windowDays + ochre.travel));
    expect(deadlineDays(genBody('brindle')!, 1, 10)).toBeGreaterThanOrEqual(20);
    for (const b of GEN_BODIES) expect(deadlineDays(b, 1) % 5).toBe(0);
  });

  it('a generated contract past its deadline fails with its penalty and is not offered again', () => {
    let c = careerWith(EARLY, 2);
    for (let seed = 2; !generated(c).some((e) => e.def.deadline !== undefined); seed++) c = careerWith(EARLY, seed);
    const e = generated(c).find((x) => x.def.deadline !== undefined)!;
    acceptContract(c, e.id, 0);
    const orbit = loadFixture('orbit', HALDEN_SYSTEM, PART_CATALOGUE);
    orbit.ut = 1;
    observeContracts(c, orbit, [], ctx);
    expect(e.status).toBe('active');
    const f = c.funds;
    orbit.ut = e.def.deadline! + 2;
    const n = observeContracts(c, orbit, [], ctx);
    expect(e.status).toBe('failed');
    expect(c.funds).toBe(f - e.def.penalty!);
    expect(n.some((x) => x.text.startsWith(`Contract failed: ${e.def.title}`))).toBe(true);
    refreshOffers(c, orbit.ut + 30 * DAY);
    expect(c.contracts.list.filter((x) => x.id === e.id)).toEqual([e]); // still on the books, failed
    expect(generated(c, 'offered').some((x) => x.def.title === e.def.title && x.id === e.id)).toBe(false);
  });
});

describe('words', () => {
  it('every template has several memos from named departments, with every blank filled', () => {
    for (const [t, texts] of Object.entries(GEN_TEXT)) {
      expect(texts.length, t).toBeGreaterThanOrEqual(4);
      expect(new Set(texts.map((x) => x.from)).size, t).toBeGreaterThanOrEqual(3);
    }
    for (let seed = 1; seed < 30; seed++) {
      for (const e of generated(careerWith(MID, seed))) {
        expect(`${e.def.title} ${e.def.memo}`).not.toMatch(/\{\w+\}/);
        for (const cond of e.def.conditions) expect(describeCondition(cond, ctx)).not.toMatch(/undefined|NaN/);
      }
    }
  });

  it('orbit windows sit above the low orbit and inside the sphere of influence, periapsis below apoapsis', () => {
    for (let seed = 1; seed < 60; seed++) {
      for (const e of generated(careerWith([...MID, 'm-ochre-flyby'], seed))) {
        for (const cond of e.def.conditions) {
          if (cond.kind !== 'orbitWindow') continue;
          const b = genBody(cond.body)!;
          expect(cond.peMin).toBeGreaterThanOrEqual(b.lowOrbit * 1000);
          expect(cond.peMin).toBeLessThan(cond.peMax);
          expect(cond.apMin).toBeGreaterThanOrEqual(cond.peMin);
          expect(cond.apMin).toBeLessThan(cond.apMax);
          expect(cond.apMax).toBeLessThan(b.soi * 1000);
        }
      }
    }
  });
});

describe('saves', () => {
  it('round-trip exactly, generated contracts and the refresh timer included', () => {
    const c = careerWith(MID, 13);
    const e = generated(c)[0];
    acceptContract(c, e.id, 5);
    observeContracts(c, loadFixture('orbit', HALDEN_SYSTEM, PART_CATALOGUE), [], ctx);
    const again = readCareer(JSON.parse(JSON.stringify(c)));
    expect(again).toEqual(c);
    expect(readContractsState(JSON.parse(JSON.stringify(c.contracts)))).toEqual(c.contracts);
  });

  it('an old milestones-only save loads and starts receiving generated offers', () => {
    // Written before Wave 4b: no generator timer, no generated entries, orbit done.
    const old = careerWith(EARLY, 17);
    old.contracts.list = old.contracts.list.filter((x) => x.def.kind === 'milestone');
    delete old.contracts.nextGenUt;
    const raw = JSON.parse(JSON.stringify(old));
    const c = readCareer(raw);
    expect(generated(c)).toEqual([]);
    expect(generatorDue(c, 1_000)).toBe(true);
    const orbit = loadFixture('orbit', HALDEN_SYSTEM, PART_CATALOGUE);
    orbit.ut = 1_000;
    observeContracts(c, orbit, [], ctx);
    expect(generated(c, 'offered').length).toBeGreaterThan(0);
    expect(c.contracts.nextGenUt).toBe(1_000 + GEN_REFRESH_INTERVAL);
  });
});

describe('the headless rule', () => {
  it('generated entries carry their terms with them (a save keeps its contracts if the data changes)', () => {
    const e = generated(careerWith(MID, 3))[0];
    expect(e.def.conditions.length).toBeGreaterThan(0);
    expect(e.def.gen?.key).toBe(`${e.def.gen!.template}:${e.def.gen!.body}`);
    expect(e.id).toMatch(/^g-\d+$/);
  });
});

describe('the early board', () => {
  it('has more distinct work than places before Pip: Brindle work comes low or high, each with its own key', () => {
    const c = careerWith(EARLY);
    const slots = eligibleSlots(capability(c));
    const keys = slots.map(slotKey);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.length).toBeGreaterThan(GEN_OFFER_CAP);
    expect(keys).toEqual(expect.arrayContaining(['orbit:brindle:low', 'orbit:brindle:high', 'drill:brindle:low', 'drill:brindle:high']));
    // The board still never holds two offers with the same key, and over a few careers more than
    // five different kinds of work turn up.
    const seen = new Set<string>();
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const board = generated(careerWith(EARLY, seed)).map((e) => e.def.gen!.key);
      expect(new Set(board).size).toBe(board.length);
      board.forEach((k) => seen.add(k));
    }
    expect(seen.size).toBeGreaterThan(GEN_OFFER_CAP);
  });

  it('a low drill stays low and a high one high; a key from before the variants blocks both', () => {
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      for (const e of generated(careerWith(EARLY, seed)).filter((x) => x.def.gen?.template === 'drill')) {
        const min = (e.def.conditions[0] as { min: number }).min;
        expect(e.def.gen!.key.endsWith(':low') ? min <= 40_000 : min >= 60_000).toBe(true);
      }
    }
    const c = careerWith(EARLY);
    for (const e of generated(c)) declineContract(c, e.id, 1);
    const old = generated(careerWith(EARLY)).find((e) => e.def.gen?.body === 'brindle')!;
    expect(old).toBeDefined();
    const legacy = { ...structuredClone(old), id: 'g-old', status: 'active' as const, def: { ...structuredClone(old.def), id: 'g-old', gen: { ...old.def.gen!, key: `${old.def.gen!.template}:brindle` } } };
    c.contracts.list.push(legacy);
    refreshGenerated(c, 2 * GEN_REFRESH_INTERVAL);
    expect(generated(c, 'offered').some((e) => e.def.gen!.template === old.def.gen!.template && e.def.gen!.body === 'brindle')).toBe(false);
  });
});
