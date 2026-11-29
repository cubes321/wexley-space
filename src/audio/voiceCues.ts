import { railsFloorAltitude } from '../core/flight/rails';
import type { BodyDef, PartCatalogue, SasMode, SimEvent, VesselState, WorldState } from '../core/types';
import { WARP_REFUSED_PREFIX, WARP_TO_ADJUST, WARP_TO_START_PREFIX } from '../core/world';
import { engineBurning } from '../ui/hud/events';
import { apsides } from '../ui/hud/hudData';

/**
 * When the flight announcer speaks: pure logic, no audio. `voice.ts` plays what this decides.
 *
 * The lines themselves (and the clips, `<key>.mp3`) are in `public/voice/lines.json`. Sim events
 * become cues through `cueForEvent`; SAS mode, parachute deploys and reaching orbit have no sim
 * event, so `VoiceWatch` finds them by comparing frames. `VoiceQueue` decides which cue is said:
 * cues that arrive together (staging fires `staged`, `vesselSplit` and a liftoff within a few
 * steps) settle for a moment and only the most important is kept; lines never overlap, a line
 * that has waited too long is dropped, and each line has a cooldown so bounces and repeated key
 * presses do not nag.
 */

const BODY_IDS = [
  'halden',
  'brindle',
  'pip',
  'cinder',
  'veil',
  'morrow',
  'ochre',
  'grist',
  'bombast',
  'tassel',
  'gavel',
  'bluster',
  'hush',
] as const;

export const VOICE_KEYS = [
  'liftoff',
  'stage',
  'separation',
  'flameout',
  'chute',
  'sas-off',
  'sas-hold',
  'sas-prograde',
  'sas-retrograde',
  'sas-node',
  'orbit',
  'soi',
  ...BODY_IDS.map((id) => `soi-${id}` as const),
  'landed',
  'crash',
  'warp-reduced',
  'warp-node',
  'warp-refused',
] as const;

export type VoiceKey = (typeof VOICE_KEYS)[number];

const KEY_SET: ReadonlySet<string> = new Set(VOICE_KEYS);
export const isVoiceKey = (k: string): k is VoiceKey => KEY_SET.has(k);

/** Higher wins when cues arrive together or wait in the queue. */
export function voicePriority(key: VoiceKey): number {
  if (key === 'crash') return 100;
  if (key === 'landed') return 90;
  if (key === 'liftoff') return 80;
  if (key === 'orbit') return 70;
  if (key === 'soi' || key.startsWith('soi-')) return 65;
  if (key === 'separation') return 60;
  if (key === 'flameout') return 55;
  if (key === 'chute') return 50;
  if (key === 'stage') return 40;
  if (key === 'warp-node') return 35;
  if (key.startsWith('sas-')) return 30;
  return 20; // other warp lines
}

/**
 * Lines that report a state where only the latest matters (SAS mode, warp): a newer one replaces
 * a waiting one of the same group, so cycling SAS quickly announces the mode it ends on.
 */
function voiceGroup(key: VoiceKey): string {
  if (key.startsWith('sas-')) return 'sas';
  if (key.startsWith('warp-')) return 'warp';
  return key;
}

/** Seconds before the same line may be said again. */
export function voiceCooldown(key: VoiceKey): number {
  if (key === 'landed') return 15; // bounces and settling re-emit `landed`
  if (key === 'warp-refused' || key === 'warp-reduced') return 10;
  if (key === 'flameout' || key === 'chute') return 6; // several engines or chutes at once
  if (key.startsWith('sas-')) return 1.5;
  return 3;
}

/** Wall-clock seconds cues are gathered before the most important of them is chosen. */
export const VOICE_SETTLE = 0.3;
/** A queued line older than this (s) is no longer news and is dropped. */
export const VOICE_MAX_AGE = 3;
/** Lines waiting behind the one being said. */
export const VOICE_MAX_QUEUE = 2;

/** Warp reasons the player caused themselves: nothing to announce. */
const QUIET_WARP_REASONS = new Set(['player', 'manual control']);

/**
 * The line for one sim event, or null. `mine`: the event concerns the vessel the player is
 * flying (or was, for a crash). `state` is the world after the step that produced the event; it
 * decides whether leaving the ground was a liftoff (an engine burning) or a bounce.
 */
export function cueForEvent(e: SimEvent, mine: boolean, state: WorldState): VoiceKey | null {
  switch (e.type) {
    case 'staged':
      return mine ? 'stage' : null;
    case 'vesselSplit':
      return mine ? 'separation' : null;
    case 'engineFlameout':
      return mine ? 'flameout' : null;
    case 'situationChanged':
      return mine && e.from === 'landed' && e.to === 'flight' && engineBurning(state, e.vesselId) ? 'liftoff' : null;
    case 'soiChanged': {
      if (!mine) return null;
      const k = `soi-${e.to}`;
      return isVoiceKey(k) ? k : 'soi';
    }
    case 'landed':
      return mine ? 'landed' : null;
    case 'crashed':
      return mine ? 'crash' : null;
    case 'warpChanged':
      if (QUIET_WARP_REASONS.has(e.reason) || e.reason === WARP_TO_ADJUST || e.reason.startsWith(WARP_TO_START_PREFIX)) return null;
      if (e.reason.startsWith(WARP_REFUSED_PREFIX)) return 'warp-refused';
      // NODE_WARP_REASON, NODE_BURN_REASON and the rails-warp 'manoeuvre node ahead'.
      if (e.reason.startsWith('manoeuvre node')) return 'warp-node';
      return 'warp-reduced';
    default:
      return null;
  }
}

