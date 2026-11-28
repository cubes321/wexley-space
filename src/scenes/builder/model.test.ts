import { describe, expect, it } from 'vitest';
import type { Blueprint, BlueprintPart, Vec2 } from '../../core/types';
import { PART_CATALOGUE as CAT } from '../../data/parts';
import { STARTER_ROCKET } from '../../data/starterRocket';
import { HALDEN_SYSTEM } from '../../data/system';
import {
  addStage,
  attachAssembly,
  autoStages,
  designFromBlueprint,
  deletePart,
  emptyDesign,
  findSnap,
  mirrorOf,
  moveToStage,
  newAssembly,
  partAt,
  pickUp,
  placeRoot,
  removeStage,
  resetStaging,
  mismatchedJoins,
  sizeMismatchNear,
  stackTargets,
  stageEntries,
  toBlueprint,
  type Design,
} from './model';
import { designReport, readoutEnvironments, thrustBalance } from './report';
import { NEUTRAL_INPUT, PHYSICS_DT } from '../../core/types';
import { createWorld } from '../../core/world';

const SNAP = 0.5;

/** Simulate the player dropping a palette part with its centre at `point`. */
function drop(d: Design, defId: string, point: Vec2, symmetry = false): Design {
  const asm = newAssembly(defId, CAT);
  if (d.parts.length === 0) {
    const next = placeRoot(d, CAT, asm);
    expect(next.parts.length).toBe(1);
    return next;
  }
  const snap = findSnap(d, CAT, asm, point, SNAP, symmetry);
  if (!snap) throw new Error(`No snap for ${defId} at ${point.x},${point.y}`);
  return attachAssembly(d, CAT, asm, snap);
}

const starterPos = (id: string) => STARTER_ROCKET.parts.find((p) => p.id === id)!.pos;

/** Build Intern One top-down, the way a player would, aiming at the reference positions. */
function buildInternOne(): Design {
  let d = emptyDesign('Intern One');
  d = drop(d, 'pod-s', { x: 0, y: 0 });
  d = drop(d, 'chute-s', starterPos('chute'));
  d = drop(d, 'tank-s-2000', starterPos('tank-u'));
  d = drop(d, 'engine-s-liquid', starterPos('engine-u'));
  d = drop(d, 'decoupler-s', starterPos('decoupler'));
  d = drop(d, 'tank-s-2000', starterPos('tank-l1'));
  d = drop(d, 'tank-s-2000', starterPos('tank-l2'));
  d = drop(d, 'tank-s-2000', starterPos('tank-l3'));
  d = drop(d, 'engine-s-liquid', starterPos('engine-l'));
  d = drop(d, 'fin-s', starterPos('fin-left'), true);
  return d;
}

/**
 * Structural equivalence: match parts by def and position (1 mm), then compare parents,
 * attachments, flips and stages through that matching.
 */
function expectEquivalent(a: Blueprint, b: Blueprint): void {
  expect(a.parts.length).toBe(b.parts.length);
  const match = new Map<string, string>();
  for (const p of a.parts) {
    const q = b.parts.find(
      (q) => q.defId === p.defId && Math.abs(q.pos.x - p.pos.x) < 1e-3 && Math.abs(q.pos.y - p.pos.y) < 1e-3,
    );
    expect(q, `no counterpart for ${p.id} (${p.defId})`).toBeDefined();
    match.set(p.id, q!.id);
  }
  expect(new Set(match.values()).size).toBe(a.parts.length);
  expect(match.get(a.rootId)).toBe(b.rootId);
  for (const p of a.parts) {
    const q = b.parts.find((x) => x.id === match.get(p.id))!;
    expect(p.parentId === null ? null : match.get(p.parentId)).toBe(q.parentId);
    expect(p.attach).toEqual(q.attach);
    expect(p.flip).toBe(q.flip);
    expect(p.stage).toBe(q.stage);
  }
}

