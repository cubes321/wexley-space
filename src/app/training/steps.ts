import type { ControlInput, SasMode } from '../../core/types';

/**
 * Flight Training: a guided first flight, outside any programme. The player is talked through
 * flying the reference rocket "Intern One" from the pad to a stable orbit, one step at a time,
 * by the Learning & Development training officer (voice clips in `public/voice/training/`).
 *
 * Pure logic, no audio and no DOM. Each frame the app gathers `TrainingFacts` from the world
 * (`facts.ts`) and calls `stepTraining`; the card and the voice follow `TrainingState`.
 *
 * - Steps run in order. A 'read' step waits for the Continue button; a 'do' or 'watch' step is
 *   finished by the world (`done`), so a player who is ahead of the instructions skips through.
 * - Advisories are corrections that come and go on top of the step (wrong way, stage now, falling
 *   back). Each is spoken at most once per step; its text shows while it holds.
 * - The procedure is the one the scripted-flight autopilot proves (`app/autopilot.ts`): SAS hold,
 *   full throttle, stage, a small lean east at 50 m/s, then SAS prograde for the gravity turn;
 *   cut the engine at the target apoapsis, coast, and burn prograde at the top. The numbers below
 *   feed both the card text and the step tests, so they cannot drift apart.
 */

/** Surface speed (m/s) at which the lean east starts. */
export const KICK_SPEED = 120;
/** The lean the card asks for (degrees from vertical, towards the east). */
export const KICK_TARGET_DEG = 15;
/** A lean this far east (rad) counts as done. */
export const KICK_MIN = 0.26;
/**
 * A flight path this far east of vertical (rad) before SAS holds prograde is turning too far:
 * the turn would end up too flat. (The flight path, unlike the nose, does not overshoot: a held
 * key swings the nose to about twice the release angle before SAS brings it back.)
 */
export const TURN_TOO_FAR = 0.45;
/**
 * The lean limiter (rad): during the lean, [A] stops turning the nose once it is this far east.
 * A held key turns the nose faster and faster, so a player who lets go when they hear "let go"
 * rather than when they see 15 degrees would otherwise lean far too far. With the limiter the
 * lean ends between the release angle and this, which is inside the band that reaches orbit.
 */
export const LEAN_LIMIT = 0.42;
/** Leaning this far west (rad) is the wrong way. */
export const KICK_WEST = -0.07;
/**
 * Prograde is asked for once the flight path has come this fraction of the way to the nose. The
 * flight path when SAS goes to prograde decides the whole gravity turn. Leaning at 120 m/s rather
 * than the autopilot's 50 makes that forgiving: Intern One reaches orbit from anything between
 * about 16 and 35 degrees there, where at 50 m/s only 5 to 10 degrees work, and a held key
 * overshoots by more than that.
 */
export const FOLLOW_FRACTION = 0.8;
/** ...or once it reaches this (rad), however far the nose went. */
export const FOLLOW_MAX = 0.35;
/** While still in the air, an apoapsis that drag has pulled this far (m) below the target is topped up. */
const TOP_UP_MARGIN = 6_000;
/** Altitude (m) after which the card explains the apoapsis. */
export const EXPLAIN_ALTITUDE = 12_000;
/** Cut the engine when the apoapsis reaches this (m above the datum). */
export const TARGET_APOAPSIS = 80_000;
/** An apoapsis this high (m) is good enough to coast to. */
export const MIN_APOAPSIS = 70_000;
/** Warp stops and the burn is announced this long (s) before apoapsis. */
export const PREPARE_LEAD = 45;
/** The burn starts this long (s) before apoapsis. */
export const BURN_LEAD = 10;
/** Cut the circularising burn once the periapsis passes this (m). */
export const TARGET_PERIAPSIS = 70_000;
/** A periapsis within this (m) of the current altitude has risen as far as this burn can take it. */
const PERIAPSIS_CEILING = 3_000;
/** Falling faster than this (m/s) short of orbit, below space, means the attempt has failed. */
const FALLING_SPEED = -30;

