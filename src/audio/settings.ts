import { signal } from '@preact/signals';

/**
 * Sound and motion settings, persisted in localStorage under `wexley.audio`. Read anywhere through
 * the `audioSettings` signal; change through `updateAudioSettings`. Safe without a DOM (tests).
 */

export interface AudioSettings {
  /** Master volume 0..1. */
  volume: number;
  muted: boolean;
  /** No camera shake, dimmer flashes. */
  reduceMotion: boolean;
}

export const AUDIO_SETTINGS_KEY = 'wexley.audio';
export const DEFAULT_AUDIO_SETTINGS: AudioSettings = { volume: 0.7, muted: false, reduceMotion: false };

/** Parse a stored value, falling back field by field to the defaults. Never throws. */
export function parseAudioSettings(raw: string | null | undefined): AudioSettings {
  const out = { ...DEFAULT_AUDIO_SETTINGS };
  if (!raw) return out;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return out;
  }
  if (!data || typeof data !== 'object') return out;
  const d = data as Record<string, unknown>;
  if (typeof d.volume === 'number' && Number.isFinite(d.volume)) out.volume = Math.min(1, Math.max(0, d.volume));
  if (typeof d.muted === 'boolean') out.muted = d.muted;
  if (typeof d.reduceMotion === 'boolean') out.reduceMotion = d.reduceMotion;
  return out;
}

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function load(): AudioSettings {
  try {
    return parseAudioSettings(storage()?.getItem(AUDIO_SETTINGS_KEY));
  } catch {
    return { ...DEFAULT_AUDIO_SETTINGS };
  }
}

export const audioSettings = signal<AudioSettings>(load());

export function updateAudioSettings(patch: Partial<AudioSettings>): void {
  const next = parseAudioSettings(JSON.stringify({ ...audioSettings.value, ...patch }));
  audioSettings.value = next;
  try {
    storage()?.setItem(AUDIO_SETTINGS_KEY, JSON.stringify(next));
  } catch {
    // Storage full or blocked: the setting still applies for this session.
  }
}