describe('building Intern One by hand', () => {
  it('yields a blueprint equivalent to STARTER_ROCKET', () => {
    const bp = toBlueprint(buildInternOne())!;
    expect(bp.name).toBe('Intern One');
    expectEquivalent(bp, STARTER_ROCKET);
  });

  it('gives the same staging whatever the build order', () => {
    // Lower stage first, parachute last, fins before the bottom engine.
    let d = emptyDesign('Intern One');
    d = drop(d, 'pod-s', { x: 0, y: 0 });
    d = drop(d, 'tank-s-2000', starterPos('tank-u'));
    d = drop(d, 'engine-s-liquid', starterPos('engine-u'));
    d = drop(d, 'decoupler-s', starterPos('decoupler'));
    d = drop(d, 'tank-s-2000', starterPos('tank-l1'));
    d = drop(d, 'tank-s-2000', starterPos('tank-l2'));
    d = drop(d, 'tank-s-2000', starterPos('tank-l3'));
    d = drop(d, 'fin-s', starterPos('fin-left'), true);
    d = drop(d, 'engine-s-liquid', starterPos('engine-l'));
    d = drop(d, 'chute-s', starterPos('chute'));
    expectEquivalent(toBlueprint(d)!, STARTER_ROCKET);
  });

  it('shows the reference readouts', () => {
    const r = designReport(toBlueprint(buildInternOne()), CAT, HALDEN_SYSTEM);
    expect(r.wetMass).toBe(11_240);
    expect(r.totalDeltaVVac).toBeGreaterThan(4_780);
    expect(r.totalDeltaVVac).toBeLessThan(4_800);
    expect(r.rows[0].sl.twr.toFixed(2)).toBe('1.53');
    expect(r.rows.map((x) => x.stage)).toEqual([0, 1, 2]);
    expect(r.rows[0].sl.burnTime).toBeGreaterThan(0);
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([]);
  });

  it('round-trips through a blueprint', () => {
    const d = buildInternOne();
    const bp = toBlueprint(d)!;
    const back = designFromBlueprint(JSON.parse(JSON.stringify(bp)), CAT);
    expect(back.autoStaging).toBe(true);
    expect(toBlueprint(back)).toEqual(bp);
    // Loading the reference rocket itself works too, and new parts get unused ids.
    const ref = designFromBlueprint(STARTER_ROCKET, CAT);
    expectEquivalent(toBlueprint(ref)!, STARTER_ROCKET);
    const more = drop(ref, 'fin-s', { x: -1.0, y: -1.95 }, true);
    const ids = more.parts.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain('p1');
  });
});

describe('placement rules', () => {
  it('only starts a design with a command part', () => {
    const d = emptyDesign();
    expect(placeRoot(d, CAT, newAssembly('tank-s-2000', CAT)).parts).toHaveLength(0);
    const ok = placeRoot(d, CAT, newAssembly('probe-s', CAT));
    expect(ok.parts).toHaveLength(1);
    expect(ok.parts[0].pos).toEqual({ x: 0, y: 0 });
    expect(ok.rootId).toBe(ok.parts[0].id);
  });

  it('does not offer nodes already in use', () => {
    let d = drop(emptyDesign(), 'pod-s', { x: 0, y: 0 });
    expect(stackTargets(d, CAT, newAssembly('tank-s-2000', CAT))).toHaveLength(2);
    d = drop(d, 'tank-s-2000', { x: 0, y: -1.55 });
    const targets = stackTargets(d, CAT, newAssembly('tank-s-2000', CAT));
    // pod top, tank bottom; the pod's bottom node and the tank's top node are taken.
    expect(targets.map((t) => t.attach)).toEqual([
      { kind: 'stack', parentNode: 'top', childNode: 'bottom' },
      { kind: 'stack', parentNode: 'bottom', childNode: 'top' },
    ]);
    // A nose cone has only a bottom node, so it is only offered upward-facing nodes.
    const nose = stackTargets(d, CAT, newAssembly('nose-s', CAT));
    expect(nose).toHaveLength(1);
    expect(nose[0].pos.y).toBeCloseTo(0.55 + 0.5, 9);
  });

  it('snaps to the nearest node within range and nowhere else', () => {
    const d = drop(emptyDesign(), 'pod-s', { x: 0, y: 0 });
    const asm = newAssembly('tank-s-2000', CAT);
    const below = findSnap(d, CAT, asm, { x: 0.2, y: -1.4 }, SNAP, false)!;
    expect(below.attach).toEqual({ kind: 'stack', parentNode: 'bottom', childNode: 'top' });
    expect(below.pos).toEqual({ x: 0, y: -1.55 });
    expect(findSnap(d, CAT, asm, { x: 5, y: -1.4 }, SNAP, false)).toBeNull();
  });

  it('places radial parts on either side, snapped to a grid, and refuses overlaps', () => {
    let d = drop(emptyDesign(), 'pod-s', { x: 0, y: 0 });
    d = drop(d, 'tank-s-2000', { x: 0, y: -1.55 });
    const fin = newAssembly('fin-s', CAT);
    const left = findSnap(d, CAT, fin, { x: -1.1, y: -1.93 }, SNAP, false)!;
    expect(left.attach).toEqual({ kind: 'radial', side: 'left', offsetY: -0.4 });
    expect(left.mirror).toBeNull();
    const right = findSnap(d, CAT, fin, { x: 1.0, y: -1.55 }, SNAP, false)!;
    expect(right.attach).toEqual({ kind: 'radial', side: 'right', offsetY: 0 });
    d = attachAssembly(d, CAT, fin, right);
    expect(d.parts.find((p) => p.defId === 'fin-s')!.flip).toBe(true);
    // The same spot is now taken.
    expect(findSnap(d, CAT, fin, { x: 1.0, y: -1.55 }, 0.05, false)).toBeNull();
    // Parts that are not radially attachable (an engine) never snap to sides; liquid tanks do.
    expect(findSnap(d, CAT, newAssembly('engine-s-liquid', CAT), { x: -1.2, y: -1.55 }, 0.3, false)).toBeNull();
    expect(findSnap(d, CAT, newAssembly('tank-s-1000', CAT), { x: -1.25, y: -1.55 }, 0.3, false)?.attach).toMatchObject({ kind: 'radial', side: 'left' });
  });

  it('places a symmetric pair and picks the pair up together', () => {
    let d = drop(emptyDesign(), 'pod-s', { x: 0, y: 0 });
    d = drop(d, 'tank-s-2000', { x: 0, y: -1.55 });
    d = drop(d, 'fin-s', { x: -1, y: -1.95 }, true);
    const fins = d.parts.filter((p) => p.defId === 'fin-s');
    expect(fins).toHaveLength(2);
    expect(fins.map((f) => f.flip)).toEqual([false, true]);
    expect(fins.map((f) => f.pos.x)).toEqual([-1, 1]);
    expect(mirrorOf(d.parts, fins[0].id)).toBe(fins[1].id);

    const picked = pickUp(d, CAT, fins[1].id, true)!;
    expect(picked.design.parts.filter((p) => p.defId === 'fin-s')).toHaveLength(0);
    expect(picked.held.parts).toHaveLength(1);
    // Without symmetry only the one fin comes off.
    expect(deletePart(d, CAT, fins[0].id, false).parts.filter((p) => p.defId === 'fin-s')).toHaveLength(1);
  });

  it('picks up a subtree and re-attaches it elsewhere', () => {
    let d = buildInternOne();
    const decoupler = d.parts.find((p) => p.defId === 'decoupler-s')!;
    const picked = pickUp(d, CAT, decoupler.id, true)!;
    expect(picked.held.parts.map((p) => p.defId)).toEqual([
      'decoupler-s', 'tank-s-2000', 'tank-s-2000', 'tank-s-2000', 'engine-s-liquid', 'fin-s', 'fin-s',
    ]);
    expect(picked.held.parts[0].pos).toEqual({ x: 0, y: 0 });
    expect(picked.design.parts).toHaveLength(4);
    // Put it straight back where it was.
    d = picked.design;
    const snap = findSnap(d, CAT, picked.held, starterPos('decoupler'), SNAP, true)!;
    d = attachAssembly(d, CAT, picked.held, snap);
    expectEquivalent(toBlueprint(d)!, STARTER_ROCKET);
  });

  it('empties the design when the root is picked up', () => {
    const picked = pickUp(buildInternOne(), CAT, buildInternOne().rootId!, false)!;
    expect(picked.design.parts).toHaveLength(0);
    expect(picked.design.rootId).toBeNull();
    expect(picked.held.parts).toHaveLength(11);
    expect(toBlueprint(picked.design)).toBeNull();
    const back = placeRoot(picked.design, CAT, picked.held);
    expectEquivalent(toBlueprint({ ...back, name: 'Intern One' })!, STARTER_ROCKET);
  });

  it('lets radial parts hang past the end of their parent', () => {
    let d = drop(emptyDesign(), 'pod-s', { x: 0, y: 0 });
    d = drop(d, 'tank-s-2000', { x: 0, y: -1.55 });
    d = drop(d, 'engine-s-liquid', { x: 0, y: -3.3 });
    // Legs reach below the engine bell; at least 0.3 m of the leg stays beside the tank.
    d = drop(d, 'legs-s', { x: -0.8, y: -3.5 }, true);
    const legs = d.parts.filter((p) => p.defId === 'legs-s');
    expect(legs).toHaveLength(2);
    expect(legs[0].attach).toEqual({ kind: 'radial', side: 'left', offsetY: -1.9 });
    const legFoot = legs[0].pos.y - CAT['legs-s'].size.h / 2;
    const bell = -3.3 - CAT['engine-s-liquid'].size.h / 2;
    expect(legFoot).toBeLessThan(bell);
  });

  it('finds the part under the pointer', () => {
    const d = buildInternOne();
    const id = partAt(d, CAT, { x: -1.0, y: -9.85 });
    expect(d.parts.find((p) => p.id === id)!.defId).toBe('fin-s');
    expect(partAt(d, CAT, { x: 5, y: 5 })).toBeNull();
  });
});

