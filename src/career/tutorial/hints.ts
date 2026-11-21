/**
 * Guided first missions (S15, Wave 4b): onboarding memos from "Flight Operations Onboarding".
 *
 * Pure trigger logic. The app gathers `HintFacts` from the world each frame (`facts.ts`), calls
 * `stepTutorial`, and draws whatever hint is `showing` as a card that never blocks input, never
 * pauses the game, and never covers the instruments. Each hint:
 * - is shown once: when it is dismissed, or what it asks for has happened (`until`), or the
 *   player leaves its scenes, or a later hint of the same chain has been shown, it is `done` and
 *   never comes back;
 * - triggers on state (`when`): the scene, the situation, altitude, apoapsis, milestones;
 * - can be switched off, all of them at once (`off`).
 *
 * The chains are in flight order. A hint whose `after` names another waits for that one first.
 * Career mode only; the state lives with the programme (the app's part of the save), not in the
 * career, so reverting a flight does not bring dismissed memos back.
 */

export interface TutorialState {
  /** Onboarding switched off entirely. */
  off: boolean;
  /** Hints shown and finished with (dismissed, done, or overtaken), in the order they ended. */
  done: string[];
  /** The hint on screen, or null. */
  showing: string | null;
}

/** What the hints look at (gathered by `tutorialFacts`). */
export interface HintFacts {
  /** The scene on screen. */
  scene: string | null;
  /** Contracts signed so far (active or completed). */
  contractsSigned: number;
  /** Rockets launched in this programme. */
  flightsLaunched: number;
  /** Completed contract ids. */
  completed: string[];
  /** The vessel being flown (flight and map scenes), or null. */
  vessel: VesselFacts | null;
}

export interface VesselFacts {
  /** In the home world's sphere of influence. */
  home: boolean;
  situation: 'landed' | 'flight' | 'rails';
  /** Standing on the pad, not yet flown. */
  onPad: boolean;
  /** Has it ever moved under its own power (left the ground)? */
  flown: boolean;
  /** Something has been staged (the first engine lit). */
  staged: boolean;
  /** Altitude above the datum (m). */
  altitude: number;
  /** Apoapsis and periapsis altitudes above the datum (m); apoapsis null when escaping. */
  apoapsis: number | null;
  periapsis: number;
  /** Rate of climb (m/s). */
  verticalSpeed: number;
  throttle: number;
  /** On a stable orbit (periapsis clear of the atmosphere). */
  inOrbit: boolean;
  /** Top of the atmosphere, or the terrain-clearance height on an airless world (m). */
  spaceAltitude: number;
  /** Has a parachute that has not been deployed. */
  chuteStowed: boolean;
  /** Has a deployed parachute. */
  chuteOpen: boolean;
}

export interface Hint {
  id: string;
  chain: 'hub' | 'ascent' | 'orbit' | 'return';
  /** Card heading. */
  title: string;
  /** Card text: what to do next, with the keys. */
  text: string;
  /** Scenes it may be on screen in; leaving them retires it (counts as done). */
  scenes: string[];
  /** Another hint that must be done first. */
  after?: string;
  /** Show it when this holds. */
  when: (f: HintFacts) => boolean;
  /** It has served its purpose: retire it (counts as done). */
  until?: (f: HintFacts) => boolean;
}

/** Where a few hints look: the home world's milestone contracts (their ids in `data/milestones.ts`). */
export const ORBIT_MILESTONE = 'm-orbit';
export const RETURN_MILESTONE = 'm-return';

/** The hub's memos stay up through the other buildings (they are drawn only at the hub itself). */
const HUB_SCENES = ['hub', 'missions', 'staff', 'research', 'tracking', 'builder'];
const FLIGHT_SCENES = ['flight', 'map'];

const inFlight = (f: HintFacts): f is HintFacts & { vessel: VesselFacts } => f.scene === 'flight' && f.vessel !== null && f.vessel.home;
const learningAscent = (f: HintFacts) => !f.completed.includes(ORBIT_MILESTONE);
const learningReturn = (f: HintFacts) => !f.completed.includes(RETURN_MILESTONE);

