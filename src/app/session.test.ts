import { describe, expect, it } from 'vitest';
import { serialize } from '../core/save';
import type { World } from '../core/types';
import { NEUTRAL_INPUT, PHYSICS_DT } from '../core/types';
import { createWorld } from '../core/world';
import { PART_CATALOGUE } from '../data/parts';
import { buildBlueprint, STARTER_ROCKET } from '../data/starterRocket';
import { HALDEN_SYSTEM } from '../data/system';
import { loadFixture } from './fixtures';
import { GameSession, memoryStore, STORAGE_KEYS } from './session';

function setup(store = memoryStore()) {
  const world = createWorld(HALDEN_SYSTEM, PART_CATALOGUE);
  const session = new GameSession(world, store, () => 0);
  return { world, store, session };
}

const fly = (world: World, seconds: number) => {
  world.step(PHYSICS_DT, { ...NEUTRAL_INPUT, stage: true, throttleSet: 1 });
  for (let i = 0; i < seconds * 60; i++) world.step(PHYSICS_DT, NEUTRAL_INPUT);
};

const json = (x: unknown) => JSON.parse(JSON.stringify(x));

describe('game session: the programme', () => {
  it('a new programme autosaves, and Continue in a fresh session resumes it', () => {
    const { session, store } = setup();
    session.newProgramme('Project Upward');
    expect(store.data.has(STORAGE_KEYS.auto)).toBe(true);
    session.launchRocket(STARTER_ROCKET);
    const onPad = json(session['world'].state);

    const again = setup(store);
    expect(again.session.continueInfo()).toMatchObject({ programmeName: 'Project Upward' });
    expect(again.session.continueProgramme().ok).toBe(true);
    expect(again.world.state).toEqual(onPad);
    expect(again.session.programme?.stats.flightsLaunched).toBe(1);
    expect(again.session.canRevertToLaunch).toBe(true);
    expect(again.session.record?.flightNumber).toBe(1);
  });

  it('a debug world (fixture) is never written to storage', () => {
    const { world, session, store } = setup();
    world.state = loadFixture('orbit', HALDEN_SYSTEM, PART_CATALOGUE);
    session.adoptCurrentState();
    expect(session.active).toBe(false);
    session.autosave('page hidden');
    session.launchRocket(STARTER_ROCKET);
    expect(session.saveToSlot(1).ok).toBe(false);
    expect(store.data.size).toBe(0);
  });

  it('Continue with nothing on file, or a corrupt autosave, is reported and changes nothing', () => {
    const { world, session, store } = setup();
    expect(session.continueInfo()).toBeNull();
    expect(session.continueProgramme()).toEqual({ ok: false, message: 'No programme on file.' });
    store.data.set(STORAGE_KEYS.auto, '{"version":2,"format":"wexley-programme","world":{}}');
    expect(session.continueInfo()).toMatchObject({ error: expect.stringMatching(/malformed/) });
    const r = session.continueProgramme();
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/could not be read/);
    expect(world.state.vessels).toEqual([]);
  });

  it('migrates a Wave 2 (version 1) save and its revert data on Continue', () => {
    const { session: old, world: oldWorld, store } = setup();
    oldWorld.spawnOnPad(STARTER_ROCKET);
    const launch = serialize(oldWorld, 'On the pad: Intern One');
    fly(oldWorld, 2);
    store.data.set(STORAGE_KEYS.legacyQuick, JSON.stringify(serialize(oldWorld, 'Quicksave · old')));
    store.data.set(STORAGE_KEYS.legacyLatest, 'quick');
    store.data.set(STORAGE_KEYS.legacySession, JSON.stringify({ launch, preLaunch: null, record: null }));
    void old;

    const { session, world } = setup(store);
    expect(session.continueInfo()).toMatchObject({ label: 'Quicksave · old (migrated)' });
    expect(session.continueProgramme().ok).toBe(true);
    expect(world.state).toEqual(json(oldWorld.state));
    expect(session.programme?.stats.flightsLaunched).toBe(1);
    expect(session.canRevertToLaunch).toBe(true);
    expect(store.data.has(STORAGE_KEYS.auto)).toBe(true); // migrated into the new format
    expect(session.revertToLaunch()).toBe(true);
    expect(world.state.vessels[0].situation).toBe('landed');
  });
});

