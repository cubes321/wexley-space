import { describe, expect, it } from 'vitest';
import type { BodyDef, SimEvent, VesselState, WorldState } from '../core/types';
import { PART_CATALOGUE } from '../data/parts';
import { HALDEN_SYSTEM } from '../data/system';
import { BODY_FACTOR, EXPERIMENTS, INSTRUMENT_PARTS, SITUATIONS } from './data/science';
import { newCareer, readCareer } from './index';
import {
  baseValue,
  describeKey,
  flyingHighAltitude,
  loseScience,
  newScienceState,
  observeScience,
  passedSituations,
  readScienceState,
  recoverScience,
  scienceSituation,
  spaceHighAltitude,
  splitScience,
} from './science';
import type { CareerContext } from './types';
import { elementsToState, orbitPeriod, stateToElements } from '../core/orbit';

const ctx: CareerContext = { system: HALDEN_SYSTEM, catalogue: PART_CATALOGUE };
const bodies = HALDEN_SYSTEM.bodies;
const HOME = 'brindle';

/** A vessel with just what science looks at: where it is and which parts it has. */
function vessel(id: string, bodyId: string, where: number | 'landed', parts: string[]): VesselState {
  const body = bodies[bodyId];
  return {
    id,
    name: `Vessel ${id}`,
    parentBodyId: bodyId,
    situation: where === 'landed' ? 'landed' : 'flight',
    pos: { x: 0, y: body.radius + (where === 'landed' ? 0 : where) },
    vel: { x: 0, y: 0 },
    angle: 0,
    angVel: 0,
    throttle: 0,
    sasMode: 'off',
    sasTarget: 0,
    nextStage: 0,
    rootPartId: 'p0',
    parts: parts.map((defId, i) => ({ id: `p${i}`, defId, parentId: i === 0 ? null : 'p0', pos: { x: 0, y: -i }, flip: false, stage: -1, resources: {}, active: false })),
    orbit: null,
    landedSurfaceAngle: where === 'landed' ? 0 : null,
    launchUt: 0,
  } as VesselState;
}

const world = (ut: number, ...vessels: VesselState[]): WorldState => ({ ut, vessels, activeVesselId: vessels[0]?.id ?? null, warpIndex: 0, nextVesselSeq: 100 });
const touchdown = (v: VesselState): SimEvent => ({ type: 'landed', ut: 0, vesselId: v.id, bodyId: v.parentBodyId, speed: 2 });

describe('science situations', () => {
  it('classifies the home world by altitude, and counts landing only at a touchdown', () => {
    const b = bodies.brindle;
    expect(flyingHighAltitude(b)).toBe(16_000);
    expect(spaceHighAltitude(b)).toBe(b.radius);
    const at = (alt: number | 'landed', td = false) => {
      const v = vessel('a', 'brindle', alt, ['probe-s']);
      return scienceSituation(v, b, HOME, td);
    };
    expect(at(500)).toBe('flyingLow');
    expect(at(15_999)).toBe('flyingLow');
    expect(at(16_000)).toBe('flyingHigh');
    expect(at(63_999)).toBe('flyingHigh');
    expect(at(64_000)).toBe('spaceLow');
    expect(at(80_000)).toBe('spaceLow');
    expect(at(640_000)).toBe('spaceHigh');
    expect(at('landed')).toBeNull(); // the pad
    expect(at('landed', true)).toBe('landed');
  });

  it('classifies every body sensibly: airless bodies have no flying, high space is inside the SOI', () => {
    for (const b of Object.values(bodies) as BodyDef[]) {
      expect(spaceHighAltitude(b) + b.radius, b.id).toBeLessThan(b.soiRadius);
      const v = (alt: number | 'landed') => scienceSituation(vessel('x', b.id, alt, ['probe-s']), b, HOME);
      if (b.atmosphere) {
        expect(v(10), b.id).toBe('flyingLow');
        expect(v(b.atmosphere.height * 0.5), b.id).toBe('flyingHigh');
        expect(v(b.atmosphere.height + 1), b.id).toBe('spaceLow');
      } else {
        expect(v(10), b.id).toBe('spaceLow'); // just off the ground, nothing to fly in
        expect(v(spaceHighAltitude(b) - 1), b.id).toBe('spaceLow');
      }
      expect(v(spaceHighAltitude(b) + 1), b.id).toBe('spaceHigh');
      if (b.id !== HOME) expect(v('landed'), b.id).toBe('landed');
    }
  });

  it('values places further and harder places more, and Brindle by hand', () => {
    const t = EXPERIMENTS.thermometer;
    expect(SITUATIONS.map((s) => baseValue(t, 'brindle', s, HOME))).toEqual([2, 4, 6, 8, 10]);
    expect(SITUATIONS.map((s) => baseValue(EXPERIMENTS['crew-report'], 'brindle', s, HOME))).toEqual([1, 2, 3, 4, 5]);
    expect(baseValue(t, 'pip', 'landed', HOME)).toBe(4 * 3 * 3);
    for (const id of Object.keys(bodies)) expect(BODY_FACTOR[id], id).toBeGreaterThan(0);
    expect(BODY_FACTOR.pip).toBeGreaterThan(BODY_FACTOR.brindle);
    expect(BODY_FACTOR.ochre).toBeGreaterThan(BODY_FACTOR.pip);
    expect(describeKey('thermometer:pip:landed', ctx)).toBe('Thermometer, landed on Pip');
  });

  it('every instrument is a catalogue part, and every experiment has an instrument', () => {
    for (const p of Object.keys(INSTRUMENT_PARTS)) expect(PART_CATALOGUE[p], p).toBeDefined();
    for (const e of Object.keys(EXPERIMENTS)) expect(Object.values(INSTRUMENT_PARTS)).toContain(e);
  });
});

