import { describe, expect, it } from 'vitest';
import { loadFixture } from '../app/fixtures';
import { PART_CATALOGUE } from '../data/parts';
import { STARTER_ROCKET } from '../data/starterRocket';
import { HALDEN_SYSTEM } from '../data/system';
import type { Blueprint, ControlInput, SimEvent, VesselState, World } from './types';
import { MAX_PHYSICS_WARP_INDEX, NEUTRAL_INPUT, PHYSICS_DT, WARP_RATES } from './types';
import { createWorld, hasCommandPart } from './world';
import { DEBRIS_RANGE } from './flight/constants';
import { landerBlueprint } from './flight/testHelpers';
import { nodeAttitude } from './flight/control';
import { predictPatches } from './orbit';
import { defaultLegStage, vesselFromBlueprint } from './vessel/fromBlueprint';

/** Wave 4 (S13): backlog items in the world. */

const input = (over: Partial<ControlInput> = {}): ControlInput => ({ ...NEUTRAL_INPUT, ...over });
const orbitWorld = (): World => createWorld(HALDEN_SYSTEM, PART_CATALOGUE, loadFixture('orbit', HALDEN_SYSTEM, PART_CATALOGUE));
const activeOf = (w: World): VesselState => w.state.vessels.find((v) => v.id === w.state.activeVesselId)!;
const dist = (a: VesselState, b: VesselState) => Math.hypot(a.pos.x - b.pos.x, a.pos.y - b.pos.y);

describe('deployment on rails (item 1)', () => {
  it('a parachute staged just before going on rails finishes deploying while coasting at warp', () => {
    const w = orbitWorld();
    const v = activeOf(w);
    const chute = v.parts.find((p) => PART_CATALOGUE[p.defId].parachute)!;
    w.step(PHYSICS_DT, input({ stage: true }));
    expect(chute.active).toBe(true);
    expect(chute.deploy).toBeLessThan(0.1);
    // Up to rails warp: the vessel goes on rails at once with the chute still folded.
    w.step(PHYSICS_DT, input({ warpStep: 1 }));
    for (let i = 0; i < MAX_PHYSICS_WARP_INDEX + 2; i++) w.step(PHYSICS_DT, input({ warpStep: 1 }));
    expect(activeOf(w).situation).toBe('rails');
    const before = activeOf(w).parts.find((p) => p.id === chute.id)!.deploy!;
    expect(before).toBeLessThan(1);
    w.step(PHYSICS_DT * WARP_RATES[w.state.warpIndex], NEUTRAL_INPUT);
    expect(activeOf(w).situation).toBe('rails');
    expect(activeOf(w).parts.find((p) => p.id === chute.id)!.deploy).toBe(1);
  });

  it('landing legs on a rails vessel unfold at their own rate', () => {
    const w = orbitWorld();
    const v = activeOf(w);
    const lander = vesselFromBlueprint(landerBlueprint(), PART_CATALOGUE, 'v9');
    Object.assign(lander, { parentBodyId: v.parentBodyId, situation: 'rails', pos: v.pos, vel: v.vel, orbit: v.orbit });
    for (const p of lander.parts) if (PART_CATALOGUE[p.defId].landingLeg) Object.assign(p, { active: true, deploy: 0 });
    w.state.vessels.push(lander);
    const legTime = PART_CATALOGUE['legs-s'].landingLeg!.deployTime;
    w.step(legTime / 2, NEUTRAL_INPUT);
    const legs = () => w.state.vessels.find((x) => x.id === 'v9')!.parts.filter((p) => PART_CATALOGUE[p.defId].landingLeg);
    for (const p of legs()) expect(p.deploy).toBeCloseTo(0.5, 6);
    w.step(legTime, NEUTRAL_INPUT);
    for (const p of legs()) expect(p.deploy).toBe(1);
  });
});

