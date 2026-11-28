import { describe, expect, it } from 'vitest';
import { TECH_TREE } from './tech';
import { CareerDataError, copyCareer, newCareer, readCareer } from './index';
import { acceptContract } from './contracts';
import { buyTech, isPartUnlocked } from './tech';
import { hireCrew } from './crew';

describe('career state', () => {
  it('is plain JSON and reads back unchanged', () => {
    const c = newCareer(0, 7);
    acceptContract(c, 'm-orbit', 12);
    const back = readCareer(JSON.parse(JSON.stringify(c)));
    expect(back).toEqual(c);
    expect(copyCareer(c)).toEqual(c);
  });

  it('is deterministic: the same inputs give the same career', () => {
    expect(JSON.stringify(newCareer(5, 3))).toBe(JSON.stringify(newCareer(5, 3)));
  });

  it('refuses damaged or newer records with a readable message', () => {
    const good = JSON.parse(JSON.stringify(newCareer()));
    expect(() => readCareer(null)).toThrow(CareerDataError);
    expect(() => readCareer({ ...good, version: 99 })).toThrow(/newer edition/);
    expect(() => readCareer({ ...good, funds: 'many' })).toThrow(/funds or science/);
    expect(() => readCareer({ ...good, contracts: { list: [{ id: 'x' }] } })).toThrow(/damaged: a contract is malformed/);
    // Missing optional slices are repaired with defaults (a Wave 4b slice may not exist yet in old saves).
    const { tech: _tech, scienceData: _sd, ...rest } = good;
    const repaired = readCareer(rest);
    expect(repaired.crew).toEqual(newCareer().crew);
    expect(repaired.tech).toEqual({ unlocked: [] });
    expect(repaired.scienceData).toEqual({ log: [] });
  });

  it('a Wave 4a career (an empty crew roster, or none) keeps every part it could fly; a 4b one does not', () => {
    const good = JSON.parse(JSON.stringify(newCareer()));
    const all = TECH_TREE.map((n) => n.id);
    expect(readCareer({ ...good, crew: { roster: [] }, tech: { unlocked: [] } }).tech.unlocked).toEqual(all);
    const { crew: _crew, ...noCrew } = good;
    expect(readCareer(noCrew).tech.unlocked).toEqual(all);
    const c = readCareer({ ...good, crew: { roster: [] } });
    expect(isPartUnlocked(c, 'probe-s')).toBe(true);
    expect(c.crew.roster).toHaveLength(4); // and it gets the founding crew
    // A Wave 4b career with nothing bought stays as it is.
    expect(readCareer(good).tech.unlocked).toEqual([]);
    expect(isPartUnlocked(readCareer(good), 'probe-s')).toBe(false);
  });
});

describe('the minimal Wave 4b modules', () => {
  it('tech: everything unlocked, nothing to buy; crew: unlimited, nobody to hire', () => {
    const c = newCareer();
    expect(isPartUnlocked(c, 'pod-s')).toBe(true);
    expect(buyTech(c, 'anything', 0).ok).toBe(false);
    expect(hireCrew(c, 0).ok).toBe(true);
  });
});

describe('the career model stays headless', () => {
  it('imports nothing from the DOM, Pixi, Preact or the app (scenes excepted)', () => {
    const sources = import.meta.glob(['./**/*.ts', '!./**/*.test.ts', '!./scenes/**'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
    const files = Object.entries(sources);
    expect(files.length).toBeGreaterThan(5);
    for (const [f, raw] of files) {
      // Comments may mention anything ("a transfer window"); only code is checked.
      const src = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
      expect(src, f).not.toMatch(/from '(pixi\.js|preact|@preact\/[^']+|preact\/[^']+)'/);
      expect(src, f).not.toMatch(/from '\.\.\/(app|render|ui|scenes|input)\//);
      expect(src, f).not.toMatch(/\b(window|document|Math\.random|Date\.now|performance)\b/);
    }
  });
});