describe('radial boosters', () => {
  /** A core stage with two radially decoupled boosters, built with symmetry. */
  function boosterRocket(): Design {
    let d = emptyDesign('Spin-off');
    d = drop(d, 'pod-s', { x: 0, y: 0 });
    d = drop(d, 'chute-s', { x: 0, y: 0.7 });
    d = drop(d, 'tank-s-2000', { x: 0, y: -1.55 });
    d = drop(d, 'engine-s-liquid', { x: 0, y: -3.3 });
    d = drop(d, 'decoupler-s', { x: 0, y: -4.25 });
    d = drop(d, 'tank-s-2000', { x: 0, y: -5.45 });
    d = drop(d, 'engine-s-liquid', { x: 0, y: -7.2 });
    d = drop(d, 'decoupler-radial', { x: -0.75, y: -5.45 }, true);
    const brackets = d.parts.filter((p) => p.defId === 'decoupler-radial');
    expect(brackets).toHaveLength(2);
    // Booster onto the left bracket's outer side; symmetry puts the copy on the right bracket.
    d = drop(d, 'booster-s-solid', { x: -1.4, y: -5.45 }, true);
    return d;
  }

  it('mirrors onto the partner bracket, outward only', () => {
    const d = boosterRocket();
    const boosters = d.parts.filter((p) => p.defId === 'booster-s-solid');
    expect(boosters).toHaveLength(2);
    expect(boosters.map((b) => b.pos.x)).toEqual([-1.4, 1.4]);
    expect(boosters.map((b) => b.attach)).toEqual([
      { kind: 'radial', side: 'left', offsetY: 0 },
      { kind: 'radial', side: 'right', offsetY: 0 },
    ]);
    const brackets = d.parts.filter((p) => p.defId === 'decoupler-radial');
    expect(boosters.map((b) => b.parentId)).toEqual(brackets.map((b) => b.id));
    // A nose cone on one booster gets a twin on the other.
    const nosed = drop(d, 'nose-s', { x: -1.4, y: -5.45 + 2.5 }, true);
    expect(nosed.parts.filter((p) => p.defId === 'nose-s').map((p) => p.pos.x)).toEqual([-1.4, 1.4]);
  });

  it('lights the core with the boosters, then drops them, then stages normally', () => {
    const d = boosterRocket();
    const stageOf = (defId: string) => [...new Set(d.parts.filter((p) => p.defId === defId).map((p) => p.stage))];
    const engines = d.parts.filter((p) => p.defId === 'engine-s-liquid');
    expect(stageOf('booster-s-solid')).toEqual([0]);
    expect(engines.map((e) => e.stage).sort()).toEqual([0, 2]); // core with boosters, upper later
    expect(stageOf('decoupler-radial')).toEqual([1]);
    expect(stageOf('decoupler-s')).toEqual([2]);
    expect(stageOf('chute-s')).toEqual([3]);
    const r = designReport(toBlueprint(d), CAT, HALDEN_SYSTEM);
    expect(r.rows).toHaveLength(4);
    expect(r.rows[0].sl.twr).toBeGreaterThan(1);
  });
});