/** What the training looks at, gathered each frame by `trainingFacts`. */
export interface TrainingFacts {
  ut: number;
  /** The vessel being flown, or null when it has been lost. */
  vessel: TrainingVessel | null;
}

export interface TrainingVessel {
  situation: 'landed' | 'flight' | 'rails';
  /** Has it left the ground since the launch (or the last revert)? */
  flown: boolean;
  /** Altitude above the datum (m). */
  altitude: number;
  /** Speed relative to the surface (m/s). */
  airSpeed: number;
  /** Rate of climb (m/s). */
  verticalSpeed: number;
  /** Apoapsis altitude (m), null when escaping. */
  apoapsis: number | null;
  /** Periapsis altitude (m). */
  periapsis: number;
  /** Seconds to the next apoapsis (null when escaping). */
  timeToApoapsis: number | null;
  throttle: number;
  sasMode: SasMode;
  /** An engine is producing thrust. */
  thrusting: boolean;
  /** A later stage still has an engine to light. */
  engineToStage: boolean;
  /** Nose angle from the local vertical (rad), positive towards the east. */
  nose: number;
  /** Surface-relative flight path angle from the vertical (rad), positive east; 0 when slow. */
  flightPath: number;
  /** Rate of turn (rad/s), positive counter-clockwise (east, while climbing). */
  spin: number;
  /** On a stable orbit (periapsis clear of the atmosphere). */
  inOrbit: boolean;
  /** Top of the atmosphere (m). */
  spaceAltitude: number;
  warpIndex: number;
}

export type StepKind = 'read' | 'do' | 'watch' | 'end';

/** HUD panels a step points at (the card outlines them). */
export type HudTarget = 'telemetry' | 'staging' | 'instruments' | 'apsides';

export interface TrainingStep {
  id: string;
  kind: StepKind;
  title: string;
  /** Card text. `[Key]` is drawn as a key cap. */
  text: string;
  /** HUD panels to outline while this step is up. */
  highlight?: HudTarget[];
  /** The step is finished (for 'do' and 'watch'). Read steps finish on Continue, or once the rocket has flown. */
  done?: (v: TrainingVessel) => boolean;
  /** A live line under the text ("Nose: 6° east"). */
  readout?: (v: TrainingVessel) => string | null;
  /** Spoken lines that must not wait for the announcer to finish (time-critical). */
  urgent?: boolean;
  /** Entering this step brings time warp back to 1x (the app asks through the input). */
  stopWarp?: boolean;
}

export interface Advisory {
  id: string;
  text: string;
  urgent?: boolean;
  /** Holds now? `step` is the current step's id. */
  when: (step: string, v: TrainingVessel | null) => boolean;
}

const deg = (rad: number) => Math.round((rad * 180) / Math.PI);
const km = (m: number) => `${(m / 1000).toFixed(1)} km`;
const lean = (rad: number) => (Math.abs(deg(rad)) < 1 ? 'vertical' : `${Math.abs(deg(rad))}° ${rad > 0 ? 'east' : 'west'}`);
const clock = (s: number) => {
  const t = Math.max(0, Math.round(s));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
};
const apText = (v: TrainingVessel) => (v.apoapsis === null ? 'escaping' : km(v.apoapsis));