describe('game session: saves', () => {
  it('three manual slots save and load, and list their labels', () => {
    const { world, session } = setup();
    session.newProgramme('Slots');
    session.launchRocket(STARTER_ROCKET);
    fly(world, 2);
    expect(session.saveToSlot(2, 'Before the big burn').ok).toBe(true);
    const saved = json(world.state);
    fly(world, 2);
    const list = session.slotList();
    expect(list.map((s) => s.id)).toEqual(['auto', 'quick', 1, 2, 3]);
    expect(list[3]).toMatchObject({ status: 'ok', programmeName: 'Slots', vessels: 1 });
    expect(list[3].label).toMatch(/^Before the big burn/);
    expect(list[2].status).toBe('empty');
    expect(session.loadSlot(2).ok).toBe(true);
    expect(world.state).toEqual(saved);
    expect(session.loadSlot(3)).toEqual({ ok: false, message: 'Slot 3 is empty.' });
  });

  it('reports a corrupt slot and a storage failure instead of failing', () => {
    const store = memoryStore();
    const { session } = setup(store);
    session.newProgramme('P');
    store.data.set('wexley.programme.slot.1', 'garbage');
    expect(session.slotList([1])[0]).toMatchObject({ status: 'error', error: expect.stringMatching(/not valid JSON/) });
    expect(session.loadSlot(1).ok).toBe(false);
    store.setItem = () => {
      throw new Error('QuotaExceededError');
    };
    const r = session.saveToSlot(3);
    expect(r).toEqual({ ok: false, message: 'QuotaExceededError' });
    expect(session.saveError.value).toBe('QuotaExceededError');
  });

  it('quicksave / quickload round-trip the world', () => {
    const { world, session } = setup();
    session.newProgramme('Q');
    session.launchRocket(STARTER_ROCKET);
    fly(world, 2);
    expect(session.quicksave()).toMatch(/Quicksaved/);
    const saved = json(world.state);
    fly(world, 2);
    expect(session.quickload()).toMatch(/complete/);
    expect(world.state).toEqual(saved);
    expect(session.canRevertToLaunch).toBe(true);
  });

  it('export, start a new programme, import it back', () => {
    const { world, session } = setup();
    session.newProgramme('Exported');
    session.launchRocket(STARTER_ROCKET);
    fly(world, 1);
    const text = session.exportText()!;
    const before = json(world.state);
    session.newProgramme('Blank');
    expect(world.state.vessels).toEqual([]);
    expect(session.importText('not a save').ok).toBe(false);
    expect(session.programme?.name).toBe('Blank');
    const r = session.importText(text);
    expect(r.ok).toBe(true);
    expect(session.programme?.name).toBe('Exported');
    expect(world.state).toEqual(before);
  });
});