describe('inserting into the middle of a stack', () => {
  const H = (defId: string) => CAT[defId].size.h;
  const at = (d: Design, id: string) => d.parts.find((p) => p.id === id)!;
  const ofDef = (d: Design, defId: string) => d.parts.filter((p) => p.defId === defId);

  it('a tank dropped on a joint in use slots in, and everything below moves down by its height', () => {
    const d = buildInternOne();
    const lowerTop = ofDef(d, 'tank-s-2000').sort((a, b) => b.pos.y - a.pos.y)[1]; // first tank under the decoupler
    const decoupler = ofDef(d, 'decoupler-s')[0];
    const engineL = ofDef(d, 'engine-s-liquid').sort((a, b) => a.pos.y - b.pos.y)[0];
    const fins = ofDef(d, 'fin-s');
    // Aimed where the lower stage's first tank sits now: between it and the decoupler.
    const asm = newAssembly('tank-s-2000', CAT);
    const snap = findSnap(d, CAT, asm, lowerTop.pos, SNAP, true)!;
    expect(snap.insert).toEqual({ childId: lowerTop.id, rootNode: expect.any(String) });
    expect(snap.parentId).toBe(decoupler.id);
    expect(snap.mirror).toBeNull(); // the centre stack has no partner
    const after = attachAssembly(d, CAT, asm, snap);

    // Nothing lost: every old part is still there, plus the new tank.
    expect(after.parts).toHaveLength(d.parts.length + 1);
    for (const p of d.parts) expect(at(after, p.id).defId).toBe(p.defId);
    const added = after.parts.find((p) => !d.parts.some((q) => q.id === p.id))!;
    expect(added).toMatchObject({ defId: 'tank-s-2000', parentId: decoupler.id });
    expect(added.pos.y).toBeCloseTo(lowerTop.pos.y, 9);
    expect(at(after, lowerTop.id).parentId).toBe(added.id);
    // Parts above stay put; the displaced part and everything under it (fins too) move down.
    expect(at(after, decoupler.id).pos).toEqual(decoupler.pos);
    for (const p of [lowerTop, engineL, ...fins]) {
      expect(at(after, p.id).pos.x).toBeCloseTo(p.pos.x, 9);
      expect(at(after, p.id).pos.y).toBeCloseTo(p.pos.y - H('tank-s-2000'), 9);
    }
    // Still a rocket that stages the same way, with one more tank of fuel in the lower stage.
    expect(toBlueprint(after)).not.toBeNull();
    const before = designReport(toBlueprint(d), CAT, HALDEN_SYSTEM);
    const report = designReport(toBlueprint(after), CAT, HALDEN_SYSTEM);
    expect(report.rows).toHaveLength(before.rows.length);
    expect(report.totalDeltaVVac).toBeGreaterThan(before.totalDeltaVVac);
    expect(report.errors).toEqual([]);
  });

  it('a decoupler can be slotted between a tank and its engine', () => {
    const d = buildInternOne();
    const tankU = ofDef(d, 'tank-s-2000').sort((a, b) => b.pos.y - a.pos.y)[0];
    const engineU = d.parts.find((p) => p.parentId === tankU.id && p.defId === 'engine-s-liquid')!;
    const asm = newAssembly('decoupler-s', CAT);
    const snap = findSnap(d, CAT, asm, { x: 0, y: tankU.pos.y - H('tank-s-2000') / 2 - H('decoupler-s') / 2 }, SNAP, false)!;
    expect(snap.insert?.childId).toBe(engineU.id);
    const after = attachAssembly(d, CAT, asm, snap);
    expect(after.parts).toHaveLength(d.parts.length + 1);
    expect(at(after, engineU.id).pos.y).toBeCloseTo(engineU.pos.y - H('decoupler-s'), 9);
  });

  it('a free node nearby still wins over an insertion farther away', () => {
    // Building by hand aims each part at the bottom node: unchanged by insertion targets.
    expectEquivalent(toBlueprint(buildInternOne())!, STARTER_ROCKET);
  });

  it('with symmetry, an insertion into one of a mirrored pair of stacks goes into both', () => {
    let d = emptyDesign('Spin-off');
    d = drop(d, 'pod-s', { x: 0, y: 0 });
    d = drop(d, 'tank-s-2000', { x: 0, y: -1.55 });
    d = drop(d, 'engine-s-liquid', { x: 0, y: -3.3 });
    d = drop(d, 'decoupler-radial', { x: -0.75, y: -1.55 }, true);
    d = drop(d, 'booster-s-solid', { x: -1.4, y: -1.55 }, true);
    const boosterTop = -1.55 + H('booster-s-solid') / 2;
    d = drop(d, 'nose-s', { x: -1.4, y: boosterTop + H('nose-s') / 2 }, true);
    const noses = ofDef(d, 'nose-s');
    expect(noses).toHaveLength(2);
    // A tank between the left booster and its nose cone: the right booster gets one too.
    const asm = newAssembly('tank-s-2000', CAT);
    const snap = findSnap(d, CAT, asm, noses[0].pos, SNAP, true);
    expect(snap?.insert).toBeDefined();
    expect(snap?.mirror?.insert).toBeDefined();
    const after = attachAssembly(d, CAT, asm, snap!);
    expect(ofDef(after, 'tank-s-2000')).toHaveLength(3);
    for (const n of noses) expect(at(after, n.id).pos.y).toBeCloseTo(n.pos.y + H('tank-s-2000'), 9);
    // Without symmetry it goes into one stack only.
    const one = findSnap(d, CAT, asm, noses[0].pos, SNAP, false)!;
    expect(ofDef(attachAssembly(d, CAT, asm, one), 'tank-s-2000')).toHaveLength(2);
  });
});

