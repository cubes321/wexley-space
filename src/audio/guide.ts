import { currentEngine } from './engine';
import { fetchClips, setVoiceLevel, voiceBus, voiceChannel } from './voice';

/**
 * The Flight Training officer's voice: plays the pre-rendered instructions in
 * `public/voice/training/` (script in `lines.json` there) when the training asks for them.
 *
 * Unlike the announcer's queue (short lines that are dropped when stale), an instruction is
 * never dropped while it is the current one: it waits for the audio to unlock, for its clip to
 * load, for the world to be unpaused and for the announcer to finish. Only the newest instruction
 * matters: a new one stops the line being spoken (the player has moved on) and replaces any that
 * is waiting. A time-critical one (`urgent`) cuts the announcer short instead of waiting.
 *
 * Clips are fetched only once a training starts, through the voice chain the announcer uses (same
 * boost, compressor and volume). Driven every frame by the app (`frame`), in the flight and map
 * scenes alike.
 *
 * Debug (console): `__wexGuide.recent`, `.status()`.
 */

/** What the training wants said: a new `seq` means a new line is due. */
export interface GuideCue {
  key: string;
  seq: number;
  urgent: boolean;
}

export interface GuideVoice {
  /** `cue` null: no training (anything playing stops). */
  frame(cue: GuideCue | null, paused: boolean): void;
  dispose(): void;
}

/** Wall-clock seconds a new instruction waits, so a quick run of steps only says the last one. */
const SETTLE = 0.35;
/** ...and a time-critical one ("let go", "cut the engine now"). */
const URGENT_SETTLE = 0.05;
/** Fade (s) when a line is cut short. */
const FADE = 0.08;

interface DebugHandle {
  recent: string[];
  status(): { loaded: number; failed: string[]; playing: string | null; pending: string | null };
}

export function createGuideVoice(keys: readonly string[]): GuideVoice {
  const hasWindow = typeof window !== 'undefined';
  const buffers = new Map<string, AudioBuffer>();
  const failed: string[] = [];
  let loadedOn: AudioContext | null = null;
  let lastSeq = -1;
  let pending: GuideCue | null = null;
  let pendingSince = 0;
  let source: { src: AudioBufferSourceNode; gain: GainNode; key: string } | null = null;
  const recent: string[] = [];

  const wall = () => performance.now() / 1000;
  const log = (s: string) => {
    recent.push(`${wall().toFixed(2)} ${s}`);
    if (recent.length > 30) recent.shift();
  };

  const stop = () => {
    if (!source) return;
    const { src, gain } = source;
    src.onended = null;
    try {
      const t = gain.context.currentTime;
      gain.gain.setTargetAtTime(0, t, FADE / 3);
      src.stop(t + FADE);
    } catch {
      // Already stopped.
    }
    source = null;
    voiceChannel.guide = false;
  };

  const handle: DebugHandle = {
    recent,
    status: () => ({ loaded: buffers.size, failed: [...failed], playing: source?.key ?? null, pending: pending?.key ?? null }),
  };
  if (hasWindow) (window as unknown as { __wexGuide?: DebugHandle }).__wexGuide = handle;

  return {
    frame(cue, paused) {
      if (!hasWindow) return;
      if (!cue) {
        stop();
        pending = null;
        lastSeq = -1;
        return;
      }
      if (cue.seq !== lastSeq) {
        lastSeq = cue.seq;
        if (pending) log(`${pending.key} (superseded)`);
        pending = cue;
        pendingSince = wall();
        if (source) log(`${source.key} (cut short)`);
        stop();
      }
      const engine = currentEngine();
      if (!engine) return; // audio not unlocked yet: the line waits
      const b = voiceBus(engine.ctx);
      if (loadedOn !== engine.ctx) {
        loadedOn = engine.ctx;
        fetchClips(engine.ctx, keys, (k) => `${import.meta.env.BASE_URL}voice/training/${k}.mp3`, buffers, failed);
      }
      setVoiceLevel(b);
      if (!pending || source || paused || wall() - pendingSince < (pending.urgent ? URGENT_SETTLE : SETTLE)) return;
      if (voiceChannel.announcer) {
        if (!pending.urgent) return;
        voiceChannel.stopAnnouncer?.();
      }
      const buf = buffers.get(pending.key);
      if (!buf) {
        if (failed.includes(pending.key)) {
          log(`${pending.key} (no clip, dropped)`);
          pending = null;
        }
        return; // still loading: wait
      }
      const gain = b.ctx.createGain();
      const src = b.ctx.createBufferSource();
      src.buffer = buf;
      src.connect(gain).connect(b.input);
      const playing = { src, gain, key: pending.key };
      src.onended = () => {
        if (source === playing) {
          source = null;
          voiceChannel.guide = false;
        }
      };
      src.start();
      source = playing;
      voiceChannel.guide = true;
      log(pending.key);
      pending = null;
    },

    dispose() {
      stop();
      pending = null;
      if (hasWindow) {
        const w = window as unknown as { __wexGuide?: DebugHandle };
        if (w.__wexGuide === handle) delete w.__wexGuide;
      }
    },
  };
}
