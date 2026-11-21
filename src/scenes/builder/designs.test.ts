import { describe, expect, it } from 'vitest';
import { PART_CATALOGUE as CAT } from '../../data/parts';
import { STARTER_ROCKET } from '../../data/starterRocket';
import { BLUEPRINT_KEY_PREFIX, deleteDesign, listDesigns, loadDesign, saveDesign, type KeyValueStore } from './designs';

class FakeStore implements KeyValueStore {
  data = new Map<string, string>();
  get length() {
    return this.data.size;
  }
  key(i: number) {
    return [...this.data.keys()][i] ?? null;
  }
  getItem(k: string) {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.data.set(k, v);
  }
  removeItem(k: string) {
    this.data.delete(k);
  }
}

class BrokenStore extends FakeStore {
  override setItem(): void {
    throw new Error('QuotaExceededError');
  }
  override getItem(): string | null {
    throw new Error('SecurityError');
  }
}

describe('saved designs', () => {
  it('saves, lists, loads and deletes by name', () => {
    const store = new FakeStore();
    store.setItem('unrelated', 'x');
    expect(saveDesign(store, STARTER_ROCKET)).toBe(true);
    expect(saveDesign(store, { ...STARTER_ROCKET, name: 'Annual Review' })).toBe(true);
    expect(store.getItem(BLUEPRINT_KEY_PREFIX + 'Intern One')).not.toBeNull();
    expect(listDesigns(store)).toEqual(['Annual Review', 'Intern One']);
    const loaded = loadDesign(store, 'Intern One', CAT);
    expect('blueprint' in loaded && loaded.blueprint).toEqual(STARTER_ROCKET);
    expect(deleteDesign(store, 'Intern One')).toBe(true);
    expect(listDesigns(store)).toEqual(['Annual Review']);
  });

  it('reports missing, corrupt and stale designs instead of throwing', () => {
    const store = new FakeStore();
    expect(loadDesign(store, 'Nope', CAT)).toHaveProperty('error');
    store.setItem(BLUEPRINT_KEY_PREFIX + 'Bad', '{not json');
    expect(loadDesign(store, 'Bad', CAT)).toHaveProperty('error');
    const stale = { ...STARTER_ROCKET, parts: STARTER_ROCKET.parts.map((p) => ({ ...p, defId: p.defId === 'fin-s' ? 'fin-retired' : p.defId })) };
    store.setItem(BLUEPRINT_KEY_PREFIX + 'Stale', JSON.stringify(stale));
    const r = loadDesign(store, 'Stale', CAT);
    expect('error' in r && r.error).toContain('fin-retired');
  });

  it('survives storage that throws or is missing', () => {
    const store = new BrokenStore();
    expect(saveDesign(store, STARTER_ROCKET)).toBe(false);
    expect(loadDesign(store, 'Intern One', CAT)).toHaveProperty('error');
    expect(listDesigns(null)).toEqual([]);
    expect(saveDesign(null, STARTER_ROCKET)).toBe(false);
  });
});