describe('vessels with a command part are never debris (item 2)', () => {
  it('flying a dropped stage away from the main vessel keeps the main vessel', () => {
    const w = createWorld(HALDEN_SYSTEM, PART_CATALOGUE);
    w.spawnOnPad(STARTER_ROCKET);
    w.step(PHYSICS_DT, input({ stage: true, throttleSet: 1 }));
    for (let i = 0; i < 60 * 20; i++) w.step(PHYSICS_DT, NEUTRAL_INPUT);
    const events = w.step(PHYSICS_DT, input({ stage: true }));
    const split = events.find((e) => e.type === 'vesselSplit') as Extract<SimEvent, { type: 'vesselSplit' }>;
    const mainId = w.state.activeVesselId!;
    expect(w.switchVessel(split.newVesselId)).toBe(true);
    const main = () => w.state.vessels.find((v) => v.id === mainId);
    expect(hasCommandPart(main()!, PART_CATALOGUE)).toBe(true);
    expect(hasCommandPart(activeOf(w), PART_CATALOGUE)).toBe(false);

    // With the engines cut both coast alike, so carry the main vessel 5 km off to one side.
    const m = main()!;
    const r = Math.hypot(m.pos.x, m.pos.y);
    m.pos = { x: m.pos.x + (-m.pos.y / r) * 5000, y: m.pos.y + (m.pos.x / r) * 5000 };
    expect(dist(m, activeOf(w))).toBeGreaterThan(DEBRIS_RANGE);
    const all: SimEvent[] = [];
    for (let i = 0; i < 60 * 10; i++) all.push(...w.step(PHYSICS_DT, NEUTRAL_INPUT));
    expect(all.some((e) => e.type === 'vesselRemoved' && e.vesselId === mainId)).toBe(false);
    expect(main()).toBeDefined();
    expect(main()!.situation).toBe('flight');
  });

  it('the main vessel survives the dropped stage the player switched to crashing far away', () => {
    const w = createWorld(HALDEN_SYSTEM, PART_CATALOGUE);
    w.spawnOnPad(STARTER_ROCKET);
    w.step(PHYSICS_DT, input({ stage: true, throttleSet: 1 }));
    for (let i = 0; i < 60 * 20; i++) w.step(PHYSICS_DT, NEUTRAL_INPUT);
    const events = w.step(PHYSICS_DT, input({ stage: true }));
    const split = events.find((e) => e.type === 'vesselSplit') as Extract<SimEvent, { type: 'vesselSplit' }>;
    const mainId = w.state.activeVesselId!;
    for (let i = 0; i < 60; i++) w.step(PHYSICS_DT, NEUTRAL_INPUT); // the upper stage burns a second
    expect(w.switchVessel(split.newVesselId)).toBe(true);
    expect(w.state.vessels.find((v) => v.id === mainId)!.leftInFlight).toBe(true);
    const all: SimEvent[] = [];
    for (let i = 0; i < 60 * 120 && w.state.activeVesselId !== null; i++) all.push(...w.step(PHYSICS_DT, NEUTRAL_INPUT));
    expect(all).toContainEqual(expect.objectContaining({ type: 'crashed', vesselId: split.newVesselId }));
    for (let i = 0; i < 60; i++) all.push(...w.step(PHYSICS_DT, NEUTRAL_INPUT));
    expect(all.some((e) => e.type === 'vesselRemoved' && e.vesselId === mainId)).toBe(false);
    expect(w.state.vessels.map((v) => v.id)).toEqual([mainId]);
    // Switching back clears the mark.
    expect(w.switchVessel(mainId)).toBe(true);
    expect(w.state.vessels[0].leftInFlight).toBeUndefined();
  });

  it('the mark is dropped once the vessel left behind is no longer in flight', () => {
    const w = orbitWorld();
    const v = activeOf(w);
    expect(v.situation).toBe('rails');
    v.leftInFlight = true;
    w.step(PHYSICS_DT, NEUTRAL_INPUT);
    expect(activeOf(w).leftInFlight).toBeUndefined();
  });

  it('released in the air with nobody flying, it is lost as before (the hub warns about this)', () => {
    const w = createWorld(HALDEN_SYSTEM, PART_CATALOGUE);
    w.spawnOnPad(STARTER_ROCKET);
    w.step(PHYSICS_DT, input({ stage: true, throttleSet: 1 }));
    for (let i = 0; i < 60 * 3; i++) w.step(PHYSICS_DT, NEUTRAL_INPUT);
    const id = w.state.activeVesselId!;
    w.releaseActiveVessel();
    const events = w.step(PHYSICS_DT, NEUTRAL_INPUT);
    expect(events).toContainEqual(expect.objectContaining({ type: 'vesselRemoved', vesselId: id, reason: 'debris out of range' }));
    expect(w.state.vessels).toEqual([]);
  });

  it('a vessel without a command part out of range is still removed as debris', () => {
    const w = createWorld(HALDEN_SYSTEM, PART_CATALOGUE);
    w.spawnOnPad(STARTER_ROCKET);
    w.step(PHYSICS_DT, input({ stage: true, throttleSet: 1 }));
    for (let i = 0; i < 60 * 20; i++) w.step(PHYSICS_DT, NEUTRAL_INPUT);
    const events = w.step(PHYSICS_DT, input({ stage: true }));
    const split = events.find((e) => e.type === 'vesselSplit') as Extract<SimEvent, { type: 'vesselSplit' }>;
    const all: SimEvent[] = [];
    for (let i = 0; i < 60 * 60 && w.state.vessels.length > 1; i++) all.push(...w.step(PHYSICS_DT, NEUTRAL_INPUT));
    expect(all).toContainEqual(expect.objectContaining({ type: 'vesselRemoved', vesselId: split.newVesselId, reason: 'debris out of range' }));
  });
});

