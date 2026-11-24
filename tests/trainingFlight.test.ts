import { describe, expect, it } from 'vitest';
import { loadFixture } from '../src/app/fixtures';
import { SimLoop } from '../src/app/loop';
import { trainingFacts } from '../src/app/training/facts';
import { continueTraining, currentStep, HOME_STEPS, newTraining, trainingControls, stepTraining, TARGET_APOAPSIS, TARGET_PERIAPSIS, type TrainingState } from '../src/app/training/steps';
import type { ControlInput, SasMode, SimEvent, World } from '../src/core/types';
import { NEUTRAL_INPUT } from '../src/core/types';
import { createWorld } from '../src/core/world';
import { PART_CATALOGUE } from '../src/data/parts';
import { HALDEN_SYSTEM } from '../src/data/system';

/**
 * Flight Training, flown by a student who only does what the card says, a moment after it says
 * it (one app frame per tick, 60 a second). The card's own steps and advisories drive
 * everything: if the instructions or their thresholds stop adding up to an orbit, this fails.
 *
 * The lean east is the delicate part. A held key turns the nose faster and faster, so students
 * are modelled two ways: one who holds [A] when told and lets go a while after the card (or the
 * voice) says "let go", and one who watches the angle and lets go at their own figure. The lean
 * limiter (`trainingControls`, applied here as the app applies it) is what makes the slow ones
 * safe.
 */

interface Student {
  /** Reaction time (ticks: sixtieths of a second) after a new step or advisory. */
  delay: number;
  /** Lets go of [A] at this nose angle (degrees); 0: when the card says so, `delay` later. */
  release: number;
  /** Time warp the student asks for while coasting in space. */
  warp: number;
  /** Ticks after the lean is asked for before [A] goes down (default: the reaction time). */
  holdAfter?: number;
  /** Ticks after the card says "let go" before [A] comes up (default: the reaction time). */
  letGoAfter?: number;
}

interface Flight {
  reached: string;
  steps: string[];
  advisories: string[];
  periapsis: number;
  apoapsis: number;
}

function fly(student: Student): Flight {
  const world: World = createWorld(HALDEN_SYSTEM, PART_CATALOGUE);
  world.state = loadFixture('pad', HALDEN_SYSTEM, PART_CATALOGUE);
  const loop = new SimLoop();
  const t: TrainingState = newTraining();
  const steps: string[] = [];
  const advisories: string[] = [];
  let shownFor = 0;
  let lastShown = '';
  /** A one-off press already made for the step or advisory on screen. */
  let pressed = false;
  let leaning = false;
  let leaned = false;

  for (let tick = 0; tick < 60 * 60 * 20; tick++) {
    const facts = trainingFacts(world.state, HALDEN_SYSTEM, PART_CATALOGUE, false);
    stepTraining(t, facts);
    const step = currentStep(t);
    const shown = `${step.id}|${t.advisory ?? ''}`;
    if (shown !== lastShown) {
      lastShown = shown;
      shownFor = 0;
      pressed = false;
      if (steps.at(-1) !== step.id) steps.push(step.id);
      if (t.advisory) advisories.push(t.advisory);
    }
    shownFor++;
    const v = facts.vessel;
    if (!v) break;
    if (step.kind === 'end' || t.advisory === 'falling') {
      return { reached: step.id, steps, advisories, periapsis: v.periapsis, apoapsis: v.apoapsis ?? Infinity };
    }

    let input: ControlInput = { ...NEUTRAL_INPUT };
    const react = shownFor >= student.delay;
    const once = (patch: Partial<ControlInput>) => {
      if (react && !pressed) {
        pressed = true;
        input = { ...input, ...patch };
      }
    };
    // T cycles off, hold, prograde, retrograde: press it now and then until the card is happy.
    const cycleSas = () => {
      if (react && tick % 20 === 0) input.sasCycle = true;
    };

    if (t.advisory) {
      switch (t.advisory) {
        case 'stage-now':
          once({ stage: true });
          break;
        case 'cut-now':
        case 'cut-orbit':
          once({ throttleSet: 0 });
          break;
        case 'throttle-up':
        case 'keep-burning':
        case 'top-up':
          once({ throttleSet: 1 });
          break;
        case 'need-prograde':
        case 'too-far':
          leaning = false;
          cycleSas();
          break;
        default:
          throw new Error(`the student does not know what to do about "${t.advisory}" at ${step.id}`);
      }
    } else {
      switch (step.id) {
        case 'welcome':
        case 'instruments':
          if (react) continueTraining(t);
          break;
        case 'sas':
        case 'prograde':
          once({ sasCycle: true });
          break;
        case 'throttle':
        case 'burn':
          once({ throttleSet: 1 });
          break;
        case 'launch':
          once({ stage: true });
          break;
        case 'kick':
          if (shownFor >= (student.holdAfter ?? student.delay) && !leaned) leaning = leaned = true;
          break;
        case 'warp':
          if (react && world.state.warpIndex < student.warp && v.situation === 'rails') input.warpStep = 1;
          break;
        case 'circularise':
          // Watch the periapsis; cut once it passes the target or stops rising.
          if (v.periapsis >= TARGET_PERIAPSIS || v.periapsis > v.altitude - 3_000) input.throttleSet = 0;
          break;
        default:
          break;
      }
    }
    // [A] held for the lean.
    if (leaning) {
      const letGo = student.release > 0 ? v.nose >= (student.release * Math.PI) / 180 : step.id !== 'kick' && shownFor > (student.letGoAfter ?? student.delay);
      if (letGo) leaning = false;
      else input.rotate = 1;
    }
    // What the app does to every tick's input during training (warp stop, lean limiter).
    loop.tick(world, trainingControls(step, v, input));
  }
  const v = trainingFacts(world.state, HALDEN_SYSTEM, PART_CATALOGUE, false).vessel;
  return { reached: currentStep(t).id, steps, advisories, periapsis: v?.periapsis ?? NaN, apoapsis: v?.apoapsis ?? NaN };
}