describe('game session: flights and the fleet', () => {
  it('revert to launch restores every vessel and the statistics as they were at launch', () => {
    const { world, session } = setup();
    session.newProgramme('R');
    world.state = loadFixture('orbit', HALDEN_SYSTEM, PART_CATALOGUE);
    session.launchRocket(STARTER_ROCKET);
    const atLaunch = json(world.state);
    expect(world.state.vessels).toHaveLength(2);
    fly(world, 5);
    session.terminate('v1');
    expect(session.programme?.stats.vesselsTerminated).toBe(1);
    expect(session.revertToLaunch()).toBe(true);
    expect(world.state).toEqual(atLaunch);
    expect(session.programme?.stats.vesselsTerminated).toBe(0);
    expect(session.programme?.stats.flightsLaunched).toBe(1);
  });

  it('revert to builder removes the rocket, and recovery needs a landed vessel', () => {
    const { world, session } = setup();
    session.newProgramme('B');
    session.launchRocket(STARTER_ROCKET);
    expect(session.canRecover).toBe(true);
    fly(world, 3);
    expect(session.canRecover).toBe(false);
    expect(session.recover()).toBe(false);
    expect(session.revertToBuilder()).toBe(true);
    expect(world.state.vessels).toEqual([]);
    expect(session.programme?.stats.flightsLaunched).toBe(0);
  });

  it('launching onto an occupied pad: recover or scrap what is there', () => {
    const { world, session } = setup();
    session.newProgramme('Pad');
    session.launchRocket(STARTER_ROCKET);
    session.leaveFlight();
    expect(world.state.activeVesselId).toBeNull();
    expect(session.padOccupants().map((v) => v.id)).toEqual(['v1']);
    expect(session.clearPad('recover')).toBe(1);
    expect(session.programme?.stats.vesselsRecovered).toBe(1);
    session.launchRocket(STARTER_ROCKET);
    session.leaveFlight();
    expect(session.clearPad('scrap')).toBe(1);
    expect(session.programme?.stats.vesselsTerminated).toBe(1);
    session.launchRocket(STARTER_ROCKET);
    expect(world.state.vessels.map((v) => v.id)).toEqual(['v3']);
  });

  it('recovering a landed rocket posts a memo and removes it', () => {
    const { world, session } = setup();
    session.newProgramme('M');
    session.launchRocket(STARTER_ROCKET);
    session.observe();
    expect(session.recover()).toBe(true);
    expect(world.state.vessels).toEqual([]);
    expect(session.memo.value?.subject).toMatch(/Intern One/);
    expect(session.memo.value?.lines[0]).toBe('Programme flight no. 1.');
    expect(session.memo.value?.lines.at(-1)).toBe('Programme to date: 1 flight, 0 in orbit now, furthest body reached Brindle.');
  });

  it('a new programme drops the old quicksave, and leaving a vessel cuts its throttle', () => {
    const { world, session, store } = setup();
    session.newProgramme('Old');
    session.launchRocket(STARTER_ROCKET);
    session.quicksave();
    expect(store.data.has(STORAGE_KEYS.quick)).toBe(true);
    world.step(PHYSICS_DT, { ...NEUTRAL_INPUT, throttleSet: 1 });
    session.leaveFlight();
    expect(world.state.vessels[0].throttle).toBe(0);
    session.newProgramme('New');
    expect(store.data.has(STORAGE_KEYS.quick)).toBe(false);
    expect(session.quickload()).toBe('No quicksave on file.');
  });

  it('leaving a stable vessel keeps it; leaving one in the air warns, and the world loses it', () => {
    const { world, session, store } = setup();
    session.newProgramme('L');
    session.launchRocket(STARTER_ROCKET);
    expect(session.departure()).toMatchObject({ kind: 'safe', how: 'landed' });
    fly(world, 3);
    const d = session.departure();
    expect(d.kind).toBe('doomed');
    session.observe();
    session.leaveFlight();
    expect(session.canRevertToLaunch).toBe(false);
    for (let i = 0; i < 3; i++) {
      session.onEvents(world.step(PHYSICS_DT, NEUTRAL_INPUT));
      session.observe();
    }
    expect(world.state.vessels).toEqual([]);
    expect(session.programme?.stats.vesselsLost).toBe(1);
    // The autosave is written after the world has removed it, so the loss is on file.
    const auto = JSON.parse(store.data.get(STORAGE_KEYS.auto)!);
    expect(auto.world.vessels).toEqual([]);
    expect(auto.programme.stats.vesselsLost).toBe(1);
    expect(auto.label).toMatch(/abandoned/);
  });

  it('fly, rename and terminate vessels from the tracking station', () => {
    const { world, session } = setup();
    session.newProgramme('T');
    world.state = loadFixture('orbit', HALDEN_SYSTEM, PART_CATALOGUE);
    session.launchRocket(STARTER_ROCKET);
    session.leaveFlight();
    expect(session.rename('v1', '  Orbital Asset 1  ')).toBe(true);
    expect(world.state.vessels[0].name).toBe('Orbital Asset 1');
    expect(session.rename('v1', '   ')).toBe(false);
    expect(session.fly('v1')).toMatchObject({ ok: true });
    expect(world.state.activeVesselId).toBe('v1');
    expect(session.record?.vesselId).toBe('v1');
    expect(session.canRevertToLaunch).toBe(false);
    expect(session.canRecoverVessel('v1')).toBe(false);
    expect(session.canRecoverVessel('v2')).toBe(true);
    expect(session.terminate('v1')).toBe(true);
    expect(world.state.activeVesselId).toBeNull();
    expect(session.fly('v1').ok).toBe(false);
    expect(session.recoverById('v2')).toBe(true);
    expect(world.state.vessels).toEqual([]);
    expect(session.programme?.stats).toMatchObject({ vesselsTerminated: 1, vesselsRecovered: 1 });
  });
});