describe('unstaged legs from old blueprints (item 3)', () => {
  const unstaged = (bp: Blueprint): Blueprint => ({
    ...bp,
    parts: bp.parts.map((p) => (PART_CATALOGUE[p.defId].landingLeg ? { ...p, stage: -1 } : p)),
  });

  it('legs at -1 deploy with the last parachutes', () => {
    // The reference rocket with a pair of legs on its upper tank, saved before legs were staged.
    const legL = { id: 'leg-l', defId: 'legs-s', parentId: 'tank-u', attach: { kind: 'radial', side: 'left', offsetY: 0 } as const, pos: { x: -0.8, y: 0 }, flip: false, stage: -1 };
    const bp: Blueprint = { ...STARTER_ROCKET, parts: [...STARTER_ROCKET.parts, legL, { ...legL, id: 'leg-r', attach: { ...legL.attach, side: 'right' }, flip: true }] };
    const chuteStage = STARTER_ROCKET.parts.find((p) => PART_CATALOGUE[p.defId].parachute)!.stage;
    expect(defaultLegStage(bp.parts, PART_CATALOGUE)).toBe(chuteStage);
    const v = vesselFromBlueprint(bp, PART_CATALOGUE, 'v1');
    for (const id of ['leg-l', 'leg-r']) expect(v.parts.find((p) => p.id === id)!.stage).toBe(chuteStage);
    // Parts that are not legs keep -1.
    for (const p of v.parts) {
      if (!PART_CATALOGUE[p.defId].landingLeg) expect(p.stage).toBe(STARTER_ROCKET.parts.find((q) => q.id === p.id)!.stage);
    }
  });

  it('without a parachute they get a stage of their own after everything else, and deploy when it fires', () => {
    const bp = unstaged(landerBlueprint());
    const v = vesselFromBlueprint(bp, PART_CATALOGUE, 'v1');
    const legs = v.parts.filter((p) => PART_CATALOGUE[p.defId].landingLeg);
    expect(legs.map((p) => p.stage)).toEqual([1, 1]);

    const w = createWorld(HALDEN_SYSTEM, PART_CATALOGUE);
    w.spawnOnPad(bp);
    w.step(PHYSICS_DT, input({ stage: true })); // engine
    w.step(PHYSICS_DT, input({ stage: true })); // legs
    for (const p of activeOf(w).parts.filter((q) => PART_CATALOGUE[q.defId].landingLeg)) expect(p.active).toBe(true);
  });

  it('staged legs are left alone', () => {
    const v = vesselFromBlueprint(landerBlueprint(), PART_CATALOGUE, 'v1');
    expect(v.parts.filter((p) => PART_CATALOGUE[p.defId].landingLeg).map((p) => p.stage)).toEqual([1, 1]);
  });
});