const ALL_STEPS = ['welcome', 'instruments', 'sas', 'throttle', 'launch', 'climb', 'kick', 'settle', 'prograde', 'ascent', 'apoapsis', 'cutoff', 'coast', 'warp', 'prepare', 'burn', 'circularise', 'orbit'];
/** Advisories that are part of a normal flight: the student is prompted to stage and to cut. */
const ROUTINE = ['stage-now', 'cut-now', 'cut-orbit', 'top-up'];

describe('Flight Training, flown by the book', () => {
  it('a quick student reaches orbit through every step in order', { timeout: 60_000 }, () => {
    const f = fly({ delay: 10, release: 0, warp: 5 });
    expect(f.reached).toBe('orbit');
    expect(f.steps).toEqual(ALL_STEPS);
    expect(f.periapsis).toBeGreaterThan(64_000);
    expect(f.apoapsis).toBeGreaterThan(TARGET_APOAPSIS - 2_000);
    expect(f.advisories).toContain('stage-now');
    expect(f.advisories.filter((a) => !ROUTINE.includes(a))).toEqual([]);
  });

  it('a student who lets go on hearing "let go", up to five seconds late, still makes it (the lean limiter)', { timeout: 120_000 }, () => {
    for (const letGoAfter of [45, 90, 300]) {
      const f = fly({ delay: 40, release: 0, warp: 7, holdAfter: 60, letGoAfter });
      expect(f.reached, `let go after ${letGoAfter} ticks: ${f.advisories.join(', ')}`).toBe('orbit');
      expect(f.periapsis).toBeGreaterThan(64_000);
    }
  });

  it('students who watch the angle and let go anywhere from 16 to 50 degrees make it, slow readers included', { timeout: 120_000 }, () => {
    for (const release of [16, 25, 50]) {
      for (const delay of [20, 90]) {
        const f = fly({ delay, release, warp: 4 });
        expect(f.reached, `release ${release}, delay ${delay}: ${f.advisories.join(', ')}`).toBe('orbit');
      }
    }
  });

  it('a student who keeps [A] held through the ascent is told the attempt will not reach orbit', { timeout: 60_000 }, () => {
    const f = fly({ delay: 20, release: 90, warp: 4 });
    expect(f.advisories).toContain('falling');
    expect(f.reached).not.toBe('orbit');
  });
});

// --- Lesson 2: coming home ----------------------------------------------------------------------

