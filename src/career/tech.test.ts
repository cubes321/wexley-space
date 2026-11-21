import { describe, expect, it } from 'vitest';
import { ALL_PARTS, PART_CATALOGUE } from '../data/parts';
import { STARTER_ROCKET } from '../data/starterRocket';
import { HALDEN_SYSTEM } from '../data/system';
import { PART_PRICES } from './data/prices';
import { TECH_LAYOUT } from './data/techTree';
import { checkLaunch, newCareer, readCareer } from './index';
import { availableTech, buyTech, isPartUnlocked, lockedReason, STARTING_PARTS, TECH_TREE, techForPart, techStatus } from './tech';
import { transact } from './economy';
import type { CareerContext } from './types';

const ctx: CareerContext = { system: HALDEN_SYSTEM, catalogue: PART_CATALOGUE };
const grant = (c: ReturnType<typeof newCareer>, n: number) => transact(c, { ut: 0, kind: 'science', funds: 0, science: n, text: 'test grant' });

describe('the tech tree', () => {
  it('puts every catalogue part in exactly one node or the starting set', () => {
    for (const p of ALL_PARTS) {
      const homes = TECH_TREE.filter((n) => n.parts.includes(p.id)).length + (STARTING_PARTS.includes(p.id) ? 1 : 0);
      expect(homes, p.id).toBe(1);
    }
    for (const n of TECH_TREE) for (const p of n.parts) expect(PART_CATALOGUE[p], `${n.id}: ${p}`).toBeDefined();
    for (const p of STARTING_PARTS) expect(PART_CATALOGUE[p], p).toBeDefined();
  });

  it('is a well-formed tree of 14-18 nodes with a readable layout', () => {
    expect(TECH_TREE.length).toBeGreaterThanOrEqual(14);
    expect(TECH_TREE.length).toBeLessThanOrEqual(18);
    const ids = TECH_TREE.map((n) => n.id);
    expect(new Set(ids).size).toBe(ids.length);
    const cells = new Set<string>();
    for (const n of TECH_TREE) {
      expect(n.cost, n.id).toBeGreaterThan(0);
      expect(n.parts.length, n.id).toBeGreaterThan(0);
      expect(n.name.length).toBeGreaterThan(3);
      expect(n.description.length).toBeGreaterThan(10);
      const at = TECH_LAYOUT[n.id];
      expect(at, n.id).toBeDefined();
      expect(cells.has(`${at.col},${at.row}`), n.id).toBe(false);
      cells.add(`${at.col},${at.row}`);
      for (const r of n.requires) {
        // Prerequisites exist, come earlier in the list (so the tree has no cycles) and sit to the left.
        expect(ids.indexOf(r), `${n.id} needs ${r}`).toBeGreaterThanOrEqual(0);
        expect(ids.indexOf(r), `${n.id} needs ${r}`).toBeLessThan(ids.indexOf(n.id));
        expect(TECH_LAYOUT[r].col, `${n.id} needs ${r}`).toBeLessThan(at.col);
        expect(TECH_TREE.find((x) => x.id === r)!.cost).toBeLessThanOrEqual(n.cost);
      }
    }
    expect(Object.keys(TECH_LAYOUT).sort()).toEqual([...ids].sort());
  });

  it('every part (new instruments included) has a price', () => {
    for (const p of ALL_PARTS) expect(PART_PRICES[p.id], p.id).toBeGreaterThan(0);
  });
});