/** Every step, in flight order. */
export const TRAINING_STEPS: TrainingStep[] = [
  {
    id: 'welcome',
    kind: 'read',
    title: 'Welcome to Flight Training',
    text: 'This is Intern One, the reference rocket, on the pad. Today’s objective: a stable orbit around Brindle. Nothing here is saved or charged. Take each step when you are ready; the instructions wait for you.',
  },
  {
    id: 'instruments',
    kind: 'read',
    title: 'Your instruments',
    text: 'Top left, Telemetry: altitude, speed, and the apoapsis and periapsis, the highest and lowest points of your path. Right, Staging: what [Space] fires next, and the propellant left. Bottom, the throttle and the attitude dial, with the SAS mode underneath.',
    highlight: ['telemetry', 'staging', 'instruments'],
  },
  {
    id: 'sas',
    kind: 'do',
    title: 'Stability assist',
    text: 'Press [T] once to set SAS to Hold. It keeps the nose wherever you leave it.',
    highlight: ['instruments'],
    done: (v) => v.sasMode !== 'off' || v.flown,
    readout: (v) => `SAS: ${v.sasMode === 'off' ? 'off' : v.sasMode}`,
  },
  {
    id: 'throttle',
    kind: 'do',
    title: 'Throttle up',
    text: 'Press [Z] for full throttle. Nothing happens yet: the engine is not lit.',
    highlight: ['instruments'],
    done: (v) => v.throttle >= 0.95 || v.flown,
    readout: (v) => `Throttle: ${Math.round(v.throttle * 100)}%`,
  },
  {
    id: 'launch',
    kind: 'do',
    title: 'Launch',
    text: 'Press [Space] to fire stage 1: it lights the engine and releases the pad. Shortly after liftoff you will lean the rocket east, so keep a finger near [A].',
    highlight: ['staging'],
    done: (v) => v.flown,
  },
  {
    id: 'climb',
    kind: 'watch',
    title: 'Straight up',
    text: `Climb straight up for now. At ${KICK_SPEED} m/s you will hold [A] to lean east, and let go at about ${KICK_TARGET_DEG}°.`,
    done: (v) => v.airSpeed >= KICK_SPEED,
    readout: (v) => `Surface speed: ${Math.round(v.airSpeed)} m/s`,
  },
  {
    id: 'kick',
    kind: 'do',
    title: 'Lean east',
    text: `Hold [A] now to tip the nose east, to the left. Let go at about ${KICK_TARGET_DEG}°: it swings a little further, then SAS settles it. (For this lesson a limiter stops the lean at ${Math.round((LEAN_LIMIT * 180) / Math.PI)}°.)`,
    urgent: true,
    highlight: ['instruments'],
    done: (v) => v.nose >= KICK_MIN,
    readout: (v) => `Nose: ${lean(v.nose)} (aim for ${KICK_TARGET_DEG}° east)`,
  },
  {
    id: 'settle',
    kind: 'watch',
    title: 'Hold it there',
    text: 'Let go. Leave the controls alone while the flight path catches up with the nose.',
    urgent: true,
    done: (v) => v.flightPath >= Math.min(FOLLOW_FRACTION * v.nose, FOLLOW_MAX) || v.sasMode === 'prograde',
    readout: (v) => `Nose: ${lean(v.nose)} · flight path: ${lean(v.flightPath)}`,
  },
  {
    id: 'prograde',
    kind: 'do',
    title: 'Hold prograde',
    text: 'Press [T] once more: SAS switches to Prograde and points along your direction of travel. Gravity bends the path towards the east, and the rocket follows it on its own.',
    highlight: ['instruments'],
    done: (v) => v.sasMode === 'prograde',
    readout: (v) => `SAS: ${v.sasMode}`,
  },
  {
    id: 'ascent',
    kind: 'watch',
    title: 'Hands off',
    text: 'The rocket is turning itself. When stage 1 runs dry, press [Space] to drop it and light stage 2. Not before.',
    highlight: ['staging'],
    done: (v) => v.altitude >= EXPLAIN_ALTITUDE || !v.engineToStage,
    readout: (v) => `Altitude: ${km(v.altitude)}`,
  },
  {
    id: 'apoapsis',
    kind: 'watch',
    title: 'Watch the apoapsis',
    text: `Apoapsis is the top of your current arc. We need ${TARGET_APOAPSIS / 1000} km. Once stage 2 is lit it climbs very quickly, so be ready to cut the engine with [X] the moment it reads ${TARGET_APOAPSIS / 1000} km.`,
    highlight: ['apsides', 'staging'],
    done: (v) => !v.engineToStage || (v.apoapsis ?? Infinity) >= TARGET_APOAPSIS,
    readout: (v) => `Apoapsis: ${apText(v)}`,
  },
  {
    id: 'cutoff',
    kind: 'do',
    title: `Cut at ${TARGET_APOAPSIS / 1000} km`,
    text: `Press [X] to cut the engine as soon as the apoapsis reads ${TARGET_APOAPSIS / 1000} km.`,
    highlight: ['apsides'],
    urgent: true,
    done: (v) => v.throttle < 0.05 && (v.apoapsis ?? Infinity) >= MIN_APOAPSIS,
    readout: (v) => `Apoapsis: ${apText(v)} → ${TARGET_APOAPSIS / 1000} km`,
  },
  {
    id: 'coast',
    kind: 'watch',
    title: 'Coasting',
    text: `Engine off. We coast up to the apoapsis, a couple of minutes away; SAS keeps holding prograde. Once we are out of the atmosphere, above 64 km, you may speed up time.`,
    done: (v) => v.altitude >= v.spaceAltitude || nearApoapsis(v, PREPARE_LEAD),
    readout: (v) => `Altitude: ${km(v.altitude)} · apoapsis in ${v.timeToApoapsis === null ? '—' : clock(v.timeToApoapsis)}`,
  },
  {
    id: 'warp',
    kind: 'watch',
    title: 'Time warp',
    text: 'We are in space. Press [.] to speed up time and [,] to slow it down. Warp stops by itself when it is time to burn.',
    done: (v) => nearApoapsis(v, PREPARE_LEAD),
    readout: (v) => `Apoapsis in ${v.timeToApoapsis === null ? '—' : clock(v.timeToApoapsis)}`,
  },
  {
    id: 'prepare',
    kind: 'watch',
    title: 'Approaching apoapsis',
    text: 'At the top we burn prograde. That adds sideways speed and lifts the periapsis, the low side of the orbit, out of the atmosphere. Stand by.',
    highlight: ['apsides'],
    stopWarp: true,
    done: (v) => nearApoapsis(v, BURN_LEAD),
    readout: (v) => `Burn in ${v.timeToApoapsis === null ? '—' : clock(Math.max(0, v.timeToApoapsis - BURN_LEAD))}`,
  },
  {
    id: 'burn',
    kind: 'do',
    title: 'Burn',
    text: 'Press [Z]: full throttle.',
    urgent: true,
    stopWarp: true,
    done: (v) => v.throttle >= 0.5 || v.inOrbit,
  },
  {
    id: 'circularise',
    kind: 'do',
    title: 'Raise the periapsis',
    text: `Keep burning and watch the periapsis climb. Press [X] once it passes ${TARGET_PERIAPSIS / 1000} km, or as soon as it stops rising.`,
    highlight: ['apsides'],
    done: (v) => v.inOrbit && v.throttle < 0.05,
    readout: (v) => `Periapsis: ${v.periapsis < -100_000 ? 'underground' : km(v.periapsis)} → ${TARGET_PERIAPSIS / 1000} km`,
  },
  {
    id: 'orbit',
    kind: 'end',
    title: 'Orbit achieved',
    text: 'Intern One is in a stable orbit of Brindle. Press [M] to see it on the map. That concludes Flight Training: you are cleared for Career and Sandbox.',
  },
];