/** Metres below the rails floor the periapsis must fall before "orbit" can be announced again. */
const ORBIT_HYSTERESIS = 1000;

/** Is the vessel on a bound orbit that clears the atmosphere and terrain? */
export function inStableOrbit(v: VesselState, body: BodyDef, wasInOrbit: boolean): boolean {
  if (v.situation === 'landed') return false;
  const { rAp, rPe } = apsides(body.mu, v.pos, v.vel);
  if (rAp === null) return false;
  const floor = railsFloorAltitude(body) - (wasInOrbit ? ORBIT_HYSTERESIS : 0);
  return rPe - body.radius > floor;
}

/**
 * Edge detection for the lines with no sim event: SAS mode changes, parachute deploys and
 * reaching orbit on the active vessel. Compares each frame with the last; whenever the active
 * vessel or its body changes it only takes note (so loading an orbit or switching vessels says
 * nothing).
 */
export class VoiceWatch {
  private vesselId = '';
  private bodyId = '';
  private sas: SasMode = 'off';
  private inOrbit = false;
  private readonly chutes = new Set<string>();

  /** Forget everything: the next frame only takes note (after a quickload, for example). */
  reset(): void {
    this.vesselId = '';
    this.bodyId = '';
  }

  frame(v: VesselState, body: BodyDef, catalogue: PartCatalogue): VoiceKey[] {
    const prime = v.id !== this.vesselId || body.id !== this.bodyId;
    const out: VoiceKey[] = [];
    if (prime) {
      this.vesselId = v.id;
      this.bodyId = body.id;
      this.chutes.clear();
    } else if (v.sasMode !== this.sas) {
      out.push(`sas-${v.sasMode}`);
    }
    this.sas = v.sasMode;

    let deployed = false;
    for (const p of v.parts) {
      if (!p.active || !catalogue[p.defId]?.parachute) continue;
      if ((p.deploy ?? 1) < 0.3 || this.chutes.has(p.id)) continue;
      this.chutes.add(p.id);
      deployed = true;
    }
    if (deployed && !prime) out.push('chute');

    const orbit = inStableOrbit(v, body, this.inOrbit);
    if (orbit && !this.inOrbit && !prime) out.push('orbit');
    this.inOrbit = orbit;
    return out;
  }
}

interface Queued {
  key: VoiceKey;
  at: number;
}

/**
 * Chooses what is said and when. Times are wall-clock seconds supplied by the caller.
 *
 * `push` cues as they happen; call `update(now)` every frame, then `take(now)` when nothing is
 * playing. `interrupt` is set when a crash is committed, so the player can cut off the current line.
 */
export class VoiceQueue {
  private window: { start: number; best: VoiceKey } | null = null;
  private queue: Queued[] = [];
  private readonly lastSaid = new Map<VoiceKey, number>();
  interrupt = false;

  push(key: VoiceKey, now: number): void {
    if (this.coolingDown(key, now)) return;
    if (!this.window) this.window = { start: now, best: key };
    else if (voicePriority(key) > voicePriority(this.window.best)) this.window.best = key;
  }

  update(now: number): void {
    if (!this.window || now - this.window.start < VOICE_SETTLE) return;
    const key = this.window.best;
    this.window = null;
    if (this.coolingDown(key, now)) return;
    if (key === 'crash') {
      this.queue = [];
      this.interrupt = true;
    }
    const group = voiceGroup(key);
    this.queue = this.queue.filter((q) => voiceGroup(q.key) !== group);
    this.queue.push({ key, at: now });
    this.queue.sort((a, b) => voicePriority(b.key) - voicePriority(a.key) || a.at - b.at);
    if (this.queue.length > VOICE_MAX_QUEUE) this.queue.length = VOICE_MAX_QUEUE;
  }

  take(now: number): VoiceKey | null {
    this.queue = this.queue.filter((q) => now - q.at <= VOICE_MAX_AGE);
    const next = this.queue.shift();
    if (!next) return null;
    this.lastSaid.set(next.key, now);
    return next.key;
  }

  /** Lines waiting (for the debug handle). */
  pending(): VoiceKey[] {
    return this.queue.map((q) => q.key);
  }

  clear(): void {
    this.window = null;
    this.queue = [];
    this.interrupt = false;
  }

  private coolingDown(key: VoiceKey, now: number): boolean {
    const t = this.lastSaid.get(key);
    return t !== undefined && now - t < voiceCooldown(key);
  }
}
