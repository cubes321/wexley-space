import { describe, expect, it } from 'vitest';
import { newCareer } from '../index';
import { HALDEN_SYSTEM } from '../../data/system';
import { PART_CATALOGUE } from '../../data/parts';
import { STARTER_ROCKET } from '../../data/starterRocket';
import { createWorld } from '../../core/world';
import { dismissHint, HINTS, newTutorialState, readTutorialState, setTutorialOff, stepTutorial, type HintFacts, type TutorialState, type VesselFacts } from './hints';
import { tutorialFacts } from './facts';

const hub = (over: Partial<HintFacts> = {}): HintFacts => ({ scene: 'hub', contractsSigned: 0, flightsLaunched: 0, completed: [], vessel: null, ...over });

const pad: VesselFacts = {
  home: true,
  situation: 'landed',
  onPad: true,
  flown: false,
  staged: false,
  altitude: 1_320,
  apoapsis: 1_320,
  periapsis: -600_000,
  verticalSpeed: 0,
  throttle: 0,
  inOrbit: false,
  spaceAltitude: 64_000,
  chuteStowed: true,
  chuteOpen: false,
};

const flight = (v: Partial<VesselFacts>, over: Partial<HintFacts> = {}): HintFacts => ({
  scene: 'flight',
  contractsSigned: 4,
  flightsLaunched: 1,
  completed: [],
  vessel: { ...pad, ...v },
  ...over,
});

/** The moments of a first career, in order, with the hint each should bring up. */
const ASCENT = {
  climbing: { situation: 'flight', onPad: false, flown: true, staged: true, altitude: 5_000, apoapsis: 9_000, verticalSpeed: 200, throttle: 1 },
  burning: { situation: 'flight', onPad: false, flown: true, staged: true, altitude: 30_000, apoapsis: 50_000, verticalSpeed: 600, throttle: 1 },
  coasting: { situation: 'flight', onPad: false, flown: true, staged: true, altitude: 45_000, apoapsis: 82_000, periapsis: -300_000, verticalSpeed: 500, throttle: 0 },
  orbit: { situation: 'rails', onPad: false, flown: true, staged: true, altitude: 80_000, apoapsis: 92_000, periapsis: 80_000, verticalSpeed: 10, throttle: 0, inOrbit: true },
  deorbited: { situation: 'rails', onPad: false, flown: true, staged: true, altitude: 80_000, apoapsis: 85_000, periapsis: 30_000, verticalSpeed: -10, throttle: 0 },
  falling: { situation: 'flight', onPad: false, flown: true, staged: true, altitude: 12_000, apoapsis: 12_000, periapsis: -600_000, verticalSpeed: -250, throttle: 0 },
  chute: { situation: 'flight', onPad: false, flown: true, staged: true, altitude: 3_000, verticalSpeed: -8, chuteStowed: false, chuteOpen: true },
  landed: { situation: 'landed', onPad: false, flown: true, staged: true, altitude: 900, verticalSpeed: 0, chuteStowed: false, chuteOpen: true },
} satisfies Record<string, Partial<VesselFacts>>;

function run(t: TutorialState, f: HintFacts): string | null {
  stepTutorial(t, f);
  return t.showing;
}