/** A vessel on rails on a Brindle orbit (periapsis and apoapsis altitudes, m), `t` seconds after periapsis. */
function onRails(id: string, peAlt: number, apAlt: number, t: number, parts: string[]): VesselState {
  const b = bodies.brindle;
  const rp = b.radius + peAlt;
  const ra = b.radius + apAlt;
  const a = (rp + ra) / 2;
  const el = stateToElements({ pos: { x: rp, y: 0 }, vel: { x: 0, y: Math.sqrt(b.mu * (2 / rp - 1 / a)) } }, b.mu, 0);
  const sv = elementsToState(el, b.mu, t);
  return { ...vessel(id, 'brindle', 0, parts), situation: 'rails', orbit: el, pos: sv.pos, vel: sv.vel };
}

describe('high warp', () => {
  const b = bodies.brindle;
  const hi = spaceHighAltitude(b);

  const parts = ['probe-s', 'sci-thermometer'];

  it('counts low space passed through in one frame: periapsis below the line, passed since the last look', () => {
    const period = orbitPeriod(onRails('a', 100_000, 4 * hi, 0, parts).orbit!, b.mu);
    // A quarter orbit after periapsis, looked at last just before periapsis: one big rails frame.
    const out = onRails('a', 100_000, 4 * hi, period / 4, parts);
    expect(scienceSituation(out, b, HOME)).toBe('spaceHigh');
    expect(passedSituations(out, b, -60, period / 4)).toEqual(['spaceLow']);
    const c = newCareer();
    c.scienceData.lastUt = -60;
    observeScience(c, world(period / 4, out), [], ctx);
    expect(c.scienceData.log.map((r) => r.key)).toEqual(['thermometer:brindle:spaceHigh', 'thermometer:brindle:spaceLow']);
    expect(c.scienceData.lastUt).toBe(period / 4);
    // Coming back down through low space with the apoapsis passed in the frame: high space counts.
    expect(passedSituations(onRails('a', 100_000, 4 * hi, period - 60, parts), b, period / 4, period - 60)).toEqual(['spaceHigh']);
  });

  it('does not count a band the vessel was never in during the frame', () => {
    const period = orbitPeriod(onRails('a', 100_000, 4 * hi, 0, parts).orbit!, b.mu);
    // Heading in through low space with a high apoapsis, but looked at a moment ago (a burn just
    // raised the apoapsis on the descending half of a parking orbit, at 1x): nothing skipped.
    const back = onRails('a', 100_000, 4 * hi, period - 60, parts);
    expect(scienceSituation(back, b, HOME)).toBe('spaceLow');
    expect(passedSituations(back, b, period - 60 - 1 / 60, period - 60)).toEqual([]);
    // Heading out in high space a moment after a look: the periapsis was long ago.
    expect(passedSituations(onRails('a', 100_000, 4 * hi, period / 4, parts), b, period / 4 - 1, period / 4)).toEqual([]);
    // No earlier look (a new career, an old save): nothing to compare with.
    expect(passedSituations(onRails('a', 100_000, 4 * hi, period / 4, parts), b, undefined, period / 4)).toEqual([]);
    // A low circular orbit has nothing above the line, however long the frame.
    expect(passedSituations(onRails('c', 100_000, 110_000, 500, ['probe-s']), b, 0, 10 * period)).toEqual([]);
    expect(passedSituations(vessel('d', 'brindle', 2 * hi, ['probe-s']), b, 0, 1e6)).toEqual([]);
  });

  it('a vessel that entered the sphere in the frame came in through high space', () => {
    const period = orbitPeriod(onRails('a', 100_000, 4 * hi, 0, parts).orbit!, b.mu);
    const low = onRails('a', 100_000, 4 * hi, period - 60, parts);
    expect(passedSituations(low, b, period - 61, period - 60, true)).toEqual(['spaceHigh']);
    // The last look survives a save.
    const c = newCareer();
    c.scienceData.lastUt = 42;
    expect(readScienceState(JSON.parse(JSON.stringify(c.scienceData))).lastUt).toBe(42);
  });
});

