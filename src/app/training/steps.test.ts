import { describe, expect, it } from 'vitest';
import { NEUTRAL_INPUT } from '../../core/types';
import {
  ADVISORIES,
  CHUTE_FRACTION,
  CHUTE_READY_HEIGHT,
  continueTraining,
  currentStep,
  FIRST_ACTION,
  KICK_SPEED,
  LESSONS,
  newTraining,
  repeatLine,
  restartTraining,
  stepTraining,
  TRAINING_STEPS,
  TRAINING_VOICE_KEYS,
  trainingControls,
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
      heightAboveGround: 0,
      retroError: Math.PI,
      chute: 'none',
      chuteSafeSpeed: Infinity,
      timeToAtmosphere: null,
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

  it('step and advisory ids are unique within a lesson; one shared between lessons says the same words', () => {
    expect(new Set(TRAINING_STEPS.map((s) => s.id).concat(ADVISORIES.map((a) => a.id))).size).toBe(TRAINING_STEPS.length + ADVISORIES.length);
    const words = new Map<string, string>();
    for (const l of LESSONS) {
      const ids = [...l.steps.map((s) => s.id), ...l.advisories.map((a) => a.id)];
      expect(new Set(ids).size, `lesson ${l.number}`).toBe(ids.length);
      for (const x of [...l.steps, ...l.advisories]) {
        if (words.has(x.id)) expect(x.text, `"${x.id}" in lesson ${l.number}`).toBe(words.get(x.id));
        words.set(x.id, x.text);
      }
    }
    expect(TRAINING_VOICE_KEYS.length).toBe(words.size);
  });
});

/** The lesson 2 upper stage in its 80 km orbit, SAS on prograde, engine off, parachute stowed. */
function inOrbit(over: Partial<TrainingVessel> = {}, ut = 600): TrainingFacts {
  return pad(
    {
      situation: 'rails',
      flown: true,
      altitude: 80_000,
      heightAboveGround: 79_000,
      airSpeed: 2_150,
      apoapsis: 80_000,
      periapsis: 80_000,
      sasMode: 'prograde',
      engineToStage: false,
      inOrbit: true,
      retroError: Math.PI,
      chute: 'stowed',
      chuteSafeSpeed: 400,
      ...over,
    },
    ut,
  );
}