describe('liquid boosters', () => {
  const H = (defId: string) => CAT[defId].size.h;

  /** A core stage with two liquid boosters on brackets, built with symmetry the way a player would. */
  function liquidBoosterRocket(): Design {
    let d = emptyDesign('Matrix Management');
    d = drop(d, 'pod-s', { x: 0, y: 0 });
    d = drop(d, 'chute-s', { x: 0, y: 0.7 });
    d = drop(d, 'tank-s-2000', { x: 0, y: -1.55 });
    d = drop(d, 'engine-s-liquid', { x: 0, y: -3.3 });
    d = drop(d, 'decoupler-s', { x: 0, y: -4.25 });
    d = drop(d, 'tank-s-2000', { x: 0, y: -5.45 });
    d = drop(d, 'engine-s-liquid', { x: 0, y: -7.2 });
    d = drop(d, 'decoupler-radial', { x: -0.75, y: -5.45 }, true);
    const bracket = d.parts.find((p) => p.defId === 'decoupler-radial' && p.pos.x < 0)!;
    const sideX = bracket.pos.x - CAT['decoupler-radial'].size.w / 2 - CAT['tank-s-2000'].size.w / 2;
    d = drop(d, 'tank-s-2000', { x: sideX, y: bracket.pos.y }, true);
    const side = d.parts.find((p) => p.defId === 'tank-s-2000' && p.pos.x < -0.1)!;
    d = drop(d, 'engine-s-liquid', { x: side.pos.x, y: side.pos.y - H('tank-s-2000') / 2 - H('engine-s-liquid') / 2 }, true);
    return d;
  }

  it('a liquid tank goes on a bracket, mirrored, and takes an engine underneath', () => {
    const d = liquidBoosterRocket();
    const sideTanks = d.parts.filter((p) => p.defId === 'tank-s-2000' && Math.abs(p.pos.x) > 0.1);
    expect(sideTanks).toHaveLength(2);
    expect(sideTanks.map((t) => t.attach)).toEqual([
      { kind: 'radial', side: 'left', offsetY: 0 },
      { kind: 'radial', side: 'right', offsetY: 0 },
    ]);
    expect(sideTanks[0].pos.x).toBeCloseTo(-sideTanks[1].pos.x, 9);
    const sideEngines = d.parts.filter((p) => p.defId === 'engine-s-liquid' && Math.abs(p.pos.x) > 0.1);
    expect(sideEngines.map((e) => e.parentId).sort()).toEqual(sideTanks.map((t) => t.id).sort());
  });

  it('stages like solid boosters: lit with the core, dropped by the brackets, then the upper stage', () => {
    const d = liquidBoosterRocket();
    const stageOf = (pred: (p: BlueprintPart) => boolean) => [...new Set(d.parts.filter(pred).map((p) => p.stage))].sort();
    expect(stageOf((p) => p.defId === 'engine-s-liquid' && Math.abs(p.pos.x) > 0.1)).toEqual([0]); // boosters
    expect(stageOf((p) => p.defId === 'engine-s-liquid' && Math.abs(p.pos.x) < 0.1)).toEqual([0, 2]); // core, upper
    expect(stageOf((p) => p.defId === 'decoupler-radial')).toEqual([1]);
    expect(stageOf((p) => p.defId === 'decoupler-s')).toEqual([2]);
    const r = designReport(toBlueprint(d), CAT, HALDEN_SYSTEM);
    expect(r.errors).toEqual([]);
    expect(r.rows).toHaveLength(4);
    expect(r.rows[0].sl.twr).toBeGreaterThan(1);
  });

  it('flies: each booster burns only its own tank, and the brackets drop them', () => {
    const bp = toBlueprint(liquidBoosterRocket())!;
    const world = createWorld(HALDEN_SYSTEM, CAT);
    world.spawnOnPad(bp);
    const v = () => world.state.vessels.find((x) => x.id === world.state.activeVesselId)!;
    const fuel = (pred: (x: number) => boolean) =>
      v().parts.filter((q) => q.defId === 'tank-s-2000' && pred(q.pos.x)).map((q) => q.resources.liquid ?? 0);
    const side = (x: number) => Math.abs(x) > 0.1;
    world.step(PHYSICS_DT, { ...NEUTRAL_INPUT, stage: true, throttleSet: 1 });
    for (let i = 0; i < 20 * 60; i++) world.step(PHYSICS_DT, NEUTRAL_INPUT);
    const [l, r] = fuel(side);
    expect(l).toBeLessThan(2000);
    expect(l).toBeCloseTo(r, 6); // the two boosters drain together
    const core = fuel((x) => !side(x));
    expect(Math.min(...core)).toBeLessThan(2000); // the core engine is burning its own tank
    expect(Math.max(...core)).toBe(2000); // the upper stage's tank is untouched
    expect(v().pos.y).toBeGreaterThan(HALDEN_SYSTEM.bodies.brindle.radius + 100);
    // Fire the brackets: the boosters leave as their own vessels.
    const before = world.state.vessels.length;
    const events = world.step(PHYSICS_DT, { ...NEUTRAL_INPUT, stage: true });
    expect(events.filter((e) => e.type === 'vesselSplit')).toHaveLength(2);
    expect(world.state.vessels.length).toBe(before + 2);
    expect(v().parts.some((q) => q.defId === 'decoupler-radial' || (q.defId === 'tank-s-2000' && side(q.pos.x)))).toBe(false);
  });
});

