import { describe, expect, it } from 'vitest';
import { loadFixture } from '../app/fixtures';
import type { SimEvent, VesselState, WorldState } from '../core/types';
import { NODE_BURN_REASON, NODE_WARP_REASON, WARP_REFUSED_PREFIX } from '../core/world';
import { PART_CATALOGUE } from '../data/parts';
import { HALDEN_SYSTEM } from '../data/system';
import {
  cueForEvent,
  inStableOrbit,
  VOICE_KEYS,
  VOICE_MAX_AGE,
  VOICE_SETTLE,
  type VoiceKey,
  VoiceQueue,
  VoiceWatch,
} from './voiceCues';

const sys = HALDEN_SYSTEM;
const cat = PART_CATALOGUE;

const manifest = import.meta.glob<{ lines: Record<string, string> }>('../../public/voice/lines.json', {
  eager: true,
  import: 'default',
});
const clips = import.meta.glob<string>('../../public/voice/*.mp3', { eager: true, query: '?raw', import: 'default' });

const activeOf = (s: WorldState): VesselState => s.vessels.find((v) => v.id === s.activeVesselId)!;
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));

describe('voice clips and manifest', () => {
  const lines = Object.values(manifest)[0]?.lines ?? {};

  it('has a line in lines.json for every key, and no stray lines', () => {
    expect(Object.keys(lines).sort()).toEqual([...VOICE_KEYS].sort());
  });

  it('has a non-empty clip for every key', () => {
    for (const key of VOICE_KEYS) {
      const clip = clips[`../../public/voice/${key}.mp3`];
      expect(clip, key).toBeDefined();
      expect(clip.length, key).toBeGreaterThan(1000);
    }
  });

  it('has a sphere-of-influence line for every body in the system', () => {
    for (const id of Object.keys(sys.bodies)) expect(VOICE_KEYS as readonly string[]).toContain(`soi-${id}`);
  });
});

describe('cueForEvent', () => {
  const pad = loadFixture('pad', sys, cat);
  const id = pad.activeVesselId!;
  const ut = 0;

  it('announces the player vessel only', () => {
    const e: SimEvent = { type: 'staged', ut, vesselId: id, stage: 0 };
    expect(cueForEvent(e, true, pad)).toBe('stage');
    expect(cueForEvent(e, false, pad)).toBeNull();
    expect(cueForEvent({ type: 'vesselSplit', ut, vesselId: id, newVesselId: 'v9' }, true, pad)).toBe('separation');
    expect(cueForEvent({ type: 'engineFlameout', ut, vesselId: id, partId: 'p' }, true, pad)).toBe('flameout');
    expect(cueForEvent({ type: 'landed', ut, vesselId: id, bodyId: 'brindle', speed: 3 }, true, pad)).toBe('landed');
    expect(cueForEvent({ type: 'crashed', ut, vesselId: id, bodyId: 'brindle', speed: 90 }, true, pad)).toBe('crash');
    expect(cueForEvent({ type: 'crashed', ut, vesselId: 'v7', bodyId: 'brindle', speed: 90 }, false, pad)).toBeNull();
  });

  it('calls a liftoff only when an engine is burning', () => {
    const e: SimEvent = { type: 'situationChanged', ut, vesselId: id, from: 'landed', to: 'flight' };
    expect(cueForEvent(e, true, pad)).toBeNull();
    const burning = clone(pad);
    activeOf(burning).parts[activeOf(burning).parts.length - 1].burning = true;
    expect(cueForEvent(e, true, burning)).toBe('liftoff');
  });

  it('names the body entered, with a generic line for an unknown one', () => {
    expect(cueForEvent({ type: 'soiChanged', ut, vesselId: id, from: 'brindle', to: 'pip' }, true, pad)).toBe('soi-pip');
    expect(cueForEvent({ type: 'soiChanged', ut, vesselId: id, from: 'brindle', to: 'nowhere' }, true, pad)).toBe('soi');
  });

  it('keeps quiet about warp the player chose, and speaks for forced drops and refusals', () => {
    const warp = (reason: string): SimEvent => ({ type: 'warpChanged', ut, warpIndex: 0, reason });
    expect(cueForEvent(warp('player'), false, pad)).toBeNull();
    expect(cueForEvent(warp('manual control'), false, pad)).toBeNull();
    expect(cueForEvent(warp(`${WARP_REFUSED_PREFIX}in atmosphere`), false, pad)).toBe('warp-refused');
    expect(cueForEvent(warp(NODE_WARP_REASON), false, pad)).toBe('warp-node');
    expect(cueForEvent(warp(NODE_BURN_REASON), false, pad)).toBe('warp-node');
    expect(cueForEvent(warp('manoeuvre node ahead'), false, pad)).toBe('warp-node');
    expect(cueForEvent(warp('atmosphere entry'), false, pad)).toBe('warp-reduced');
  });
});

