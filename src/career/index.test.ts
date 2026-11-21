import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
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
    const { crew: _crew, tech: _tech, scienceData: _sd, ...rest } = good;
    const repaired = readCareer(rest);
    expect(repaired.crew).toEqual({ roster: [] });
    expect(repaired.tech).toEqual({ unlocked: [] });
    expect(repaired.scienceData).toEqual({ log: [] });
  });
});

describe('the minimal Wave 4b modules', () => {
  it('tech: everything unlocked, nothing to buy; crew: unlimited, nobody to hire', () => {
    const c = newCareer();
    expect(isPartUnlocked(c, 'pod-s')).toBe(true);
    expect(buyTech(c, 'anything', 0).ok).toBe(false);
    expect(hireCrew(c, 0).ok).toBe(false);
  });
});

describe('the career model stays headless', () => {
  it('imports nothing from the DOM, Pixi, Preact or the app (scenes excepted)', () => {
    const dir = __dirname;
    const files: string[] = [];
    const walk = (d: string) => {
      for (const e of readdirSync(d, { withFileTypes: true })) {
        if (e.isDirectory()) {
          if (e.name !== 'scenes') walk(join(d, e.name));
        } else if (/\.ts$/.test(e.name) && !e.name.endsWith('.test.ts')) files.push(join(d, e.name));
      }
    };
    walk(dir);
    expect(files.length).toBeGreaterThan(5);
    for (const f of files) {
      const src = readFileSync(f, 'utf8');
      expect(src, f).not.toMatch(/from '(pixi\.js|preact|@preact\/[^']+|preact\/[^']+)'/);
      expect(src, f).not.toMatch(/from '\.\.\/(app|render|ui|scenes|input)\//);
      expect(src, f).not.toMatch(/\b(window|document|Math\.random|Date\.now|performance)\b/);
    }
  });
});