describe('staging editor', () => {
  it('keeps manual changes when more parts are added', () => {
    let d = buildInternOne();
    const chute = d.parts.find((p) => p.defId === 'chute-s')!;
    const lower = d.parts.find((p) => p.defId === 'engine-s-liquid' && p.stage === 0)!;
    // Move the parachute down into stage 1 (with the decoupler): stage 2 disappears.
    d = moveToStage(d, [chute.id], 1);
    expect(d.autoStaging).toBe(false);
    expect(d.parts.find((p) => p.id === chute.id)!.stage).toBe(1);
    expect(d.stageCount).toBe(2);
    // Add fins to the upper tank.
    d = drop(d, 'fin-s', { x: -1.0, y: -1.95 }, true);
    expect(d.parts.find((p) => p.id === chute.id)!.stage).toBe(1);
    expect(d.parts.find((p) => p.id === lower.id)!.stage).toBe(0);
    // Reset restores the defaults.
    d = resetStaging(d, CAT);
    expect(d.autoStaging).toBe(true);
    expect(d.parts.find((p) => p.id === chute.id)!.stage).toBe(2);
  });

  it('keeps manual stages intact through a pick-up and put-back', () => {
    let d = buildInternOne();
    const chute = d.parts.find((p) => p.defId === 'chute-s')!;
    d = moveToStage(d, [chute.id], 1); // stages: 0 lower engine; 1 decoupler, upper engine, chute
    const decoupler = d.parts.find((p) => p.defId === 'decoupler-s')!;
    const picked = pickUp(d, CAT, decoupler.id, true)!;
    // While held, the remaining parts keep their numbers (stage 0 is temporarily empty).
    expect(picked.design.parts.find((p) => p.id === chute.id)!.stage).toBe(1);
    const snap = findSnap(picked.design, CAT, picked.held, starterPos('decoupler'), SNAP, true)!;
    const back = attachAssembly(picked.design, CAT, picked.held, snap);
    const stageOf = (pred: (p: BlueprintPart) => boolean) => back.parts.filter(pred).map((p) => p.stage);
    expect(stageOf((p) => p.defId === 'chute-s')).toEqual([1]);
    expect(stageOf((p) => p.defId === 'decoupler-s')).toEqual([1]);
    expect(stageOf((p) => p.defId === 'engine-s-liquid').sort()).toEqual([0, 1]);
    expect(back.stageCount).toBe(2);
  });

  it('adds, inserts and removes stages', () => {
    let d = buildInternOne();
    expect(stageEntries(d, CAT).map((row) => row.map((e) => e.defId))).toEqual([
      ['engine-s-liquid'],
      ['engine-s-liquid', 'decoupler-s'],
      ['chute-s'],
    ]);
    d = addStage(d);
    expect(d.stageCount).toBe(4);
    expect(stageEntries(d, CAT)[3]).toEqual([]);
    // Move the chute into the new empty last stage: the gap it leaves closes up.
    const chute = d.parts.find((p) => p.defId === 'chute-s')!;
    d = moveToStage(d, [chute.id], 3);
    expect(d.parts.find((p) => p.id === chute.id)!.stage).toBe(2);
    // Insert a new first stage holding the upper engine.
    const upper = d.parts.find((p) => p.defId === 'engine-s-liquid' && p.stage === 1)!;
    d = moveToStage(d, [upper.id], -1);
    expect(d.parts.find((p) => p.id === upper.id)!.stage).toBe(0);
    expect(d.parts.find((p) => p.id === chute.id)!.stage).toBe(3);
    // Remove stage 0: its parts join stage 0's neighbour.
    d = removeStage(d, 0);
    expect(d.parts.find((p) => p.id === upper.id)!.stage).toBe(0);
    expect(Math.max(...d.parts.map((p) => p.stage))).toBe(2);
  });

  it('assigns default stages to new parts after manual edits', () => {
    let d = drop(emptyDesign(), 'probe-s', { x: 0, y: 0 });
    d = addStage(d);
    expect(d.autoStaging).toBe(false);
    d = drop(d, 'tank-s-1000', { x: 0, y: -0.75 });
    d = drop(d, 'engine-s-vac', { x: 0, y: -1.9 });
    expect(d.parts.find((p) => p.defId === 'engine-s-vac')!.stage).toBe(0);
  });

  it('autoStages leaves passive parts unstaged', () => {
    const stages = autoStages(STARTER_ROCKET.parts, CAT);
    const byDef = (p: BlueprintPart) => stages.get(p.id);
    for (const p of STARTER_ROCKET.parts) expect(byDef(p)).toBe(p.stage);
  });
});

