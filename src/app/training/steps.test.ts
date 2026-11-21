import { describe, expect, it } from 'vitest';
import {
  ADVISORIES,
  continueTraining,
  currentStep,
  FIRST_ACTION,
  KICK_SPEED,
  newTraining,
  repeatLine,
  restartTraining,
  stepTraining,
  TRAINING_STEPS,
  TRAINING_VOICE_KEYS,
  type TrainingFacts,
  type TrainingVessel,
} from './steps';

/** Intern One on the pad, SAS off, throttle at zero. */
function pad(over: Partial<TrainingVessel> = {}, ut = 0): TrainingFacts {
  return {
    ut,
    vessel: {
      situation: 'landed',
      flown: false,
      altitude: 1_322,
      airSpeed: 0,
      verticalSpeed: 0,
      apoapsis: 1_322,
      periapsis: -600_000,
      timeToApoapsis: 0,
      throttle: 0,
      sasMode: 'off',
      thrusting: false,
      engineToStage: true,
      nose: 0,
      flightPath: 0,
      spin: 0,
      inOrbit: false,
      spaceAltitude: 64_000,
      warpIndex: 0,
      ...over,
    },
  };
}

const flying = (over: Partial<TrainingVessel> = {}, ut = 10) => pad({ situation: 'flight', flown: true, throttle: 1, sasMode: 'hold', thrusting: true, airSpeed: 60, verticalSpeed: 60, ...over }, ut);

describe('Flight Training steps', () => {
  it('waits on the reading steps until Continue', () => {
    const t = newTraining();
    for (let i = 0; i < 5; i++) stepTraining(t, pad({}, i));
    expect(currentStep(t).id).toBe('welcome');
    continueTraining(t);
    stepTraining(t, pad({}, 6));
    expect(currentStep(t).id).toBe('instruments');
    continueTraining(t);
    stepTraining(t, pad({}, 7));
    expect(currentStep(t).id).toBe('sas');
  });

  it('skips what the player has already done, reading included once the rocket has flown', () => {
    const t = newTraining();
    stepTraining(t, flying({ airSpeed: 30 }));
    expect(currentStep(t).id).toBe('climb');
    stepTraining(t, flying({ airSpeed: KICK_SPEED + 1 }, 11));
    expect(currentStep(t).id).toBe('kick');
  });

  it('asks for a new line on every step change, and says each advisory once per step', () => {
    const t = newTraining();
    continueTraining(t);
    continueTraining(t);
    stepTraining(t, pad({}, 1));
    expect(t.cue.key).toBe('sas');
    const seq = t.cue.seq;
    stepTraining(t, pad({ sasMode: 'hold' }, 2));
    expect(currentStep(t).id).toBe('throttle');
    expect(t.cue).toMatchObject({ key: 'throttle', seq: seq + 1 });

    // Lean the wrong way during the kick: the advisory shows and is spoken; again later, only shown.
    const k = newTraining();
    stepTraining(k, flying({ airSpeed: KICK_SPEED + 5 }));
    expect(currentStep(k).id).toBe('kick');
    stepTraining(k, flying({ airSpeed: KICK_SPEED + 5, nose: -0.2 }, 11));
    expect(k.advisory).toBe('west');
    expect(k.cue.key).toBe('west');
    const after = k.cue.seq;
    stepTraining(k, flying({ airSpeed: KICK_SPEED + 5, nose: 0 }, 12));
    expect(k.advisory).toBeNull();
    stepTraining(k, flying({ airSpeed: KICK_SPEED + 5, nose: -0.2 }, 13));
    expect(k.advisory).toBe('west');
    expect(k.cue.seq).toBe(after);
  });

  it('prompts staging when the burning stage runs dry with an engine still to light', () => {
    const t = newTraining();
    stepTraining(t, flying({ altitude: 20_000, airSpeed: 1_000, sasMode: 'prograde', nose: 1, flightPath: 1, apoapsis: 30_000 }));
    expect(currentStep(t).id).toBe('apoapsis');
    stepTraining(t, flying({ altitude: 25_000, airSpeed: 1_100, sasMode: 'prograde', nose: 1, flightPath: 1, apoapsis: 50_000, thrusting: false }, 11));
    expect(t.advisory).toBe('stage-now');
    expect(t.cue).toMatchObject({ key: 'stage-now', urgent: true });
  });

  it('a revert to the pad goes back to the first control; Repeat says the line again', () => {
    const t = newTraining();
    stepTraining(t, flying({ airSpeed: 30 }, 50));
    expect(currentStep(t).id).toBe('climb');
    stepTraining(t, pad({}, 0));
    expect(t.step).toBe(FIRST_ACTION);
    const seq = t.cue.seq;
    repeatLine(t);
    expect(t.cue).toMatchObject({ key: 'sas', seq: seq + 1 });
    stepTraining(t, flying({ airSpeed: 30 }, 50));
    restartTraining(t);
    expect(currentStep(t).id).toBe('sas');
  });

  it('a lost vehicle shows the lost advisory and nothing else moves', () => {
    const t = newTraining();
    stepTraining(t, flying({ airSpeed: 30 }));
    stepTraining(t, { ut: 20, vessel: null });
    expect(currentStep(t).id).toBe('climb');
    expect(t.advisory).toBe('lost');
  });

  it('step and advisory ids are unique', () => {
    expect(new Set(TRAINING_VOICE_KEYS).size).toBe(TRAINING_STEPS.length + ADVISORIES.length);
  });
});

describe('Flight Training voice lines', () => {
  type Spec = { voice: string; lines: Record<string, string> };
  const spec = Object.values(import.meta.glob<Spec>('../../../public/voice/training/lines.json', { eager: true, import: 'default' }))[0];
  const announcer = Object.values(import.meta.glob<Spec>('../../../public/voice/lines.json', { eager: true, import: 'default' }))[0];
  const clips = Object.keys(import.meta.glob('../../../public/voice/training/*.mp3')).map((p) => p.replace(/^.*\//, '').replace(/\.mp3$/, ''));

  it('every step and advisory has a scripted line and a clip, and there are no strays', () => {
    expect(Object.keys(spec.lines).sort()).toEqual([...TRAINING_VOICE_KEYS].sort());
    expect(clips.sort()).toEqual([...TRAINING_VOICE_KEYS].sort());
  });

  it('is spoken by someone other than the announcer', () => {
    expect(spec.voice).not.toBe(announcer.voice);
  });
});