describe('a new career', () => {
  it('can launch Intern One on day one; other parts are padlocked with a reason', () => {
    const c = newCareer();
    for (const p of STARTER_ROCKET.parts) expect(isPartUnlocked(c, p.defId), p.defId).toBe(true);
    expect(checkLaunch(c, STARTER_ROCKET, ctx).ok).toBe(true);
    expect(isPartUnlocked(c, 'sci-thermometer')).toBe(true);
    expect(isPartUnlocked(c, 'probe-s')).toBe(false);
    expect(lockedReason(c, 'probe-s', ctx)).toBe(`Awaiting approval: Research & Development's "Remote Oversight" proposal (25 science).`);
    expect(lockedReason(c, 'pod-s', ctx)).toBeNull();
    expect(techForPart('probe-s')?.id).toBe('remote-oversight');
    expect(availableTech(c).map((n) => n.id)).toEqual(['measurement-culture', 'streamlining']);
  });

  it('a Wave 4a save (minimal tech and science slices) still loads and launches Intern One', () => {
    const old = JSON.parse(JSON.stringify(newCareer()));
    old.tech = { unlocked: [] };
    old.scienceData = { log: [] };
    const c = readCareer(old);
    expect(checkLaunch(c, STARTER_ROCKET, ctx).ok).toBe(true);
    const { tech: _t, scienceData: _s, ...older } = old;
    expect(checkLaunch(readCareer(older), STARTER_ROCKET, ctx).ok).toBe(true);
  });
});

describe('buying tech', () => {
  it('refuses unknown, unaffordable, out-of-order and repeat purchases, changing nothing', () => {
    const c = newCareer();
    const before = JSON.stringify(c);
    expect(buyTech(c, 'warp-drive', 0)).toMatchObject({ ok: false, message: expect.stringMatching(/no proposal "warp-drive"/) });
    expect(buyTech(c, 'streamlining', 0)).toMatchObject({ ok: false, message: expect.stringMatching(/needs 10 science; the programme has 0/) });
    expect(buyTech(c, 'quick-wins', 0)).toMatchObject({ ok: false, message: expect.stringMatching(/before "Streamlining Initiative"/) });
    expect(JSON.stringify(c)).toBe(before);
    grant(c, 100);
    expect(buyTech(c, 'soft-landing', 0)).toMatchObject({ ok: false, message: expect.stringMatching(/before "Long-Horizon Planning" and "Duty of Care"/) });
    expect(buyTech(c, 'streamlining', 0).ok).toBe(true);
    expect(buyTech(c, 'streamlining', 0)).toMatchObject({ ok: false, message: expect.stringMatching(/already been approved/) });
  });

  it('spends science through the ledger and unlocks the node\'s parts', () => {
    const c = newCareer();
    grant(c, 30);
    const node = TECH_TREE.find((n) => n.id === 'streamlining')!;
    expect(techStatus(c, node)).toBe('available');
    expect(techStatus(c, TECH_TREE.find((n) => n.id === 'quick-wins')!)).toBe('locked');
    const r = buyTech(c, 'streamlining', 42);
    expect(r).toMatchObject({ ok: true, notices: [{ kind: 'science', science: -10 }] });
    expect(c.science).toBe(20);
    expect(c.ledger.at(-1)).toMatchObject({ ut: 42, kind: 'tech', science: -10, funds: 0, text: 'Research approved: Streamlining Initiative' });
    expect(c.tech.unlocked).toEqual(['streamlining']);
    expect(techStatus(c, node)).toBe('owned');
    for (const p of node.parts) expect(isPartUnlocked(c, p)).toBe(true);
    expect(availableTech(c).map((n) => n.id)).toEqual(['measurement-culture', 'quick-wins', 'duty-of-care']);
    expect(techStatus(c, TECH_TREE.find((n) => n.id === 'quick-wins')!)).toBe('available');
    grant(c, -15);
    expect(techStatus(c, TECH_TREE.find((n) => n.id === 'quick-wins')!)).toBe('unaffordable');
  });

  it('the whole tree can be bought in order, and then every part is unlocked', () => {
    const c = newCareer();
    const total = TECH_TREE.reduce((s, n) => s + n.cost, 0);
    grant(c, total);
    for (const n of TECH_TREE) expect(buyTech(c, n.id, 0).ok, n.id).toBe(true);
    expect(c.science).toBe(0);
    for (const p of ALL_PARTS) expect(isPartUnlocked(c, p.id), p.id).toBe(true);
    expect(availableTech(c)).toEqual([]);
  });
});
