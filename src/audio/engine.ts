import { signal } from '@preact/signals';
import type { OneShot, SoundTargets, Voice } from './params';

/**
 * The WebAudio node graph. Everything is synthesised: noise buffers, oscillators, filters and
 * envelopes. No audio files.
 *
 *   continuous voices ─┐
 *                       ├─> gate (hard 0/1) ─> master (volume / mute) ─> destination
 *   one-shot bus ──────┘
 *
 * One AudioContext for the whole page, created lazily on the first user gesture (browsers keep a
 * context suspended until then) and kept across scene changes: scenes come and go (map, revert,
 * quickload) but browsers limit how many contexts a page may open. Without WebAudio (tests,
 * headless) nothing here is ever constructed.
 */

export type AudioStatus = 'unavailable' | 'locked' | 'suspended' | 'running';

/** Shown in the settings panel. */
export const audioStatus = signal<AudioStatus>(hasWebAudio() ? 'locked' : 'unavailable');

export function hasWebAudio(): boolean {
  return typeof globalThis !== 'undefined' && typeof (globalThis as { AudioContext?: unknown }).AudioContext === 'function';
}

/** Time constant (s) for continuous voice changes. */
const SMOOTH = 0.08;
/** Ramp time (s) for the gate and master: quick, and reaches exactly zero. */
const GATE_RAMP = 0.04;

interface VoiceNodes {
  filter: BiquadFilterNode;
  /** Unity gain that LFOs modulate (flutter), so modulation scales with the voice, never adds to it. */
  trem: GainNode;
  gain: GainNode;
  lastGain: number;
  lastCutoff: number;
}

export const VOICE_NAMES = ['engineAir', 'engineHull', 'booster', 'wind', 'reentry', 'hum'] as const;
export type VoiceName = (typeof VOICE_NAMES)[number];