describe('reports', () => {
  it('flags missing parachute and weak first stage', () => {
    // (S9: an M pod needs the downsizing adapter before S parts.)
    let d = drop(emptyDesign(), 'pod-m', { x: 0, y: 0 });
    d = drop(d, 'adapter-ms', { x: 0, y: -1.2 });
    d = drop(d, 'tank-s-1000', { x: 0, y: -2.1 });
    d = drop(d, 'engine-s-vac', { x: 0, y: -3.25 });
    const r = designReport(toBlueprint(d), CAT, HALDEN_SYSTEM);
    expect(r.errors).toEqual([]);
    expect(r.warnings.some((w) => w.includes('thrust-to-weight'))).toBe(true);
    expect(r.warnings.some((w) => w.includes('parachute'))).toBe(true);
  });

  it('refuses an empty design', () => {
    const r = designReport(null, CAT, HALDEN_SYSTEM);
    expect(r.errors.length).toBe(1);
  });
});

describe('stack sizes (S9)', () => {
  it('only joins nodes of the same size, and says why when it refuses', () => {
    const d = drop(emptyDesign(), 'pod-s', { x: 0, y: 0 });
    const big = newAssembly('tank-m-6000', CAT);
    expect(stackTargets(d, CAT, big)).toEqual([]);
    const below = { x: 0, y: -0.55 - 1.1 };
    expect(findSnap(d, CAT, big, below, SNAP, false)).toBeNull();
    expect(sizeMismatchNear(d, CAT, big, below, SNAP)).toMatchObject({ nodeSize: 'S', partSize: 'M' });
    // A part that does fit gets no hint.
    expect(sizeMismatchNear(d, CAT, newAssembly('tank-s-2000', CAT), { x: 0, y: -1.55 }, SNAP)).toBeNull();
  });

  it('bridges sizes with adapters both ways', () => {
    let d = drop(emptyDesign(), 'pod-s', { x: 0, y: 0 });
    d = drop(d, 'adapter-sm', { x: 0, y: -0.95 });
    d = drop(d, 'tank-m-6000', { x: 0, y: -2.45 });
    d = drop(d, 'engine-m-liquid', { x: 0, y: -4.55 });
    expect(d.parts.map((p) => p.defId)).toEqual(['pod-s', 'adapter-sm', 'tank-m-6000', 'engine-m-liquid']);
    let m = drop(emptyDesign(), 'pod-m', { x: 0, y: 0 });
    m = drop(m, 'adapter-ms', { x: 0, y: -1.2 });
    m = drop(m, 'tank-s-2000', { x: 0, y: -2.6 });
    expect(m.parts).toHaveLength(3);
    expect(mismatchedJoins(toBlueprint(m)!.parts, CAT)).toEqual([]);
  });

  it('still loads an older design that joins different sizes, with a warning', () => {
    const bp = structuredClone(STARTER_ROCKET);
    bp.parts.find((p) => p.id === 'tank-l3')!.defId = 'tank-m-6000';
    const d = designFromBlueprint(bp, CAT);
    expect(d.parts).toHaveLength(bp.parts.length);
    expect(mismatchedJoins(d.parts, CAT).length).toBe(2); // above and below the big tank
    const r = designReport(toBlueprint(d), CAT, HALDEN_SYSTEM);
    expect(r.errors).toEqual([]);
    expect(r.warnings.some((w) => w.includes('different sizes'))).toBe(true);
  });
});