/** Within `lead` seconds of the apoapsis, or already past it (descending). */
function nearApoapsis(v: TrainingVessel, lead: number): boolean {
  if (v.verticalSpeed < 0 && v.altitude > 20_000) return true;
  return v.timeToApoapsis !== null && v.timeToApoapsis <= lead;
}

const index = (id: string) => TRAINING_STEPS.findIndex((s) => s.id === id);
const between = (step: string, from: string, to: string) => index(step) >= index(from) && index(step) <= index(to);

/** Corrections, most important first. Only the first that holds is shown. */
export const ADVISORIES: Advisory[] = [
  {
    id: 'lost',
    text: 'The vehicle has been lost. Restart the training and we will go again.',
    when: (step, v) => v === null && index(step) >= index('launch'),
  },
  {
    id: 'falling',
    text: 'We are coming back down, so this attempt will not reach orbit. Restart the training to try again.',
    when: (step, v) => !!v && v.flown && !v.inOrbit && v.situation !== 'landed' && v.verticalSpeed < FALLING_SPEED && v.altitude < v.spaceAltitude - 4_000 && !between(step, 'welcome', 'climb'),
  },
  {
    id: 'stage-now',
    text: 'That stage is empty. Press [Space] to drop it and light the next one.',
    urgent: true,
    when: (step, v) => !!v && v.flown && !v.inOrbit && !v.thrusting && v.throttle > 0 && v.engineToStage && index(step) > index('launch'),
  },
  {
    id: 'need-hold',
    text: 'For the lean, SAS must be on Hold. Press [T] until it reads Hold.',
    when: (step, v) => !!v && (step === 'kick' || step === 'settle') && v.sasMode !== 'hold' && v.sasMode !== 'prograde',
  },
  {
    id: 'need-hold-prograde',
    text: 'SAS is on Prograde too early: the rocket points straight up again. Press [T] until it reads Hold, lean east with [A], then come back to Prograde.',
    when: (step, v) => !!v && step === 'kick' && v.sasMode === 'prograde',
  },
  {
    id: 'west',
    text: 'That is west. Lean the other way: east, to the left, with [A].',
    when: (step, v) => !!v && (step === 'kick' || step === 'settle') && v.nose < KICK_WEST,
  },
  {
    id: 'too-far',
    text: 'We are turning too far east. Press [T] now, until SAS reads Prograde, to stop the turn growing.',
    urgent: true,
    when: (step, v) => !!v && between(step, 'kick', 'prograde') && v.sasMode !== 'prograde' && v.flightPath > TURN_TOO_FAR,
  },
  {
    id: 'throttle-up',
    text: 'The engine is throttled down. Press [Z] for full throttle: we still need height.',
    when: (step, v) => !!v && v.flown && between(step, 'climb', 'cutoff') && v.throttle < 0.05 && (v.apoapsis ?? Infinity) < MIN_APOAPSIS,
  },
  {
    id: 'cut-now',
    text: 'Cut the engine now: [X].',
    urgent: true,
    when: (step, v) => !!v && between(step, 'apoapsis', 'coast') && v.throttle > 0.05 && (v.apoapsis ?? Infinity) >= TARGET_APOAPSIS,
  },
  {
    id: 'top-up',
    text: `Air drag is pulling the apoapsis down. Press [Z] to top it back up to ${TARGET_APOAPSIS / 1000} km, then [X].`,
    when: (step, v) => !!v && step === 'coast' && v.altitude < v.spaceAltitude && v.throttle < 0.05 && (v.apoapsis ?? Infinity) < TARGET_APOAPSIS - TOP_UP_MARGIN,
  },
  {
    id: 'need-prograde',
    text: 'Point prograde for the burn: press [T] until SAS reads Prograde.',
    when: (step, v) => !!v && between(step, 'prepare', 'circularise') && v.sasMode !== 'prograde',
  },
  {
    id: 'keep-burning',
    text: 'Not yet: the periapsis is still inside the atmosphere. Press [Z] and keep burning.',
    when: (step, v) => !!v && step === 'circularise' && !v.inOrbit && v.throttle < 0.05,
  },
  {
    id: 'cut-orbit',
    text: 'That is orbit. Cut the engine: [X].',
    urgent: true,
    // The periapsis cannot rise above the height of the burn: once it is close, that is the orbit.
    when: (step, v) => !!v && step === 'circularise' && v.inOrbit && v.throttle > 0.05 && (v.periapsis >= TARGET_PERIAPSIS || v.periapsis >= v.altitude - PERIAPSIS_CEILING),
  },
];