/** Every hint, in the order they come up in a first career. */
export const HINTS: Hint[] = [
  {
    id: 'hub-contracts',
    chain: 'hub',
    scenes: HUB_SCENES,
    title: 'Welcome to the programme',
    text: 'Start at Mission Control: sign a contract or two. The board pays an advance on signature and the rest on completion. The first four are all within reach of the reference rocket.',
    when: (f) => f.scene === 'hub' && f.contractsSigned === 0 && f.flightsLaunched === 0,
    until: (f) => f.contractsSigned > 0 || f.flightsLaunched > 0,
  },
  {
    id: 'hub-build',
    chain: 'hub',
    scenes: HUB_SCENES,
    title: 'Build, or borrow a design',
    text: 'Next, the Vehicle Assembly building. The reference rocket "Intern One" is on file and within budget. Launch it: one of your flight crew will be asked to go, and most of the cost comes back if the pod is recovered near the pad.',
    when: (f) => f.scene === 'hub' && f.contractsSigned > 0 && f.flightsLaunched === 0,
    until: (f) => f.flightsLaunched > 0,
  },
  {
    id: 'pad-launch',
    chain: 'ascent',
    scenes: FLIGHT_SCENES,
    title: 'On the pad',
    text: 'Z sets full throttle; Space stages, which lights the engine and lets go of the pad. T turns on SAS so the rocket holds its heading. W and S trim the throttle, X cuts it.',
    when: (f) => inFlight(f) && f.vessel.onPad && !f.vessel.staged && learningAscent(f),
    until: (f) => !!f.vessel && (f.vessel.staged || !f.vessel.onPad),
  },
  {
    id: 'ascent-turn',
    chain: 'ascent',
    scenes: FLIGHT_SCENES,
    title: 'Lean east',
    text: 'A few kilometres up, start tipping the nose east with A: Brindle turns that way, and the spin is free speed. Aim for about 45 degrees by 10 km and lie flatter as you climb.',
    when: (f) => inFlight(f) && f.vessel.situation === 'flight' && f.vessel.flown && f.vessel.altitude > 3_500 && f.vessel.altitude < 20_000 && f.vessel.verticalSpeed > 0 && learningAscent(f),
    until: (f) => !!f.vessel && (f.vessel.altitude > 25_000 || (f.vessel.apoapsis ?? Infinity) > 40_000 || f.vessel.verticalSpeed < 0),
  },
  {
    id: 'ascent-apoapsis',
    chain: 'ascent',
    scenes: FLIGHT_SCENES,
    title: 'Watch the apoapsis',
    text: 'Apoapsis (Ap on the HUD) is the top of your current arc. Keep burning until it reaches about 80 km, then cut the throttle with X. When a stage runs dry, Space drops it and lights the next.',
    when: (f) => inFlight(f) && f.vessel.situation === 'flight' && f.vessel.altitude > 12_000 && (f.vessel.apoapsis ?? Infinity) < 70_000 && f.vessel.throttle > 0 && learningAscent(f),
    until: (f) => !!f.vessel && ((f.vessel.apoapsis ?? Infinity) >= 70_000 || f.vessel.inOrbit),
  },
  {
    id: 'coast-circularise',
    chain: 'ascent',
    scenes: FLIGHT_SCENES,
    title: 'Coast, then burn at the top',
    text: 'Coast up to apoapsis (time warp with . once above the atmosphere). Near the top, point prograde (T until SAS shows prograde) and burn: the periapsis rises. Stop when it clears the atmosphere at 64 km.',
    when: (f) => inFlight(f) && f.vessel.situation !== 'landed' && (f.vessel.apoapsis ?? Infinity) >= 70_000 && f.vessel.apoapsis !== null && !f.vessel.inOrbit && f.vessel.periapsis < f.vessel.spaceAltitude && f.vessel.verticalSpeed > 0 && learningAscent(f),
    until: (f) => !!f.vessel && f.vessel.inOrbit,
  },
  {
    id: 'orbit-map',
    chain: 'orbit',
    scenes: FLIGHT_SCENES,
    title: 'In orbit',
    text: 'Congratulations: you are in orbit. M opens the map. Click your orbit to place a manoeuvre node and drag its handles to plan a burn; the HUD then counts down to it.',
    when: (f) => (f.scene === 'flight' || f.scene === 'map') && !!f.vessel && f.vessel.home && f.vessel.inOrbit && learningReturn(f),
    until: (f) => f.scene === 'map',
  },
  {
    id: 'deorbit',
    chain: 'return',
    scenes: FLIGHT_SCENES,
    after: 'orbit-map',
    title: 'Coming home',
    text: 'To come down, point retrograde (T until SAS shows retrograde) and burn until the periapsis is about 30 km, inside the atmosphere. Drop any stage you no longer need, but keep the parachute.',
    when: (f) => inFlight(f) && f.vessel.inOrbit && learningReturn(f),
    until: (f) => !!f.vessel && !f.vessel.inOrbit && f.vessel.periapsis < f.vessel.spaceAltitude,
  },
  {
    id: 'parachute',
    chain: 'return',
    scenes: FLIGHT_SCENES,
    title: 'Parachute',
    text: 'Coming down. Below about 5 km, and slower than 300 m/s, Space opens the parachute. Any faster and it tears off; point retrograde and let the air slow you first.',
    when: (f) => inFlight(f) && f.vessel.situation === 'flight' && f.vessel.flown && f.vessel.verticalSpeed < -40 && f.vessel.altitude < 20_000 && f.vessel.chuteStowed,
    until: (f) => !!f.vessel && (f.vessel.chuteOpen || f.vessel.situation === 'landed'),
  },
  {
    id: 'recover',
    chain: 'return',
    scenes: FLIGHT_SCENES,
    title: 'Down safely',
    text: 'Touchdown. Recover the pod from the Esc menu: the refund depends on how near the pad it landed, and the crew go back on the roster with the flight in their records.',
    when: (f) => inFlight(f) && f.vessel.situation === 'landed' && f.vessel.flown && !f.vessel.onPad,
    until: (f) => !f.vessel || f.vessel.situation !== 'landed',
  },
];