describe('staging', () => {
  it('data aboard moves with the command part, and stays put when both halves have one', () => {
    const c = newCareer();
    observeScience(c, world(1, vessel('a', 'brindle', 500, ['probe-s', 'sci-thermometer'])), [], ctx);
    const stage = vessel('a', 'brindle', 600, ['tank-s-2000']);
    const probe = vessel('n', 'brindle', 600, ['probe-s', 'sci-thermometer']);
    splitScience(c, 'a', 'n', world(2, stage, probe), ctx);
    expect(c.scienceData.log[0]).toMatchObject({ vesselId: 'n', vesselName: 'Vessel n', held: 4 });
    // Both halves with a command part: it stays with the original.
    splitScience(c, 'n', 'm', world(3, probe, vessel('m', 'brindle', 600, ['probe-s'])), ctx);
    expect(c.scienceData.log[0].vesselId).toBe('n');
  });
});

describe('readings', () => {
  it('pay in full once, a quarter on a repeat by another vessel, then nothing; never twice by one vessel', () => {
    const c = newCareer();
    const a = vessel('a', 'brindle', 500, ['probe-s', 'sci-thermometer']);
    const n1 = observeScience(c, world(10, a), [], ctx);
    expect(n1).toHaveLength(1);
    expect(n1[0].text).toMatch(/Thermometer, flying low over Brindle \(\+4 science on recovery\)/);
    expect(c.scienceData.log).toEqual([{ key: 'thermometer:brindle:flyingLow', ut: 10, points: 0, vesselId: 'a', vesselName: 'Vessel a', held: 4 }]);
    expect(observeScience(c, world(11, a), [], ctx)).toEqual([]); // same vessel, same place
    const b = vessel('b', 'brindle', 900, ['probe-s', 'sci-thermometer']);
    observeScience(c, world(12, b), [], ctx);
    expect(c.scienceData.log.at(-1)).toMatchObject({ vesselId: 'b', held: 1 }); // round(4 × 0.25)
    const d = vessel('d', 'brindle', 900, ['probe-s', 'sci-thermometer']);
    expect(observeScience(c, world(13, d), [], ctx)).toEqual([]); // exhausted
    expect(c.science).toBe(0); // nothing paid until it comes home
  });

  it('needs a command part; a crewed pod files a crew report; the pressure gauge needs air', () => {
    const c = newCareer();
    expect(observeScience(c, world(1, vessel('debris', 'brindle', 500, ['tank-s-2000', 'sci-thermometer'])), [], ctx)).toEqual([]);
    // An empty pod writes nothing; with somebody aboard it files a crew report.
    expect(observeScience(c, world(1, vessel('pod', 'brindle', 500, ['pod-s'])), [], ctx)).toEqual([]);
    Object.assign(c.crew.roster[0], { status: 'assigned', vesselId: 'pod' });
    observeScience(c, world(1, vessel('pod', 'brindle', 500, ['pod-s'])), [], ctx);
    expect(c.scienceData.log.map((r) => r.key)).toEqual(['crew-report:brindle:flyingLow']);
    expect(observeScience(c, world(2, vessel('p', 'pip', 5_000, ['probe-s', 'sci-barometer'])), [], ctx)).toEqual([]);
    observeScience(c, world(3, vessel('q', 'pip', 'landed', ['probe-s', 'sci-scoop', 'sci-materials'])), [], ctx);
    expect(c.scienceData.log.slice(1).map((r) => [r.key, r.held])).toEqual([
      ['materials:pip:landed', 8 * 3 * 3],
      ['surface:pip:landed', 10 * 3 * 3],
    ]);
  });

  it('are banked on recovery through the ledger, once', () => {
    const c = newCareer();
    Object.assign(c.crew.roster[0], { status: 'assigned', vesselId: 'a' });
    const v = vessel('a', 'brindle', 20_000, ['pod-s', 'sci-thermometer']);
    observeScience(c, world(5, v), [], ctx); // flying high: crew 3, thermometer 6
    const landed = vessel('a', 'brindle', 'landed', ['pod-s', 'sci-thermometer']);
    observeScience(c, world(6, landed), [touchdown(landed)], ctx); // landed at home: 1 + 2
    const notices = recoverScience(c, landed, 7, ctx);
    expect(notices).toEqual([{ kind: 'science', text: 'Data banked: +12 science from Vessel a (4 readings).', science: 12, vesselId: 'a' }]);
    expect(c.science).toBe(12);
    expect(c.ledger.at(-1)).toMatchObject({ kind: 'science', science: 12, funds: 0, vesselId: 'a' });
    expect(c.scienceData.log.every((r) => r.held === undefined)).toBe(true);
    expect(c.scienceData.log.map((r) => r.points)).toEqual([3, 6, 1, 2]);
    expect(recoverScience(c, landed, 8, ctx)).toEqual([]);
    expect(loseScience(c, 'a', 9)).toEqual([]);
  });

  it('are lost with the vessel, and the place pays in full again', () => {
    const c = newCareer();
    const v = vessel('a', 'brindle', 500, ['probe-s', 'sci-thermometer']);
    observeScience(c, world(1, v), [], ctx);
    expect(loseScience(c, 'a', 2)).toEqual([{ kind: 'science', text: 'Data lost with Vessel a: 1 reading, 4 science that will never be filed.', vesselId: 'a' }]);
    expect(c.scienceData.log).toEqual([]);
    expect(loseScience(c, 'a', 3)).toEqual([]);
    observeScience(c, world(4, vessel('b', 'brindle', 500, ['probe-s', 'sci-thermometer'])), [], ctx);
    expect(c.scienceData.log[0].held).toBe(4);
  });

  it('transmit 40% at once with an antenna, the rest on recovery (or lost with the vessel)', () => {
    const c = newCareer();
    const v = vessel('a', 'brindle', 20_000, ['probe-s', 'sci-thermometer', 'antenna-s']);
    const n = observeScience(c, world(1, v), [], ctx);
    expect(n).toEqual([{ kind: 'science', text: 'Reading logged and transmitted: Thermometer, flying high over Brindle. 4 more on recovery.', science: 2, vesselId: 'a' }]);
    expect(c.science).toBe(2); // round(6 × 0.4)
    expect(c.ledger.at(-1)).toMatchObject({ kind: 'science', science: 2 });
    expect(c.scienceData.log[0]).toMatchObject({ points: 2, sent: 2, held: 4 });
    recoverScience(c, v, 2, ctx);
    expect(c.science).toBe(6);
    expect(c.scienceData.log[0]).toEqual({ key: 'thermometer:brindle:flyingHigh', ut: 1, points: 6, sent: 2, vesselId: 'a', vesselName: 'Vessel a' });

    const w = vessel('b', 'pip', 10_000, ['probe-s', 'sci-thermometer', 'antenna-s']);
    observeScience(c, world(3, w), [], ctx); // 4 × 3 × 2 = 24: 10 sent, 14 held
    expect(c.science).toBe(16);
    expect(loseScience(c, 'b', 4)[0].text).toMatch(/14 science/);
    expect(c.scienceData.log.at(-1)).toEqual({ key: 'thermometer:pip:spaceLow', ut: 3, points: 10, sent: 10, vesselId: 'b', vesselName: 'Vessel b' });
    // The transmitted reading stays on file: the next one there is a repeat.
    observeScience(c, world(5, vessel('c', 'pip', 10_000, ['probe-s', 'sci-thermometer'])), [], ctx);
    expect(c.scienceData.log.at(-1)).toMatchObject({ vesselId: 'c', held: 6 });
  });
});

describe('the science slice in saves', () => {
  it('reads back unchanged, and a Wave 4a slice still loads', () => {
    const c = newCareer();
    observeScience(c, world(1, vessel('a', 'brindle', 20_000, ['probe-s', 'sci-thermometer', 'antenna-s'])), [], ctx);
    expect(readCareer(JSON.parse(JSON.stringify(c)))).toEqual(c);
    expect(readScienceState({ log: [{ key: 'brindle:upper', ut: 1, points: 3 }] })).toEqual({ log: [{ key: 'brindle:upper', ut: 1, points: 3 }] });
    expect(readScienceState(undefined)).toEqual(newScienceState());
    expect(readScienceState({ log: [{ key: 'x' }, null, { key: 'y', ut: 1, points: 2, held: -1 }] })).toEqual({ log: [{ key: 'y', ut: 1, points: 2 }] });
  });
});