describe('landing gear and chutes in the staging (S9)', () => {
  function lander(withChutes: boolean): Design {
    let d = drop(emptyDesign(), 'probe-s', { x: 0, y: 0 });
    if (withChutes) {
      d = drop(d, 'chute-drogue', { x: 0, y: 0.4 });
      d = drop(d, 'chute-s', { x: 0, y: 0.7 });
    }
    d = drop(d, 'tank-s-400', { x: 0, y: -0.55 });
    d = drop(d, 'engine-s-lander', { x: 0, y: -1.2 });
    d = drop(d, 'legs-s', { x: -0.8, y: -0.55 }, true);
    return d;
  }
  const stageOf = (d: Design, defId: string) => [...new Set(d.parts.filter((p) => p.defId === defId).map((p) => p.stage))];

  it('deploys the legs after the last engine stage when there are no parachutes', () => {
    const d = lander(false);
    expect(stageOf(d, 'engine-s-lander')).toEqual([0]);
    expect(stageOf(d, 'legs-s')).toEqual([1]);
    expect(stageEntries(d, CAT)[1].map((e) => e.defId)).toEqual(['legs-s']);
  });

  it('gives legs saved unstaged by an older builder their default stage', () => {
    const bp = toBlueprint(lander(false))!;
    for (const p of bp.parts) if (p.defId === 'legs-s') p.stage = -1;
    const d = designFromBlueprint(bp, CAT);
    expect(stageOf(d, 'legs-s')).toEqual([1]);
    expect(d.autoStaging).toBe(true);
  });

  it('opens the drogue first, then the main chute with the legs', () => {
    const d = lander(true);
    expect(stageOf(d, 'chute-drogue')).toEqual([1]);
    expect(stageOf(d, 'chute-s')).toEqual([2]);
    expect(stageOf(d, 'legs-s')).toEqual([2]);
  });
});

describe('readouts (S9)', () => {
  it('offers the launch body, vacuum and every other solid surface', () => {
    const envs = readoutEnvironments(HALDEN_SYSTEM);
    expect(envs[0].id).toBe(HALDEN_SYSTEM.launchSite.bodyId);
    expect(envs[1].id).toBe('vacuum');
    expect(envs.some((e) => e.id === 'pip')).toBe(true);
    expect(envs.every((e) => HALDEN_SYSTEM.bodies[e.id]?.kind !== 'gas')).toBe(true);
  });

  it('works out per-stage figures at the chosen body', () => {
    const bp = toBlueprint(buildInternOne());
    const home = designReport(bp, CAT, HALDEN_SYSTEM);
    const pip = designReport(bp, CAT, HALDEN_SYSTEM, 'pip');
    const pipG = HALDEN_SYSTEM.bodies.pip.mu / HALDEN_SYSTEM.bodies.pip.radius ** 2;
    expect(pip.env.id).toBe('pip');
    // Airless: the full vacuum delta-v; thrust-to-weight against Pip's gravity.
    expect(pip.rows[1].at.deltaVAtPressure).toBeCloseTo(pip.rows[1].vac.deltaVVac, 6);
    expect(pip.rows[1].at.twr).toBeCloseTo(pip.rows[1].vac.thrustVac / (pip.rows[1].vac.startMass * pipG), 6);
    expect(home.rows[0].at.twr).toBeCloseTo(home.rows[0].sl.twr, 9);
    expect(pip.totalDeltaVAt).toBeCloseTo(pip.totalDeltaVVac, 6);
    expect(home.height).toBeCloseTo(1.1 + 0.3 + 2 + 1.5 + 0.4 + 3 * 2 + 1.5, 9);
    expect(home.partCount).toBe(11);
  });

  it('puts the centre of thrust on the axis for a symmetric rocket, and warns when it is not', () => {
    const bp = toBlueprint(buildInternOne())!;
    const balance = thrustBalance(bp, CAT);
    // The upper engine, lit at stage 1, is still the one burning in the parachute stage.
    expect(balance.map((b) => b.stage)).toEqual([0, 1, 2]);
    expect(balance.every((b) => Math.abs(b.offset) < 1e-9)).toBe(true);
    const lower = bp.parts.find((p) => p.defId === 'engine-s-liquid' && p.stage === 0)!;
    expect(balance[0].cot).toEqual(lower.pos);
    expect(balance[0].com.y).toBeGreaterThan(lower.pos.y);

    // One booster on one side only.
    let d = buildInternOne();
    d = drop(d, 'booster-s-solid', { x: -1.1, y: -5.45 }, false);
    const r = designReport(toBlueprint(d), CAT, HALDEN_SYSTEM);
    expect(r.balance[0].offset).toBeLessThan(-0.05);
    expect(r.warnings.some((w) => w.includes('Stage 0 thrust runs'))).toBe(true);
  });
});