/** The voice line keys: one per step and per advisory (clips in `public/voice/training/<key>.mp3`). */
export const TRAINING_VOICE_KEYS: string[] = [...TRAINING_STEPS.map((s) => s.id), ...ADVISORIES.map((a) => a.id)];

/** What the instructor should be saying: `seq` changes whenever a new line is due (or Repeat). */
export interface TrainingCue {
  key: string;
  seq: number;
  urgent: boolean;
}

export interface TrainingState {
  /** Index into TRAINING_STEPS. */
  step: number;
  /** The advisory showing, or null. */
  advisory: string | null;
  /** Advisories already spoken during this step. */
  voiced: string[];
  /** The last line asked for. */
  cue: TrainingCue;
  /** Universal time last seen: going backwards means a revert. */
  lastUt: number;
}

export const stepById = (id: string): TrainingStep | undefined => TRAINING_STEPS.find((s) => s.id === id);
export const advisoryById = (id: string | null): Advisory | undefined => (id ? ADVISORIES.find((a) => a.id === id) : undefined);
export const currentStep = (t: TrainingState): TrainingStep => TRAINING_STEPS[t.step];

/** The first step after the reading: where a restart puts you. */
export const FIRST_ACTION = index('sas');

export function newTraining(): TrainingState {
  return { step: 0, advisory: null, voiced: [], cue: { key: TRAINING_STEPS[0].id, seq: 1, urgent: false }, lastUt: -Infinity };
}

