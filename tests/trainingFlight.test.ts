import { describe, expect, it } from 'vitest';
import { loadFixture } from '../src/app/fixtures';
import { SimLoop } from '../src/app/loop';
import { trainingFacts } from '../src/app/training/facts';
import { continueTraining, currentStep, newTraining, trainingControls, stepTraining, TARGET_APOAPSIS, TARGET_PERIAPSIS, type TrainingState } from '../src/app/training/steps';
import type { ControlInput, World } from '../src/core/types';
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
    loop.tick(world, trainingControls(step, v.nose, v.sasMode, world.state.warpIndex, input));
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