interface HomeStudent {
  /** Reaction time (ticks) after a new step or advisory. */
  delay: number;
  /** Time warp asked for on the way down to the air (rails), and in the air (physics, at most 3). */
  warp: number;
  airWarp: number;
  /** Extra ticks before obeying "cut the engine now" (the burn overshoots). */
  cutLate?: number;
  /** Cuts the deorbit burn on their own once the periapsis reads this (m), before being told. */
  cutAt?: number;
  /** After the deorbit, sets SAS to this and leaves it there all the way down. */
  sasAfterBurn?: SasMode;
  /** Presses [Space] every half second from the deorbit burn on. */
  mashSpace?: boolean;
}

interface HomeFlight {
  reached: string;
  steps: string[];
  advisories: string[];
  landed: boolean;
  crashed: boolean;
  chute: string;
  /** Height above the ground (m) and air speed (m/s) when the parachute came out. */
  chuteAt: { height: number; speed: number } | null;
  /** When the card first asked for the parachute: height above the ground (m), descent rate (m/s), warp index. */
  chuteCall: { height: number; sink: number; warp: number } | null;
}

/**
 * Lesson 2 flown by a student who does what the card says, a moment after it says it. Starts in
 * the 80 km orbit fixture, as the lesson does.
 */
function flyHome(student: HomeStudent): HomeFlight {
  const world: World = createWorld(HALDEN_SYSTEM, PART_CATALOGUE);
  world.state = loadFixture('orbit', HALDEN_SYSTEM, PART_CATALOGUE);
  const loop = new SimLoop();
  const t: TrainingState = newTraining(2);
  const steps: string[] = [];
  const advisories: string[] = [];
  const events: SimEvent[] = [];
  let shownFor = 0;
  let lastShown = '';
  let pressed = false;
  let cutEarly = false;
  let chuteAt: HomeFlight['chuteAt'] = null;
  let chuteCall: HomeFlight['chuteCall'] = null;

  for (let tick = 0; tick < 60 * 60 * 40; tick++) {
    const facts = trainingFacts(world.state, HALDEN_SYSTEM, PART_CATALOGUE, true);
    stepTraining(t, facts);
    const step = currentStep(t);
    const shown = `${step.id}|${t.advisory ?? ''}`;
    if (shown !== lastShown) {
      lastShown = shown;
      shownFor = 0;
      pressed = false;
      if (steps.at(-1) !== step.id) steps.push(step.id);
      if (t.advisory) advisories.push(t.advisory);
    }
    shownFor++;
    const v = facts.vessel;
    if (!v) break;
    if (!chuteAt && v.chute === 'open') chuteAt = { height: Math.round(v.heightAboveGround), speed: Math.round(v.airSpeed) };
    if (!chuteCall && step.id === 'chute') chuteCall = { height: Math.round(v.heightAboveGround), sink: Math.round(-v.verticalSpeed), warp: world.state.warpIndex };
    if (step.kind === 'end' || t.advisory === 'chute-gone') break;

    let input: ControlInput = { ...NEUTRAL_INPUT };
    const react = shownFor >= student.delay;
    const once = (patch: Partial<ControlInput>) => {
      if (react && !pressed) {
        pressed = true;
        input = { ...input, ...patch };
      }
    };
    const toRetrograde = () => {
      if (react && v.sasMode !== 'retrograde' && tick % 20 === 0) input.sasCycle = true;
    };
    const warpTo = (want: number) => {
      if (react) input.warpStep = world.state.warpIndex < want ? 1 : world.state.warpIndex > want ? -1 : 0;
    };

    if (t.advisory) {
      switch (t.advisory) {
        case 'cut-now':
          if (shownFor >= student.delay + (student.cutLate ?? 0) && !pressed) {
            pressed = true;
            input.throttleSet = 0;
          }
          break;
        case 'wait-turn':
          once({ throttleSet: 0 });
          break;
        case 'lower':
          once({ throttleSet: 1 });
          break;
        case 'need-retrograde':
          toRetrograde();
          break;
        case 'chute-now':
          once({ stage: true });
          break;
        default:
          throw new Error(`the student does not know what to do about "${t.advisory}" at ${step.id}`);
      }
    } else {
      switch (step.id) {
        case 'home-welcome':
          if (react) continueTraining(t);
          break;
        case 'retrograde':
          toRetrograde();
          break;
        case 'deorbit':
          once({ throttleSet: 1 });
          break;
        case 'deorbit-cut':
          if (student.cutAt !== undefined && v.periapsis <= student.cutAt && !cutEarly) {
            cutEarly = true;
            input.throttleSet = 0;
          }
          break;
        case 'fall':
          warpTo(v.situation === 'rails' ? student.warp : student.airWarp);
          break;
        case 'entry':
        case 'touchdown':
          warpTo(student.airWarp);
          break;
        case 'chute':
          once({ stage: true });
          break;
        default:
          break;
      }
    }
    const afterBurn = ['fall', 'entry', 'chute-wait', 'chute', 'touchdown'].includes(step.id);
    if (student.sasAfterBurn && afterBurn && v.sasMode !== student.sasAfterBurn) input.sasMode = student.sasAfterBurn;
    if (student.mashSpace && (afterBurn || step.id === 'deorbit-cut') && tick % 30 === 0) input.stage = true;
    loop.tick(world, trainingControls(step, v, input), events);
  }
  const v = trainingFacts(world.state, HALDEN_SYSTEM, PART_CATALOGUE, true).vessel;
  return {
    reached: currentStep(t).id,
    steps,
    advisories,
    landed: v?.situation === 'landed',
    crashed: events.some((e) => e.type === 'crashed'),
    chute: v?.chute ?? 'lost',
    chuteAt,
    chuteCall,
  };
}

