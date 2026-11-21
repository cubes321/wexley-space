import type { PartCatalogue, SimEvent } from '../core/types';
import type { FlightFrame } from '../render/fx';
import { currentEngine } from './engine';
import { audioSettings } from './settings';
import { cueForEvent, isVoiceKey, VOICE_KEYS, type VoiceKey, VoiceQueue, VoiceWatch } from './voiceCues';

/**
 * The flight announcer: plays the pre-rendered lines in `public/voice/` (see `voiceCues.ts` for
 * when). Hosted by `createFlightAudio`, which forwards sim events and frames.
 *
 * Clips are fetched and decoded once per page, on the S10 engine's AudioContext as soon as it
 * exists (after the first user gesture). They play through their own gain, which follows the
 * volume and mute settings but not S10's gate: the gate closes above 4x warp, which is exactly
 * when spheres of influence change. Nothing new starts while the world is paused.
 *
 * Debug (console): `__wexVoice.recent` (what was said or dropped, newest last), `.say(key)`,
 * `.status()`.
 */
export interface FlightVoice {
  onEvent(e: SimEvent): void;
  frame(f: FlightFrame): void;
  dispose(): void;
}

/**
 * The clips are recorded quietly (speech averaging about -26 dB, peaks near -5 dB), so they are
 * boosted and then levelled by a compressor before the volume setting is applied. The boost is
 * what makes the announcer carry over a running engine; the compressor keeps the peaks from clipping.
 */
const VOICE_BOOST = 3.2;
/** Voice level relative to the master volume, after the boost and compressor (which adds its own make-up gain, about +7 dB; 0.85 keeps peaks under full scale at volume 1). */
const VOICE_GAIN = 0.85;

/** The voice output chain on one AudioContext, shared by the announcer and the training officer (`guide.ts`). */
export interface VoiceBus {
  ctx: AudioContext;
  /** Where clip sources connect. */
  input: GainNode;
  /** Final gain: follows the volume and mute settings. */
  out: GainNode;
}

let bus: VoiceBus | null = null;

/** The shared voice chain on `ctx` (made once per page): source -> boost -> compressor -> out (volume / mute) -> destination. */
export function voiceBus(ctx: AudioContext): VoiceBus {
  if (bus && bus.ctx === ctx) return bus;
  const boost = ctx.createGain();
  boost.gain.value = VOICE_BOOST;
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -14;
  comp.knee.value = 8;
  comp.ratio.value = 8;
  comp.attack.value = 0.003;
  comp.release.value = 0.12;
  const out = ctx.createGain();
  out.gain.value = 0;
  boost.connect(comp).connect(out).connect(ctx.destination);
  bus = { ctx, input: boost, out };
  return bus;
}

/** Follow the volume and mute settings (call every frame a voice may be heard). */
export function setVoiceLevel(b: VoiceBus): void {
  const s = audioSettings.value;
  b.out.gain.setTargetAtTime(s.muted ? 0 : s.volume * VOICE_GAIN, b.ctx.currentTime, 0.02);
}

/**
 * Who is speaking, so the two voices never talk over each other: the announcer starts nothing
 * while the training officer speaks, and the training officer waits for the announcer's line to
 * end (or, for a time-critical instruction, cuts it short with `stopAnnouncer`).
 */
export const voiceChannel = {
  announcer: false,
  guide: false,
  stopAnnouncer: null as (() => void) | null,
};

/** Fetch and decode clips into a map as they arrive; failures are listed. */
export function fetchClips<K extends string>(ctx: AudioContext, keys: readonly K[], url: (key: K) => string, into: Map<K, AudioBuffer>, failed: K[]): void {
  for (const key of keys) {
    fetch(url(key))
      .then((r) => {
        if (!r.ok) throw new Error(`${r.status}`);
        return r.arrayBuffer();
      })
      .then((data) => ctx.decodeAudioData(data))
      .then((buf) => into.set(key, buf))
      .catch(() => failed.push(key));
  }
}

interface Clips extends VoiceBus {
  buffers: Map<VoiceKey, AudioBuffer>;
  failed: VoiceKey[];
}

let clips: Clips | null = null;

function clipUrl(key: VoiceKey): string {
  return `${import.meta.env.BASE_URL}voice/${key}.mp3`;
}