export const hintById = (id: string | null): Hint | undefined => (id ? HINTS.find((h) => h.id === id) : undefined);

export function newTutorialState(): TutorialState {
  return { off: false, done: [], showing: null };
}

/** Read the tutorial state from a save (anything unreadable starts afresh). */
export function readTutorialState(raw: unknown): TutorialState {
  const r = raw as Partial<TutorialState> | null;
  if (!r || typeof r !== 'object') return newTutorialState();
  const known = new Set(HINTS.map((h) => h.id));
  return {
    off: r.off === true,
    done: Array.isArray(r.done) ? [...new Set(r.done.filter((x): x is string => typeof x === 'string' && known.has(x)))] : [],
    showing: typeof r.showing === 'string' && known.has(r.showing) ? r.showing : null,
  };
}

/**
 * Advance the tutorial with this frame's facts. Changes `t`; returns true if what is on screen
 * changed. The hint on screen is retired when its `until` holds; then the first hint (in order)
 * that is not done, whose `after` is done, and whose `when` holds, comes up, and any earlier hint
 * of its chain that never showed is skipped (its moment has passed).
 */
export function stepTutorial(t: TutorialState, f: HintFacts): boolean {
  if (t.off) {
    const was = t.showing;
    t.showing = null;
    return was !== null;
  }
  // The title screen (and no scene yet) is neutral: a reload through "Continue" keeps the memo.
  if (f.scene === null || f.scene === 'start') return false;
  const before = t.showing;
  const cur = hintById(t.showing);
  // Retired: its scene was left, the vessel it was about is gone (a crash), or it has served.
  if (cur && (!cur.scenes.includes(f.scene ?? '') || (cur.chain !== 'hub' && !f.vessel) || cur.until?.(f))) finish(t, cur.id);
  if (t.showing === null) {
    const done = new Set(t.done);
    const next = HINTS.find((h) => !done.has(h.id) && (!h.after || done.has(h.after)) && h.when(f));
    if (next) {
      for (const h of HINTS) {
        if (h === next) break;
        if (h.chain === next.chain && !done.has(h.id)) t.done.push(h.id);
      }
      t.showing = next.id;
    }
  }
  return t.showing !== before;
}

function finish(t: TutorialState, id: string): void {
  if (!t.done.includes(id)) t.done.push(id);
  if (t.showing === id) t.showing = null;
}

/** The player closed the card. Changes `t`. */
export function dismissHint(t: TutorialState): void {
  if (t.showing) finish(t, t.showing);
}

/** Switch onboarding on or off. Changes `t`. */
export function setTutorialOff(t: TutorialState, off: boolean): void {
  t.off = off;
  if (off) t.showing = null;
}