/** Deterministic noise (a small LCG): the same buffers every run. */
function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export class AudioEngine {
  readonly ctx: AudioContext;
  readonly master: GainNode;
  readonly gate: GainNode;
  private readonly bus: GainNode;
  private readonly white: AudioBuffer;
  private readonly brown: AudioBuffer;
  private readonly crackle: AudioBuffer;
  readonly voices: Record<VoiceName, VoiceNodes>;
  private lastMaster = -1;
  private lastGate = -1;
  private sources: AudioScheduledSourceNode[] = [];
  /** Loop start (s) for buffers whose tail was cross-faded into their head. */
  private loopStarts = new Map<AudioBuffer, number>();

  constructor() {
    this.ctx = new AudioContext({ latencyHint: 'interactive' });
    const ctx = this.ctx;
    this.master = ctx.createGain();
    this.master.gain.value = 0;
    this.gate = ctx.createGain();
    this.gate.gain.value = 0;
    // A gentle compressor keeps explosions on top of a full-throttle roar from clipping.
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 4;
    comp.attack.value = 0.005;
    comp.release.value = 0.25;
    this.gate.connect(this.master).connect(comp).connect(ctx.destination);
    this.bus = ctx.createGain();
    this.bus.connect(this.gate);

    this.white = this.makeWhite(2.0, 1);
    this.brown = this.makeBrown(3.0, 2);
    this.crackle = this.makeCrackle(2.0, 3);

    this.voices = {
      engineAir: this.noiseVoice(this.brown, 'lowpass', 0.8),
      engineHull: this.noiseVoice(this.brown, 'lowpass', 1.2),
      booster: this.noiseVoice(this.crackle, 'bandpass', 0.7),
      wind: this.noiseVoice(this.white, 'bandpass', 0.9),
      reentry: this.noiseVoice(this.white, 'lowpass', 0.6),
      hum: this.humVoice(),
    };
    // Gusts: a slow LFO on the wind filter; a flutter on the air-borne engine roar.
    this.lfo(0.13, 180, this.voices.wind.filter.frequency);
    this.lfo(0.31, 90, this.voices.wind.filter.frequency);
    this.lfo(9.5, 0.12, this.voices.engineAir.trem.gain, 'triangle');
    this.lfo(5.3, 0.15, this.voices.reentry.trem.gain);
  }

  // --- Buffers -------------------------------------------------------------------------------

  private makeWhite(seconds: number, seed: number): AudioBuffer {
    const n = Math.floor(this.ctx.sampleRate * seconds);
    const buf = this.ctx.createBuffer(1, n, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    const r = lcg(seed);
    for (let i = 0; i < n; i++) d[i] = r() * 2 - 1;
    return buf;
  }

  /** Brown (integrated) noise: deep rumble. */
  private makeBrown(seconds: number, seed: number): AudioBuffer {
    const n = Math.floor(this.ctx.sampleRate * seconds);
    const buf = this.ctx.createBuffer(1, n, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    const r = lcg(seed);
    let last = 0;
    for (let i = 0; i < n; i++) {
      last = (last + 0.02 * (r() * 2 - 1)) / 1.02;
      d[i] = last * 3.5;
    }
    // Cross-fade the tail into the head: the last sample then matches d[fade - 1], so the loop
    // must restart at d[fade] (see `loopStartFor`), not at d[0], or it steps every lap.
    const fade = Math.min(2000, n >> 4);
    for (let i = 0; i < fade; i++) {
      const t = i / fade;
      d[n - fade + i] = d[n - fade + i] * (1 - t) + d[i] * t;
    }
    this.loopStarts.set(buf, fade / this.ctx.sampleRate);
    return buf;
  }

  /** Sparse random pops of varying size: the crackle of a solid motor. */
  private makeCrackle(seconds: number, seed: number): AudioBuffer {
    const n = Math.floor(this.ctx.sampleRate * seconds);
    const buf = this.ctx.createBuffer(1, n, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    const r = lcg(seed);
    let env = 0;
    for (let i = 0; i < n; i++) {
      if (r() < 0.0016) env = 0.4 + 0.6 * r();
      env *= 0.993;
      d[i] = (r() * 2 - 1) * env + (r() * 2 - 1) * 0.08;
    }
    return buf;
  }

  // --- Voices --------------------------------------------------------------------------------

  private loop(buffer: AudioBuffer, rate = 1): AudioBufferSourceNode {
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    const loopStart = this.loopStarts.get(buffer);
    if (loopStart !== undefined) {
      src.loopStart = loopStart;
      src.loopEnd = buffer.duration;
    }
    src.playbackRate.value = rate;
    // Start each loop at a different point so voices sharing a buffer do not phase together.
    src.start(0, (this.sources.length * 0.37) % buffer.duration);
    this.sources.push(src);
    return src;
  }

  private noiseVoice(buffer: AudioBuffer, type: BiquadFilterType, q: number): VoiceNodes {
    const filter = this.ctx.createBiquadFilter();
    filter.type = type;
    filter.Q.value = q;
    filter.frequency.value = 500;
    const trem = this.ctx.createGain();
    trem.gain.value = 1;
    const gain = this.ctx.createGain();
    gain.gain.value = 0;
    this.loop(buffer).connect(filter).connect(trem).connect(gain).connect(this.bus);
    return { filter, trem, gain, lastGain: 0, lastCutoff: 500 };
  }

  private humVoice(): VoiceNodes {
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 380;
    const gain = this.ctx.createGain();
    gain.gain.value = 0;
    const mix = this.ctx.createGain();
    mix.gain.value = 0.5;
    const tones: [OscillatorType, number, number][] = [
      ['sine', 58, 1],
      ['sine', 116.4, 0.45],
      ['triangle', 174.2, 0.18],
      ['sine', 233, 0.06],
    ];
    for (const [type, f, level] of tones) {
      const o = this.ctx.createOscillator();
      o.type = type;
      o.frequency.value = f;
      const g = this.ctx.createGain();
      g.gain.value = level;
      o.connect(g).connect(mix);
      o.start();
      this.sources.push(o);
    }
    const trem = this.ctx.createGain();
    trem.gain.value = 1;
    mix.connect(filter).connect(trem).connect(gain).connect(this.bus);
    return { filter, trem, gain, lastGain: 0, lastCutoff: 380 };
  }

  private lfo(freq: number, depth: number, target: AudioParam, type: OscillatorType = 'sine'): void {
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    const g = this.ctx.createGain();
    g.gain.value = depth;
    o.connect(g).connect(target);
    o.start();
    this.sources.push(o);
  }

  // --- Control -------------------------------------------------------------------------------

  /** Drive every continuous voice from `t`. Cheap to call every frame: unchanged values are skipped. */
  apply(t: SoundTargets): void {
    const now = this.ctx.currentTime;
    this.rampExact(this.master.gain, t.master, now, 'master');
    this.rampExact(this.gate.gain, t.gate, now, 'gate');
    for (const name of VOICE_NAMES) this.setVoice(this.voices[name], t[name], now);
  }

  private rampExact(param: AudioParam, value: number, now: number, which: 'master' | 'gate'): void {
    const last = which === 'master' ? this.lastMaster : this.lastGate;
    if (Math.abs(last - value) < 1e-4) return;
    if (which === 'master') this.lastMaster = value;
    else this.lastGate = value;
    param.cancelScheduledValues(now);
    param.setValueAtTime(param.value, now);
    param.linearRampToValueAtTime(value, now + GATE_RAMP);
  }

  private setVoice(v: VoiceNodes, target: Voice, now: number): void {
    if (Math.abs(target.gain - v.lastGain) > 1e-3 || (target.gain === 0 && v.lastGain !== 0)) {
      v.lastGain = target.gain;
      v.gain.gain.setTargetAtTime(target.gain, now, SMOOTH);
    }
    if (Math.abs(target.cutoff - v.lastCutoff) > 2) {
      v.lastCutoff = target.cutoff;
      v.filter.frequency.setTargetAtTime(target.cutoff, now, SMOOTH * 2);
    }
  }

  /** Every continuous voice to zero (scene exit). */
  silence(): void {
    const now = this.ctx.currentTime;
    this.rampExact(this.gate.gain, 0, now, 'gate');
    for (const name of VOICE_NAMES) {
      const v = this.voices[name];
      v.lastGain = 0;
      v.gain.gain.cancelScheduledValues(now);
      v.gain.gain.setTargetAtTime(0, now, 0.02);
    }
  }

  /** Current node values, for the debug handle. */
  levels(): Record<string, number | string> {
    const out: Record<string, number | string> = {
      state: this.ctx.state,
      time: +this.ctx.currentTime.toFixed(3),
      master: this.master.gain.value,
      gate: this.gate.gain.value,
    };
    for (const name of VOICE_NAMES) {
      out[name] = this.voices[name].gain.gain.value;
      out[`${name}Hz`] = Math.round(this.voices[name].filter.frequency.value);
    }
    return out;
  }

  // --- One-shots -----------------------------------------------------------------------------

  play(s: OneShot): void {
    const ctx = this.ctx;
    const t = ctx.currentTime + 0.005;
    const g = Math.max(0, Math.min(1, s.gain));
    if (g <= 0.001) return;
    switch (s.kind) {
      case 'bang':
        this.burst(this.white, 'lowpass', 1100, 300, t, 0.002, 0.22, 0.9 * g);
        this.thump(80, 38, t, 0.25, 0.9 * g);
        break;
      case 'ignite':
        this.burst(this.brown, 'lowpass', 180, 1600, t, 0.12, 0.7, 0.8 * g);
        this.burst(this.white, 'bandpass', 600, 2000, t, 0.004, 0.12, 0.35 * g);
        break;
      case 'flameout':
        for (let k = 0; k < 3; k++) this.burst(this.brown, 'lowpass', 1300 - k * 350, 200, t + k * 0.11, 0.01, 0.12, (0.6 - k * 0.15) * g);
        break;
      case 'whump':
        this.burst(this.white, 'bandpass', 180, 520, t, 0.03, 0.45, 0.7 * g);
        this.thump(62, 45, t + 0.02, 0.35, 0.5 * g);
        break;
      case 'thud':
        this.thump(95 * s.pitch, 42, t, 0.22, g);
        this.burst(this.brown, 'lowpass', 400, 120, t, 0.003, 0.3, 0.7 * g);
        break;
      case 'explosion':
        this.burst(this.white, 'lowpass', 3500, 180, t, 0.004, 1.8, g);
        this.burst(this.brown, 'lowpass', 900, 90, t, 0.01, 2.4, g);
        this.thump(58, 26, t, 1.0, g);
        this.burst(this.crackle, 'highpass', 900, 600, t + 0.15, 0.05, 1.4, 0.6 * g);
        break;
      case 'tick':
        this.blip(1250, t, 0.035, 0.25 * g);
        this.blip(1870, t + 0.045, 0.03, 0.2 * g);
        break;
      case 'warpTick':
        this.blip(900 * s.pitch, t, 0.03, 0.22 * g);
        break;
    }
  }

  /** A noise burst through a swept filter, with an attack / exponential decay envelope. */
  private burst(
    buffer: AudioBuffer,
    type: BiquadFilterType,
    f0: number,
    f1: number,
    t: number,
    attack: number,
    decay: number,
    level: number,
  ): void {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.setValueAtTime(f0, t);
    filter.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + attack + decay);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(level, t + attack);
    env.gain.setTargetAtTime(0, t + attack, decay / 4);
    src.connect(filter).connect(env).connect(this.bus);
    src.start(t, Math.random() * Math.max(0, buffer.duration - attack - decay - 0.1));
    src.stop(t + attack + decay * 1.6 + 0.05);
    src.onended = () => env.disconnect();
  }

  /** A falling sine: the body of a bang or thud. */
  private thump(f0: number, f1: number, t: number, decay: number, level: number): void {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f1, t + decay);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(level, t + 0.006);
    env.gain.setTargetAtTime(0, t + 0.006, decay / 3);
    o.connect(env).connect(this.bus);
    o.start(t);
    o.stop(t + decay * 1.5 + 0.05);
    o.onended = () => env.disconnect();
  }

  /** A short soft-edged tone (UI). */
  private blip(freq: number, t: number, length: number, level: number): void {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.setValueAtTime(freq, t);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(level, t + 0.004);
    env.gain.exponentialRampToValueAtTime(0.0001, t + length);
    o.connect(env).connect(this.bus);
    o.start(t);
    o.stop(t + length + 0.02);
    o.onended = () => env.disconnect();
  }
}

// --- The page's single engine ----------------------------------------------------------------------

let engine: AudioEngine | null = null;

function refreshStatus(): void {
  if (!engine) audioStatus.value = hasWebAudio() ? 'locked' : 'unavailable';
  else audioStatus.value = engine.ctx.state === 'running' ? 'running' : 'suspended';
}

/** The engine if it has been started, else null. Never creates one. */
export function currentEngine(): AudioEngine | null {
  return engine;
}

/**
 * Create the engine if needed and ask the context to run. Call from a user gesture (pointer or key
 * event handler); outside one the context may stay suspended until the next gesture.
 */
export function unlockAudio(): AudioEngine | null {
  if (!hasWebAudio()) return null;
  if (!engine) {
    try {
      engine = new AudioEngine();
      engine.ctx.addEventListener('statechange', refreshStatus);
    } catch {
      engine = null;
      audioStatus.value = 'unavailable';
      return null;
    }
  }
  if (engine.ctx.state !== 'running') {
    engine.ctx.resume().then(refreshStatus, refreshStatus);
  }
  refreshStatus();
  return engine;
}