describe('onboarding hints: triggers', () => {
  it('come up in order through a first career, each once', () => {
    const t = newTutorialState();
    const seen: (string | null)[] = [];
    const note = (f: HintFacts) => {
      const s = run(t, f);
      if (s && seen.at(-1) !== s) seen.push(s);
    };
    note(hub());
    note(hub({ scene: 'missions' }));
    note(hub({ scene: 'missions', contractsSigned: 2 })); // signed: hub-contracts done
    note(hub({ contractsSigned: 2 }));
    note(hub({ scene: 'builder', contractsSigned: 2 })); // in the builder: still up (drawn only at the hub)
    note(flight({}));
    note(flight({ staged: true })); // lit: pad-launch done
    note(flight(ASCENT.climbing));
    note(flight({ ...ASCENT.climbing, altitude: 26_000 }));
    note(flight(ASCENT.burning));
    note(flight(ASCENT.coasting));
    note(flight(ASCENT.orbit, { completed: ['m-orbit'] }));
    note(flight(ASCENT.orbit, { scene: 'map', completed: ['m-orbit'] }));
    note(flight(ASCENT.orbit, { completed: ['m-orbit'] }));
    note(flight(ASCENT.deorbited, { completed: ['m-orbit'] }));
    note(flight(ASCENT.falling, { completed: ['m-orbit'] }));
    note(flight(ASCENT.chute, { completed: ['m-orbit'] }));
    note(flight(ASCENT.landed, { completed: ['m-orbit'] }));
    note(hub({ contractsSigned: 5, flightsLaunched: 1, completed: ['m-orbit', 'm-return'] }));
    expect(seen).toEqual(HINTS.map((h) => h.id));
    expect(t.showing).toBeNull();
    expect(t.done).toEqual(HINTS.map((h) => h.id));
    // Once done, never again.
    expect(run(t, hub())).toBeNull();
    expect(run(t, flight({}))).toBeNull();
  });

  it('each hint triggers on its own state and not before', () => {
    const fresh = (f: HintFacts) => run(newTutorialState(), f);
    expect(fresh(hub())).toBe('hub-contracts');
    expect(fresh(hub({ contractsSigned: 1 }))).toBe('hub-build');
    expect(fresh(hub({ contractsSigned: 1, flightsLaunched: 1 }))).toBeNull();
    expect(fresh(hub({ scene: 'builder' }))).toBeNull(); // the builder is not the hub's
    expect(fresh(flight({}))).toBe('pad-launch');
    expect(fresh(flight({ staged: true }))).toBeNull();
    expect(fresh(flight({ ...ASCENT.climbing, altitude: 2_000 }))).toBeNull(); // not yet a few km up
    expect(fresh(flight(ASCENT.climbing))).toBe('ascent-turn');
    expect(fresh(flight({ ...ASCENT.burning, altitude: 30_000, apoapsis: 50_000 }))).toBe('ascent-apoapsis');
    expect(fresh(flight({ ...ASCENT.burning, throttle: 0 }))).toBeNull(); // coasting with a low apoapsis
    expect(fresh(flight(ASCENT.coasting))).toBe('coast-circularise');
    expect(fresh(flight(ASCENT.orbit))).toBe('orbit-map');
    expect(fresh(flight(ASCENT.orbit, { scene: 'map' }))).toBe('orbit-map');
    // Deorbit waits for the map hint.
    const t = newTutorialState();
    t.done.push('orbit-map');
    expect(run(t, flight(ASCENT.orbit))).toBe('deorbit');
    expect(fresh(flight(ASCENT.falling))).toBe('parachute');
    expect(fresh(flight({ ...ASCENT.falling, chuteStowed: false }))).toBeNull(); // no parachute aboard
    expect(fresh(flight(ASCENT.landed))).toBe('recover');
    // Away from home: nothing about Brindle's atmosphere.
    expect(fresh(flight({ ...ASCENT.falling, home: false }))).toBeNull();
  });

  it('later flights by an experienced programme get no ascent or return hints', () => {
    const veteran = { completed: ['m-orbit', 'm-return'] };
    for (const v of [{}, ASCENT.climbing, ASCENT.burning, ASCENT.coasting, ASCENT.orbit]) expect(run(newTutorialState(), flight(v, veteran))).toBeNull();
  });

  it('a hint is retired when done, when its scene is left, or by a later hint of its chain', () => {
    const t = newTutorialState();
    expect(run(t, flight(ASCENT.climbing))).toBe('ascent-turn');
    expect(t.done).toEqual(['pad-launch']); // its moment passed: skipped
    expect(run(t, flight({ ...ASCENT.climbing, verticalSpeed: -5 }))).toBeNull(); // falling back: retired
    expect(t.done).toEqual(['pad-launch', 'ascent-turn']);
    const u = newTutorialState();
    expect(run(u, hub())).toBe('hub-contracts');
    expect(run(u, hub({ scene: 'start' }))).toBe('hub-contracts'); // the title screen is neutral
    expect(run(u, hub({ scene: 'builder' }))).toBe('hub-contracts'); // the other buildings keep it
    expect(run(u, hub({ scene: 'flight' }))).toBeNull();
    expect(u.done).toEqual(['hub-contracts']);
    // A crash while a flight memo is up retires it (the incident report takes over).
    const w = newTutorialState();
    expect(run(w, flight(ASCENT.climbing))).toBe('ascent-turn');
    expect(run(w, { ...flight({}), vessel: null })).toBeNull();
    expect(w.done).toContain('ascent-turn');
  });
});

describe('onboarding hints: the player', () => {
  it('dismissing closes the card for good', () => {
    const t = newTutorialState();
    run(t, hub());
    dismissHint(t);
    expect(t.showing).toBeNull();
    expect(run(t, hub())).toBeNull(); // hub-contracts is done; hub-build needs a contract signed
    expect(run(t, hub({ contractsSigned: 1 }))).toBe('hub-build');
  });

  it('switched off, nothing shows; switched on again, it carries on', () => {
    const t = newTutorialState();
    run(t, hub());
    setTutorialOff(t, true);
    expect(t.showing).toBeNull();
    expect(stepTutorial(t, hub())).toBe(false);
    expect(run(t, flight({}))).toBeNull();
    setTutorialOff(t, false);
    expect(run(t, flight({}))).toBe('pad-launch');
  });

  it('reads back from a save; junk starts afresh', () => {
    const t = newTutorialState();
    run(t, hub());
    dismissHint(t);
    run(t, hub({ contractsSigned: 1 }));
    expect(readTutorialState(JSON.parse(JSON.stringify(t)))).toEqual(t);
    expect(readTutorialState(null)).toEqual(newTutorialState());
    expect(readTutorialState({ off: 'yes', done: ['nope', 'pad-launch', 3], showing: 'gone' })).toEqual({ off: false, done: ['pad-launch'], showing: null });
  });
});

describe('onboarding hints: facts from the world', () => {
  it('a rocket on the pad is on the pad, not flown, not staged, with a parachute stowed', () => {
    const world = createWorld(HALDEN_SYSTEM, PART_CATALOGUE);
    world.spawnOnPad(STARTER_ROCKET);
    const f = tutorialFacts({ state: world.state, system: HALDEN_SYSTEM, catalogue: PART_CATALOGUE, career: newCareer(), scene: 'flight', flightsLaunched: 1, flown: false });
    expect(f.vessel).toMatchObject({ home: true, situation: 'landed', onPad: true, staged: false, flown: false, chuteStowed: true, chuteOpen: false, inOrbit: false, spaceAltitude: 64_000 });
    expect(f.vessel!.altitude).toBeGreaterThan(1_000);
    expect(f.contractsSigned).toBe(0);
    // No vessel facts outside the flight and map scenes.
    expect(tutorialFacts({ state: world.state, system: HALDEN_SYSTEM, catalogue: PART_CATALOGUE, career: newCareer(), scene: 'hub', flightsLaunched: 1, flown: false }).vessel).toBeNull();
  });
});
