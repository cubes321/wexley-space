import { describe, expect, it } from 'vitest';
import { audioSettings, DEFAULT_AUDIO_SETTINGS, parseAudioSettings, updateAudioSettings } from './settings';

describe('parseAudioSettings', () => {
  it('returns defaults for missing or broken input', () => {
    expect(parseAudioSettings(null)).toEqual(DEFAULT_AUDIO_SETTINGS);
    expect(parseAudioSettings('')).toEqual(DEFAULT_AUDIO_SETTINGS);
    expect(parseAudioSettings('{not json')).toEqual(DEFAULT_AUDIO_SETTINGS);
    expect(parseAudioSettings('42')).toEqual(DEFAULT_AUDIO_SETTINGS);
  });

  it('keeps valid fields and replaces invalid ones', () => {
    expect(parseAudioSettings('{"volume":0.3,"muted":true,"reduceMotion":"yes"}')).toEqual({
      volume: 0.3,
      muted: true,
      reduceMotion: false,
    });
  });

  it('clamps the volume', () => {
    expect(parseAudioSettings('{"volume":4}').volume).toBe(1);
    expect(parseAudioSettings('{"volume":-1}').volume).toBe(0);
  });

  it('round-trips', () => {
    const s = { volume: 0.25, muted: true, reduceMotion: true };
    expect(parseAudioSettings(JSON.stringify(s))).toEqual(s);
  });
});

describe('updateAudioSettings', () => {
  it('updates the signal without a DOM (no localStorage in tests)', () => {
    updateAudioSettings({ muted: true, volume: 2 });
    expect(audioSettings.value.muted).toBe(true);
    expect(audioSettings.value.volume).toBe(1);
    updateAudioSettings({ ...DEFAULT_AUDIO_SETTINGS });
    expect(audioSettings.value).toEqual(DEFAULT_AUDIO_SETTINGS);
  });
});