describe('game session: career mode (S12)', () => {
  it('a career programme starts with funds; sandbox has no career and launches for free', () => {
    const { session } = setup();
    session.newProgramme('Sandbox');
    expect(session.mode).toBe('sandbox');
    expect(session.career).toBeNull();
    expect(session.careerPort).toBeNull();
    expect(session.launchRocket(STARTER_ROCKET).ok).toBe(true);
    session.newProgramme('Career', 'career');
    expect(session.mode).toBe('career');
    expect(session.career?.funds).toBe(40_000);
    expect(session.programme?.mode).toBe('career');
  });

  it('refuses a launch the programme cannot afford, changing nothing', () => {
    const { session, world } = setup();
    session.newProgramme('Career', 'career');
    session.career!.funds = 5_000;
    const r = session.launchRocket(STARTER_ROCKET);
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/Over budget/);
    expect(world.state.vessels).toEqual([]);
    expect(session.career!.funds).toBe(5_000);
    expect(session.programme!.stats.flightsLaunched).toBe(0);
  });

  it('revert to launch keeps the launch charge; revert to builder undoes it; neither keeps money earned in flight', () => {
    const { session } = setup();
    session.newProgramme('Career', 'career');
    session.launchRocket(STARTER_ROCKET);
    expect(session.career!.funds).toBe(40_000 - 19_900);
    session.career!.funds += 99_999; // as if a contract paid out during the flight
    expect(session.revertToLaunch()).toBe(true);
    expect(session.career!.funds).toBe(40_000 - 19_900);
    session.career!.funds += 99_999;
    expect(session.revertToBuilder()).toBe(true);
    expect(session.career!.funds).toBe(40_000);
    expect(session.career!.ledger.map((e) => e.kind)).toEqual(['allocation']);
  });

  it('the career rides in every save: autosave, slots, export; revert snapshots too', () => {
    const { session, store } = setup();
    session.newProgramme('Career', 'career');
    session.launchRocket(STARTER_ROCKET);
    expect(session.saveToSlot(2).ok).toBe(true);
    const text = session.exportText()!;
    const again = setup(store);
    expect(again.session.continueProgramme().ok).toBe(true);
    expect(again.session.career).toEqual(session.career);
    expect(again.session.canRevertToLaunch).toBe(true);
    again.session.career!.funds = 1;
    expect(again.session.revertToBuilder()).toBe(true);
    expect(again.session.career!.funds).toBe(40_000);
    const third = setup();
    expect(third.session.importText(text).ok).toBe(true);
    expect(third.session.career?.funds).toBe(40_000 - 19_900);
    expect(third.session.loadSlot(2).ok).toBe(false); // a different store: nothing in slot 2
  });

  it('a save from before Wave 4 loads as a sandbox programme', () => {
    const { session, store } = setup();
    session.newProgramme('Old timer');
    const raw = JSON.parse(store.data.get(STORAGE_KEYS.auto)!);
    delete raw.career;
    delete raw.programme.mode;
    store.data.set(STORAGE_KEYS.auto, JSON.stringify(raw));
    const again = setup(store);
    expect(again.session.continueProgramme().ok).toBe(true);
    expect(again.session.mode).toBe('sandbox');
    expect(again.session.programme?.mode).toBe('sandbox');
  });

  it('damaged career records are refused with a message, not played as a sandbox', () => {
    const { session, store } = setup();
    session.newProgramme('Career', 'career');
    const raw = JSON.parse(store.data.get(STORAGE_KEYS.auto)!);
    raw.career.funds = 'lots';
    store.data.set(STORAGE_KEYS.auto, JSON.stringify(raw));
    const again = setup(store);
    const r = again.session.continueProgramme();
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/career accounts are damaged/);
    expect(again.session.programme).toBeNull();
  });

  it('recovering pays the refund, shows a toast, and puts the money in the memo', () => {
    const { session } = setup();
    session.newProgramme('Career', 'career');
    session.launchRocket(STARTER_ROCKET);
    const id = session['world'].state.activeVesselId!;
    expect(session.careerPort!.recoveryEstimate(id)).toMatchObject({ refund: 18_905, fraction: 0.95 });
    expect(session.recover()).toBe(true);
    expect(session.career!.funds).toBe(40_000 - 19_900 + 18_905);
    expect(session.toasts.value.map((t) => t.kind)).toEqual(['charge', 'crew', 'payment', 'crew']);
    expect(session.memo.value!.lines.join(' ')).toMatch(/Money in: recovery refund §18,905\. Money out: launch §19,900\. Net for the flight: −§995/);
  });

  it('a vessel lost in flight is written off: the memo shows the launch cost, nothing is refunded', () => {
    const { session, world } = setup();
    session.newProgramme('Career', 'career');
    session.launchRocket(STARTER_ROCKET);
    const id = world.state.activeVesselId!;
    session.observe();
    world.state.vessels = [];
    world.state.activeVesselId = null;
    session.onEvents([{ type: 'vesselRemoved', ut: 1, vesselId: id, reason: 'crashed' }]);
    session.observe();
    expect(session.career!.economy.flights).toEqual([]);
    expect(session.career!.funds).toBe(40_000 - 19_900);
    expect(session.programme!.stats.vesselsLost).toBe(1);
    const memo = session.lossMemo('crashed')!;
    expect(memo.title).toBe('Incident report');
    expect(memo.lines.join(' ')).toMatch(/Money out: launch §19,900\. Net for the flight: −§19,900/);
  });

  it('no bridging allocation while a rocket parked on the pad could be recovered (no money from parking)', () => {
    const { session } = setup();
    session.newProgramme('Career', 'career');
    session.career!.funds = 19_900 + 3_000; // after launch: 3,000, below the cheapest useful rocket
    const before = session.career!.funds;
    expect(session.launchRocket(STARTER_ROCKET).ok).toBe(true);
    session.leaveFlight(); // back to the hub: nothing is being flown, the rocket stays on the pad
    session.observe();
    expect(session.career!.counters.allocations).toBe(0);
    expect(session.career!.funds).toBe(3_000);
    session.clearPad('recover');
    expect(session.career!.funds).toBeLessThan(before); // 3,000 + 95% of 19,900
    session.observe();
    expect(session.career!.counters.allocations).toBe(0); // 21,905 on hand: not broke
    // With nothing left to recover and too little money, the board does step in.
    session.career!.funds = 100;
    session.observe();
    expect(session.career!.counters.allocations).toBe(1);
    expect(session.career!.funds).toBe(20_000);
  });

  it('a flight resumed from the tracking station keeps its record: number, highlights and only its own money', () => {
    const { session, world, store } = setup();
    session.newProgramme('Career', 'career');
    session.launchRocket(STARTER_ROCKET);
    const id = world.state.activeVesselId!;
    session.leaveFlight();
    // Another flight in between: its launch charge is not this flight's business.
    world.state.vessels.find((v) => v.id === id)!.landedSurfaceAngle! += 0.01; // off the pad, so it is not cleared
    session.launchRocket(STARTER_ROCKET);
    session.leaveFlight();
    // The shelf survives a save and a reload.
    const again = setup(store);
    expect(again.session.continueProgramme().ok).toBe(true);
    expect(again.session.fly(id).ok).toBe(true);
    expect(again.session.record).toMatchObject({ vesselId: id, flightNumber: 1, resumed: true });
    again.session.leaveFlight();
    expect(again.session.recoverById(id)).toBe(true);
    const text = again.session.memo.value!.lines.join(' ');
    expect(text).toContain('Programme flight no. 1.');
    expect(text).not.toContain('Original launch cost');
    expect(text).toMatch(/Money in: recovery refund §[\d,]+\. Money out: launch §19,900\./);
  });

  it('a vessel with no record of its own launch (a fixture, say) still quotes the original launch cost', () => {
    const { session, world } = setup();
    session.newProgramme('Career', 'career');
    session.launchRocket(STARTER_ROCKET);
    const id = world.state.activeVesselId!;
    session.leaveFlight();
    (session as unknown as { shelved: unknown[] }).shelved = []; // as in a save from before records were kept
    expect(session.fly(id).ok).toBe(true);
    session.leaveFlight();
    expect(session.recoverById(id)).toBe(true);
    const text = session.memo.value!.lines.join(' ');
    expect(text).toContain('Original launch cost: §19,900');
    expect(text).toMatch(/Money in: recovery refund §18,905\./);
  });

  it('launching over a flight still in the world shelves its record; a debug world clears the shelf', () => {
    const { session, world } = setup();
    session.newProgramme('Career', 'career');
    session.launchRocket(STARTER_ROCKET);
    const first = world.state.activeVesselId!;
    world.state.vessels.find((v) => v.id === first)!.landedSurfaceAngle! += 0.01; // off the pad
    session.launchRocket(STARTER_ROCKET); // straight from the builder, not via the hub
    session.leaveFlight();
    expect(session.fly(first).ok).toBe(true);
    expect(session.record).toMatchObject({ vesselId: first, flightNumber: 1 });
    session.adoptCurrentState();
    expect((session as unknown as { shelved: unknown[] }).shelved).toEqual([]);
  });

  it('entering a scene with no warp readout puts the world back to 1x (nothing being flown only)', () => {
    const { session, world } = setup();
    session.newProgramme('Career', 'career');
    world.state.warpIndex = 5;
    session.resetWarp();
    expect(world.state.warpIndex).toBe(0);
    session.launchRocket(STARTER_ROCKET);
    world.state.warpIndex = 2;
    session.resetWarp(); // a vessel is being flown: left alone
    expect(world.state.warpIndex).toBe(2);
  });

  it('the post-flight memo has a science line, and science toasts carry their amount', () => {
    const { session, world } = setup();
    session.newProgramme('Career', 'career');
    session.launchRocket(STARTER_ROCKET);
    const id = world.state.activeVesselId!;
    session.career!.science = 0;
    // A reading transmitted from this vessel, and research spending (not this flight's).
    session.career!.ledger.push(
      { seq: session.career!.counters.ledgerSeq++, ut: 1, kind: 'science', funds: 0, science: 7, text: 'Transmitted', vesselId: id },
      { seq: session.career!.counters.ledgerSeq++, ut: 2, kind: 'tech', funds: 0, science: -5, text: 'Research approved' },
    );
    fly(world, 1);
    world.state = { ...world.state, vessels: world.state.vessels.filter((v) => v.id !== id) };
    const memo = session.lossMemo('crashed')!;
    expect(memo.lines.join(' ')).toMatch(/Science filed: readings 7 science\./);
  });
});