describe('Flight Training lesson 2: coming home', () => {
  const lesson2 = () => {
    const t = newTraining(2);
    stepTraining(t, inOrbit());
    return t;
  };

  it('the reading waits for Continue even though the vehicle has flown; Restart comes back to Point retrograde', () => {
    const t = lesson2();
    for (let i = 1; i < 5; i++) stepTraining(t, inOrbit({}, 600 + i));
    expect(currentStep(t).id).toBe('home-welcome');
    continueTraining(t);
    stepTraining(t, inOrbit({}, 606));
    expect(currentStep(t).id).toBe('retrograde');
    stepTraining(t, inOrbit({ sasMode: 'retrograde', retroError: 2 }, 607));
    expect(currentStep(t).id).toBe('turn');
    restartTraining(t);
    expect(currentStep(t).id).toBe('retrograde');
    expect(t.cue.key).toBe('retrograde');
  });

  it('the turn finishes once the nose is round and still; throttling up early is caught', () => {
    const t = lesson2();
    continueTraining(t);
    stepTraining(t, inOrbit({ sasMode: 'retrograde', retroError: 1.5, spin: 0.2 }, 601));
    expect(currentStep(t).id).toBe('turn');
    stepTraining(t, inOrbit({ sasMode: 'retrograde', retroError: 1.0, spin: 0.2, throttle: 1 }, 602));
    expect(t.advisory).toBe('wait-turn');
    expect(t.cue).toMatchObject({ key: 'wait-turn', urgent: true });
    stepTraining(t, inOrbit({ sasMode: 'retrograde', retroError: 0.05, spin: 0.2 }, 603));
    expect(currentStep(t).id).toBe('turn');
    stepTraining(t, inOrbit({ sasMode: 'retrograde', retroError: 0.05, spin: 0.001 }, 604));
    expect(currentStep(t).id).toBe('deorbit');
  });

  it('the deorbit burn: cut now once the periapsis is low enough, lower again if cut too soon', () => {
    const t = lesson2();
    continueTraining(t);
    const round = { sasMode: 'retrograde' as const, retroError: 0.01 };
    stepTraining(t, inOrbit({ ...round, throttle: 1, situation: 'flight' }, 601));
    expect(currentStep(t).id).toBe('deorbit-cut');
    stepTraining(t, inOrbit({ ...round, throttle: 0, periapsis: 50_000, situation: 'flight' }, 602));
    expect(t.advisory).toBe('lower');
    stepTraining(t, inOrbit({ ...round, throttle: 1, periapsis: 20_000, situation: 'flight' }, 603));
    expect(t.advisory).toBe('cut-now');
    stepTraining(t, inOrbit({ ...round, throttle: 0, periapsis: 20_000, situation: 'flight', timeToAtmosphere: 300 }, 604));
    expect(currentStep(t).id).toBe('fall');
    expect(t.advisory).toBeNull();
  });

  it('down through the air to the parachute and the ground', () => {
    const t = lesson2();
    const falling = (over: Partial<TrainingVessel>, ut: number) => stepTraining(t, inOrbit({ sasMode: 'retrograde', retroError: 0.01, periapsis: 20_000, situation: 'flight', inOrbit: false, ...over }, ut));
    falling({ altitude: 60_000, heightAboveGround: 59_000, airSpeed: 2_150 }, 900);
    expect(currentStep(t).id).toBe('entry');
    falling({ altitude: 11_000, heightAboveGround: CHUTE_READY_HEIGHT - 1_000, airSpeed: 800 }, 1_200);
    expect(currentStep(t).id).toBe('chute-wait');
    expect(currentStep(t).stopWarp).toBe(true);
    falling({ altitude: 4_000, heightAboveGround: 3_000, airSpeed: 400 * CHUTE_FRACTION - 1 }, 1_220);
    expect(currentStep(t).id).toBe('chute');
    expect(t.cue).toMatchObject({ key: 'chute', urgent: true });
    falling({ altitude: 2_000, heightAboveGround: 1_000, airSpeed: 300 }, 1_230);
    expect(t.advisory).toBe('chute-now');
    falling({ altitude: 1_900, heightAboveGround: 900, airSpeed: 250, chute: 'open' }, 1_231);
    expect(currentStep(t).id).toBe('touchdown');
    falling({ altitude: 1_000, heightAboveGround: 0, airSpeed: 0, chute: 'open', situation: 'landed' }, 1_400);
    expect(currentStep(t).id).toBe('home');
    expect(currentStep(t).kind).toBe('end');
  });

  it('a parachute that is gone is reported; a lost vehicle too', () => {
    const t = lesson2();
    continueTraining(t);
    stepTraining(t, inOrbit({ chute: 'none', situation: 'flight', periapsis: 20_000, sasMode: 'retrograde', retroError: 0 }, 601));
    expect(t.advisory).toBe('chute-gone');
    stepTraining(t, { ut: 602, vessel: null });
    expect(t.advisory).toBe('lost');
  });
});

describe('Flight Training controls', () => {
  const step = LESSONS[1].steps[0];
  const input = { ...NEUTRAL_INPUT, stage: true };
  const facts = { nose: 0, sasMode: 'retrograde' as const, warpIndex: 0, chuteSafeSpeed: 400 };

  it('[Space] cannot open a parachute faster than it can take', () => {
    expect(trainingControls(step, { ...facts, airSpeed: 2_000 }, input).stage).toBe(false);
    expect(trainingControls(step, { ...facts, airSpeed: 400 * CHUTE_FRACTION }, input).stage).toBe(false);
    expect(trainingControls(step, { ...facts, airSpeed: 400 * CHUTE_FRACTION - 1 }, input).stage).toBe(true);
  });

  it('[Space] is untouched when the next stage has no parachute', () => {
    expect(trainingControls(step, { ...facts, airSpeed: 2_000, chuteSafeSpeed: Infinity }, input).stage).toBe(true);
  });

  it('a warp to is dropped on the steps that want 1x, and passed on elsewhere', () => {
    const stopping = LESSONS.flatMap((l) => l.steps).find((st) => st.stopWarp)!;
    const ask = { ...NEUTRAL_INPUT, warpTo: 'apoapsis' as const };
    expect(trainingControls(stopping, { ...facts, airSpeed: 0 }, ask).warpTo).toBeUndefined();
    expect(trainingControls(step, { ...facts, airSpeed: 0 }, ask).warpTo).toBe('apoapsis');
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