const HOME_ALL = HOME_STEPS.map((s) => s.id);

describe('Flight Training lesson 2, flown by the book', () => {
  const landedSafely = (f: HomeFlight, what: string) => {
    expect(f.reached, `${what}: ${f.steps.join(' > ')} | ${f.advisories.join(', ')}`).toBe('home');
    expect(f.landed, what).toBe(true);
    expect(f.crashed, what).toBe(false);
    expect(f.chute, what).toBe('open');
  };

  it('a quick student comes home through every step in order', { timeout: 60_000 }, () => {
    const f = flyHome({ delay: 10, warp: 8, airWarp: 3 });
    landedSafely(f, 'quick');
    expect(f.steps).toEqual(HOME_ALL);
    expect(f.advisories.filter((a) => a !== 'cut-now')).toEqual([]);
  });

  it('slow students, late on the cut and on the parachute, still come home', { timeout: 120_000 }, () => {
    for (const [delay, cutLate] of [
      [60, 60],
      [90, 300],
      [150, 900],
      // Five seconds to react to each line: the margin measured at the hardest landing sites.
      [300, 0],
      [300, 120],
    ]) {
      const f = flyHome({ delay, cutLate, warp: 6, airWarp: 3 });
      landedSafely(f, `delay ${delay}, cut ${cutLate} ticks late`);
    }
  });

  it('warp is back at 1x when the card calls for the parachute, however fast the student warped', { timeout: 60_000 }, () => {
    for (const cutLate of [0, 600]) {
      const f = flyHome({ delay: 20, cutLate, warp: 8, airWarp: 3 });
      expect(f.chuteCall?.warp, `cut ${cutLate} ticks late`).toBe(0);
      // Measured: the call comes 1.2 to 3.3 km above the ground, falling at 230 to 320 m/s.
      expect(f.chuteCall!.height).toBeGreaterThan(1_000);
    }
  });

  it('a student who cuts too early is sent back to lower the periapsis', { timeout: 60_000 }, () => {
    const f = flyHome({ delay: 20, cutAt: 55_000, warp: 6, airWarp: 3 });
    expect(f.advisories).toContain('lower');
    landedSafely(f, 'cut early');
  });

  it('re-entry does not depend on the SAS mode: hold, prograde and off come down too', { timeout: 120_000 }, () => {
    for (const sas of ['hold', 'prograde', 'off'] as const) landedSafely(flyHome({ delay: 20, warp: 6, airWarp: 3, sasAfterBurn: sas }), `SAS ${sas}`);
  });

  it('[Space] pressed all the way down cannot tear the parachute off', { timeout: 60_000 }, () => {
    const f = flyHome({ delay: 20, warp: 6, airWarp: 3, mashSpace: true });
    landedSafely(f, 'space masher');
    expect(f.chuteAt!.speed).toBeLessThan(400);
  });

  it('a student who never warps still lands (the long way)', { timeout: 120_000 }, () => {
    landedSafely(flyHome({ delay: 30, warp: 0, airWarp: 0 }), 'no warp');
  });
});