describe('VoiceWatch', () => {
  it('says nothing on the first frame of a vessel, even one already in orbit', () => {
    const s = loadFixture('orbit', sys, cat);
    const v = activeOf(s);
    const body = sys.bodies[v.parentBodyId];
    expect(inStableOrbit(v, body, false)).toBe(true);
    const w = new VoiceWatch();
    expect(w.frame(v, body, cat)).toEqual([]);
    expect(w.frame(v, body, cat)).toEqual([]);
  });

  it('only takes note after a reset (quickload in place)', () => {
    const s = loadFixture('orbit', sys, cat);
    const v = activeOf(s);
    const body = sys.bodies[v.parentBodyId];
    v.sasMode = 'off';
    const w = new VoiceWatch();
    w.frame(v, body, cat);
    v.sasMode = 'hold';
    w.reset();
    expect(w.frame(v, body, cat)).toEqual([]);
  });

  it('hears SAS mode changes on the same vessel', () => {
    const s = loadFixture('orbit', sys, cat);
    const v = activeOf(s);
    const body = sys.bodies[v.parentBodyId];
    v.sasMode = 'off';
    const w = new VoiceWatch();
    w.frame(v, body, cat);
    v.sasMode = 'prograde';
    expect(w.frame(v, body, cat)).toEqual(['sas-prograde']);
    expect(w.frame(v, body, cat)).toEqual([]);
    v.sasMode = 'off';
    expect(w.frame(v, body, cat)).toEqual(['sas-off']);
  });

  it('announces orbit when the periapsis rises out of the atmosphere, once', () => {
    const s = loadFixture('orbit', sys, cat);
    const v = activeOf(s);
    const body = sys.bodies[v.parentBodyId];
    const w = new VoiceWatch();
    const fast = { ...v.vel };
    v.vel = { x: v.vel.x * 0.9, y: v.vel.y * 0.9 }; // periapsis deep in the atmosphere
    expect(inStableOrbit(v, body, false)).toBe(false);
    w.frame(v, body, cat);
    v.vel = fast;
    expect(w.frame(v, body, cat)).toEqual(['orbit']);
    expect(w.frame(v, body, cat)).toEqual([]);
  });

  it('announces a parachute opening', () => {
    const s = loadFixture('pad', sys, cat);
    const v = activeOf(s);
    const body = sys.bodies[v.parentBodyId];
    const chute = v.parts.find((p) => cat[p.defId]?.parachute)!;
    expect(chute).toBeDefined();
    const w = new VoiceWatch();
    w.frame(v, body, cat);
    chute.active = true;
    chute.deploy = 0.1;
    expect(w.frame(v, body, cat)).toEqual([]);
    chute.deploy = 0.5;
    expect(w.frame(v, body, cat)).toEqual(['chute']);
    expect(w.frame(v, body, cat)).toEqual([]);
  });
});

describe('VoiceQueue', () => {
  const drain = (q: VoiceQueue, now: number): VoiceKey[] => {
    q.update(now);
    const out: VoiceKey[] = [];
    for (let k = q.take(now); k; k = q.take(now)) out.push(k);
    return out;
  };

  it('keeps only the most important of cues that arrive together', () => {
    const q = new VoiceQueue();
    q.push('stage', 0);
    q.push('separation', 0.05);
    q.push('liftoff', 0.1);
    q.update(0.1);
    expect(q.take(0.1)).toBeNull(); // still settling
    expect(drain(q, VOICE_SETTLE + 0.01)).toEqual(['liftoff']);
  });

  it('says the more important waiting line first, and drops lines that went stale', () => {
    const q = new VoiceQueue();
    q.push('stage', 0);
    q.update(1);
    q.push('flameout', 1.5);
    q.update(2);
    expect(q.pending()).toEqual(['flameout', 'stage']);
    expect(q.take(2)).toBe('flameout');
    expect(q.take(2 + VOICE_MAX_AGE + 1)).toBeNull(); // the stage line waited too long
  });

  it('does not repeat a line inside its cooldown', () => {
    const q = new VoiceQueue();
    q.push('landed', 0);
    expect(drain(q, 1)).toEqual(['landed']);
    q.push('landed', 2);
    expect(drain(q, 3)).toEqual([]);
    q.push('landed', 20);
    expect(drain(q, 21)).toEqual(['landed']);
  });

  it('replaces a waiting SAS line with the newer mode', () => {
    const q = new VoiceQueue();
    q.push('liftoff', 0);
    q.update(0.5);
    expect(q.take(0.5)).toBe('liftoff'); // being said
    q.push('sas-hold', 1);
    q.update(1.4);
    q.push('sas-prograde', 1.5);
    q.update(1.9);
    q.push('sas-retrograde', 2);
    q.update(2.4);
    expect(q.pending()).toEqual(['sas-retrograde']);
  });

  it('lets a crash clear the queue and cut in', () => {
    const q = new VoiceQueue();
    q.push('sas-hold', 0);
    q.update(1);
    q.push('crash', 1.1);
    q.update(2);
    expect(q.interrupt).toBe(true);
    expect(q.take(2)).toBe('crash');
    expect(q.take(2)).toBeNull();
  });
});