function goTo(t: TrainingState, step: number): void {
  t.step = step;
  t.voiced = [];
  t.advisory = null;
  const s = TRAINING_STEPS[step];
  t.cue = { key: s.id, seq: t.cue.seq + 1, urgent: !!s.urgent };
}

/**
 * Advance with this frame's facts. Changes `t`; returns true when the step or the advisory
 * changed (the card should redraw). A revert to the pad (the clock went backwards and the rocket
 * has not flown) goes back to the first action step.
 */
export function stepTraining(t: TrainingState, f: TrainingFacts): boolean {
  const before = `${t.step}|${t.advisory}`;
  const v = f.vessel;
  if (f.ut < t.lastUt && v && !v.flown && t.step > FIRST_ACTION) goTo(t, FIRST_ACTION);
  t.lastUt = f.ut;

  // Skip every step the player has already got past (reading stops once the rocket has flown).
  if (v) {
    for (;;) {
      const s = currentStep(t);
      if (s.kind === 'end') break;
      const finished = s.kind === 'read' ? v.flown : !!s.done?.(v);
      if (!finished) break;
      goTo(t, t.step + 1);
    }
  }

  const step = currentStep(t).id;
  const adv = step === 'orbit' ? undefined : ADVISORIES.find((a) => a.when(step, v));
  const id = adv?.id ?? null;
  if (id !== t.advisory) {
    t.advisory = id;
    if (adv && !t.voiced.includes(adv.id)) {
      t.voiced.push(adv.id);
      t.cue = { key: adv.id, seq: t.cue.seq + 1, urgent: !!adv.urgent };
    }
  }
  return `${t.step}|${t.advisory}` !== before;
}

/** The Continue button on a read step. */
export function continueTraining(t: TrainingState): void {
  if (currentStep(t).kind === 'read') goTo(t, t.step + 1);
}

/** Say the current line again (the step's, or the advisory's while one is up). */
export function repeatLine(t: TrainingState): void {
  const adv = advisoryById(t.advisory);
  const s = currentStep(t);
  t.cue = { key: adv?.id ?? s.id, seq: t.cue.seq + 1, urgent: false };
}

/** Back to the first action step (after "Restart training"). */
export function restartTraining(t: TrainingState): void {
  goTo(t, FIRST_ACTION);
  t.lastUt = -Infinity;
}

/** Steps during which the lean limiter works (until SAS holds prograde). */
const LIMITED = new Set(['kick', 'settle', 'prograde']);

/**
 * What Flight Training does to the player's controls, applied to every tick's input by the app
 * (and by the scripted student): time warp comes down to 1x on the steps that ask for it, and
 * during the lean [A] stops turning the nose past `LEAN_LIMIT`. `nose`: the nose angle from the
 * vertical (rad, positive east).
 */
export function trainingControls(step: TrainingStep, nose: number, sasMode: SasMode, warpIndex: number, input: ControlInput): ControlInput {
  let out = input;
  if (step.stopWarp && warpIndex > 0) out = { ...out, warpStep: -1 };
  if (LIMITED.has(step.id) && sasMode !== 'prograde' && out.rotate > 0 && nose >= LEAN_LIMIT) out = { ...out, rotate: 0 };
  return out;
}