/** Fetch and decode every clip into the engine's context (once per page). */
function loadClips(ctx: AudioContext): Clips {
  if (clips && clips.ctx === ctx) return clips;
  const loaded: Clips = { ...voiceBus(ctx), buffers: new Map(), failed: [] };
  clips = loaded;
  fetchClips(ctx, VOICE_KEYS, clipUrl, loaded.buffers, loaded.failed);
  return loaded;
}

interface DebugHandle {
  recent: string[];
  say(key: string): string;
  status(): { loaded: number; failed: string[]; playing: string | null; pending: string[]; gain: number } | null;
}

export function createFlightVoice(catalogue: PartCatalogue): FlightVoice {
  const hasWindow = typeof window !== 'undefined';
  const queue = new VoiceQueue();
  const watch = new VoiceWatch();
  const recent: string[] = [];
  /** Cues from sim events, resolved in the next frame (when the world after the step is known). */
  const events: SimEvent[] = [];
  /** The vessel the player was flying in the last frame (still "mine" in the frame it crashes). */
  let lastActiveId: string | null = null;
  /** Universal time of the last frame: going backwards means a quickload or revert in place. */
  let lastUt = -Infinity;
  let source: AudioBufferSourceNode | null = null;
  let playing: VoiceKey | null = null;
  let disposed = false;

  const wall = (): number => performance.now() / 1000;
  const log = (s: string) => {
    recent.push(`${wall().toFixed(2)} ${s}`);
    if (recent.length > 30) recent.shift();
  };

  const stop = () => {
    if (!source) return;
    source.onended = null;
    try {
      source.stop();
    } catch {
      // Already stopped.
    }
    source = null;
    playing = null;
    voiceChannel.announcer = false;
  };
  if (hasWindow) voiceChannel.stopAnnouncer = stop;

  const start = (key: VoiceKey): boolean => {
    const c = clips;
    const buf = c?.buffers.get(key);
    if (!c || !buf) {
      log(`${key} (not loaded, dropped)`);
      return false;
    }
    const src = c.ctx.createBufferSource();
    src.buffer = buf;
    src.connect(c.input);
    src.onended = () => {
      if (source === src) {
        source = null;
        playing = null;
        voiceChannel.announcer = false;
      }
    };
    src.start();
    source = src;
    playing = key;
    voiceChannel.announcer = true;
    log(key);
    return true;
  };

  const handle: DebugHandle = {
    recent,
    say: (key) => {
      if (!isVoiceKey(key)) return `unknown line: ${key}`;
      queue.push(key, wall());
      return 'queued';
    },
    status: () =>
      clips
        ? {
            loaded: clips.buffers.size,
            failed: [...clips.failed],
            playing,
            pending: queue.pending(),
            gain: +clips.out.gain.value.toFixed(3),
          }
        : null,
  };
  if (hasWindow) (window as unknown as { __wexVoice?: DebugHandle }).__wexVoice = handle;

  return {
    onEvent(e) {
      if (!disposed && hasWindow) events.push(e);
    },

    frame(f) {
      if (disposed || !hasWindow) return;
      const now = wall();
      const activeId = f.state.activeVesselId;
      if (f.state.ut < lastUt) {
        // The world was replaced with an earlier one: what happened since is no longer news.
        watch.reset();
        queue.clear();
        events.length = 0;
        stop();
      }
      lastUt = f.state.ut;
      for (const e of events) {
        const mine = 'vesselId' in e && (e.vesselId === activeId || e.vesselId === lastActiveId);
        const key = cueForEvent(e, mine, f.state);
        if (key) queue.push(key, now);
      }
      events.length = 0;
      if (f.vessel && f.body) for (const key of watch.frame(f.vessel, f.body, catalogue)) queue.push(key, now);
      lastActiveId = activeId;

      const engine = currentEngine();
      if (engine) setVoiceLevel(loadClips(engine.ctx));

      queue.update(now);
      if (queue.interrupt) {
        queue.interrupt = false;
        stop();
      }
      // The training officer has the floor: queued lines wait (and go stale) rather than talk over her.
      if (playing || f.paused || voiceChannel.guide) return;
      const key = queue.take(now);
      if (!key) return;
      if (!engine) log(`${key} (audio locked, dropped)`);
      else start(key);
    },

    dispose() {
      disposed = true;
      stop();
      if (voiceChannel.stopAnnouncer === stop) voiceChannel.stopAnnouncer = null;
      queue.clear();
      events.length = 0;
      if (hasWindow) {
        const w = window as unknown as { __wexVoice?: DebugHandle };
        if (w.__wexVoice === handle) delete w.__wexVoice;
      }
    },
  };
}