describe('game session: crew and onboarding (S15)', () => {
  it('a pod staged away takes its own crew, through the real world and the session; lost in the same batch, only its crew is lost', () => {
    const { session, world } = setup();
    session.newProgramme('Career', 'career');
    const below = { kind: 'stack' as const, parentNode: 'bottom', childNode: 'top' };
    const twoPods = buildBlueprint(
      'Two Pods',
      [
        { id: 'upper', defId: 'pod-s', parentId: null, attach: null, stage: -1 },
        { id: 'sep', defId: 'decoupler-s', parentId: 'upper', attach: below, stage: 0 },
        { id: 'lower', defId: 'pod-s', parentId: 'sep', attach: below, stage: -1 },
      ],
      PART_CATALOGUE,
    );
    expect(session.launchRocket(twoPods).ok).toBe(true);
    const id = world.state.activeVesselId!;
    const crew = () => session.career!.crew.roster.filter((m) => m.status !== 'available');
    expect(crew().map((m) => m.vesselId)).toEqual([id, id]);
    const events = world.step(PHYSICS_DT, { ...NEUTRAL_INPUT, stage: true });
    const split = events.find((e) => e.type === 'vesselSplit');
    expect(split).toBeDefined();
    const lowerId = split!.type === 'vesselSplit' ? split!.newVesselId : '';
    // The lower pod is destroyed in the same batch as the split.
    const removed = world.removeVessel(lowerId, 'crashed')!;
    session.onEvents([...events, removed]);
    session.observe();
    const [a, b] = crew();
    expect(a).toMatchObject({ status: 'assigned', vesselId: id });
    expect(b).toMatchObject({ status: 'lost' });
    expect(b.record.lost!.vesselName).toBeTruthy();
  });

  it('a rocket scrapped on the pad sends its crew back to their desks; one terminated in orbit loses them', () => {
    const { session, world } = setup();
    session.newProgramme('Career', 'career');
    session.launchRocket(STARTER_ROCKET);
    expect(session.career!.crew.roster[0].status).toBe('assigned');
    session.leaveFlight();
    expect(session.clearPad('scrap')).toBe(1);
    expect(session.career!.crew.roster[0].status).toBe('available');
    expect(session.toasts.value.at(-1)!.text).toMatch(/stood down and sent back to their desks/);
    // Launching over a rocket left on the pad (no prompt: the session clears the site itself).
    session.launchRocket(STARTER_ROCKET);
    session.leaveFlight();
    session.launchRocket(STARTER_ROCKET);
    expect(session.career!.crew.roster.filter((m) => m.status === 'assigned')).toHaveLength(1);
    expect(session.career!.crew.roster.some((m) => m.status === 'lost')).toBe(false);
    // In orbit, terminated from the tracking station: lost.
    world.state = loadFixture('orbit', HALDEN_SYSTEM, PART_CATALOGUE);
    const v = world.state.vessels.find((x) => x.id === world.state.activeVesselId)!;
    session.career!.crew.roster[3].status = 'assigned';
    session.career!.crew.roster[3].vesselId = v.id;
    session.career!.crew.roster[3].vesselName = v.name;
    expect(session.terminate(v.id)).toBe(true);
    expect(session.career!.crew.roster[3].status).toBe('lost');
  });

  it('onboarding: career only, follows the scene, survives saves, and is not undone by a revert', () => {
    const { session, store } = setup();
    session.newProgramme('Sandbox');
    session.setScene('hub');
    expect(session.tutorial).toBeNull();
    expect(session.hint.value).toBeNull();

    session.newProgramme('Career', 'career');
    session.setScene('hub');
    expect(session.hint.value?.id).toBe('hub-contracts');
    session.dismissHint();
    expect(session.hint.value).toBeNull();
    // The dismissal is on file at once.
    const again = setup(store);
    expect(again.session.continueProgramme().ok).toBe(true);
    expect(again.session.tutorial!.done).toEqual(['hub-contracts']);

    session.launchRocket(STARTER_ROCKET);
    session.setScene('flight');
    expect(session.hint.value?.id).toBe('pad-launch');
    session.dismissHint();
    expect(session.revertToLaunch()).toBe(true);
    session.observe();
    expect(session.hint.value).toBeNull(); // dismissed memos stay dismissed through a revert
    expect(session.tutorial!.done).toContain('pad-launch');

    // Switched off from the hub.
    session.setOnboarding(false);
    expect(session.tutorial!.off).toBe(true);
    const later = setup(store);
    expect(later.session.continueProgramme().ok).toBe(true);
    expect(later.session.tutorial!.off).toBe(true);
  });

  it('a Wave 4a career save (anonymous volunteers, no onboarding state) loads with the founding crew', () => {
    const { session, store } = setup();
    session.newProgramme('Old career', 'career');
    const raw = JSON.parse(store.data.get(STORAGE_KEYS.auto)!);
    raw.career.crew = { roster: [] };
    delete raw.app.tutorial;
    store.data.set(STORAGE_KEYS.auto, JSON.stringify(raw));
    const again = setup(store);
    expect(again.session.continueProgramme().ok).toBe(true);
    expect(again.session.career!.crew.roster).toHaveLength(4);
    expect(again.session.tutorial).toEqual({ off: false, done: [], showing: null });
    expect(again.session.launchRocket(STARTER_ROCKET).ok).toBe(true);
  });
});