describe('World vessel methods (item 5)', () => {
  it('renameVessel trims, caps at 40 characters and refuses empty names or unknown vessels', () => {
    const w = orbitWorld();
    const id = w.state.activeVesselId!;
    expect(w.renameVessel(id, '  Synergy Seeker  ')).toBe(true);
    expect(activeOf(w).name).toBe('Synergy Seeker');
    expect(w.renameVessel(id, '   ')).toBe(false);
    expect(activeOf(w).name).toBe('Synergy Seeker');
    expect(w.renameVessel('nope', 'x')).toBe(false);
    w.renameVessel(id, 'x'.repeat(60));
    expect(activeOf(w).name).toHaveLength(40);
  });

  it('removeVessel removes it, returns a vesselRemoved event and releases control if it was active', () => {
    const w = orbitWorld();
    const id = w.state.activeVesselId!;
    const other = w.spawnOnPad(STARTER_ROCKET);
    w.switchVessel(id);
    w.state.warpIndex = 2;
    expect(w.removeVessel('nope', 'terminated')).toBeNull();
    const ev = w.removeVessel(id, 'terminated');
    expect(ev).toEqual({ type: 'vesselRemoved', ut: w.state.ut, vesselId: id, reason: 'terminated' });
    expect(w.state.vessels.map((v) => v.id)).toEqual([other]);
    expect(w.state.activeVesselId).toBeNull();
    expect(w.state.warpIndex).toBe(0);
    // Removing a vessel that is not active leaves the active one alone.
    w.switchVessel(other);
    const third = w.spawnOnPad(STARTER_ROCKET);
    w.switchVessel(other);
    expect(w.removeVessel(third, 'terminated')).not.toBeNull();
    expect(w.state.activeVesselId).toBe(other);
  });

  it('releaseActiveVessel cuts the throttle, keeps the vessel and leaves no active vessel at 1x', () => {
    const w = orbitWorld();
    const v = activeOf(w);
    v.throttle = 0.7;
    w.state.warpIndex = 5;
    w.releaseActiveVessel();
    expect(w.state.activeVesselId).toBeNull();
    expect(w.state.warpIndex).toBe(0);
    expect(w.state.vessels).toHaveLength(1);
    expect(w.state.vessels[0].throttle).toBe(0);
    // The world keeps running with nobody at the controls.
    const events = w.step(PHYSICS_DT * WARP_RATES[MAX_PHYSICS_WARP_INDEX], NEUTRAL_INPUT);
    expect(events.filter((e) => e.type === 'vesselRemoved')).toEqual([]);
    w.releaseActiveVessel(); // nothing to release: harmless
    expect(w.state.vessels).toHaveLength(1);
  });
});

describe('SAS node direction beyond a sphere-of-influence change (item 17)', () => {
  const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

  it('aims at the burn as it will be once in the new SOI, not along the current conic', () => {
    const w = createWorld(HALDEN_SYSTEM, PART_CATALOGUE, loadFixture('transfer', HALDEN_SYSTEM, PART_CATALOGUE));
    const v = activeOf(w);
    const patches = predictPatches(HALDEN_SYSTEM, v.parentBodyId, { pos: v.pos, vel: v.vel }, w.state.ut, 4);
    const inPip = patches.find((p) => p.bodyId === 'pip')!;
    expect(inPip).toBeDefined();
    // A capture burn some way into Pip's SOI: retrograde with a little radial.
    const nodeUt = inPip.startUt + 0.6 * (Math.min(inPip.endUt, inPip.startUt + 20_000) - inPip.startUt);
    w.setManeuverNodes(v.id, [{ id: 'n1', ut: nodeUt, prograde: -150, radial: 20 }]);
    const brindle = HALDEN_SYSTEM.bodies.brindle;
    const ahead = nodeAttitude(activeOf(w), brindle, w.state.ut, HALDEN_SYSTEM)!;
    const conicOnly = nodeAttitude(activeOf(w), brindle, w.state.ut)!;

    // Coast into Pip's SOI the way the world does it.
    let ticks = 0;
    while (activeOf(w).parentBodyId === 'brindle' && ticks++ < 100_000) {
      const idx = w.state.warpIndex;
      w.step(idx <= MAX_PHYSICS_WARP_INDEX ? PHYSICS_DT : PHYSICS_DT * WARP_RATES[idx], input({ warpStep: idx < WARP_RATES.length - 1 ? 1 : 0 }));
    }
    const there = activeOf(w);
    expect(there.parentBodyId).toBe('pip');
    expect(w.state.ut).toBeLessThan(nodeUt);
    const truth = nodeAttitude(there, HALDEN_SYSTEM.bodies.pip, w.state.ut, HALDEN_SYSTEM)!;
    expect(Math.abs(wrap(ahead - truth))).toBeLessThan(0.01);
    // The old aim (Brindle's conic carried on to the node time) is well off.
    expect(Math.abs(wrap(conicOnly - truth))).toBeGreaterThan(0.1);
  });

  it('with no SOI change before the node it is the same as before', () => {
    const w = orbitWorld();
    const v = activeOf(w);
    w.setManeuverNodes(v.id, [{ id: 'n1', ut: w.state.ut + 900, prograde: 100, radial: -10 }]);
    const body = HALDEN_SYSTEM.bodies.brindle;
    expect(nodeAttitude(activeOf(w), body, w.state.ut, HALDEN_SYSTEM)).toBe(nodeAttitude(activeOf(w), body, w.state.ut));
  });
});
