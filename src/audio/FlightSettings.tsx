import { audioStatus, unlockAudio } from './engine';
import { audioSettings, updateAudioSettings } from './settings';

/**
 * Sound and motion settings (volume, mute, reduce motion), shown inside the flight menus. Takes no
 * props: reads and writes the module's settings signal, which persists to localStorage.
 */

const CSS = `
.wxs { margin-top: 14px; padding-top: 12px; border-top: 1px solid rgba(154,160,170,0.25); font-size: 13px; }
.wxs-kicker { color: var(--wx-dim, #9aa0aa); font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; margin-bottom: 8px; }
.wxs-row { display: flex; align-items: center; gap: 10px; margin: 6px 0; }
.wxs-row label { display: flex; align-items: center; gap: 8px; cursor: pointer; }
.wxs-row input[type=range] { flex: 1 1 auto; accent-color: var(--wx-orange, #f28c28); }
.wxs-row input[type=checkbox] { accent-color: var(--wx-orange, #f28c28); width: 15px; height: 15px; }
.wxs-num { width: 3em; text-align: right; font-variant-numeric: tabular-nums; color: var(--wx-dim, #9aa0aa); }
.wxs-status { color: var(--wx-dim, #9aa0aa); font-size: 12px; margin-top: 4px; }
`;

const STATUS_TEXT: Record<string, string> = {
  unavailable: 'This terminal has no sound hardware on record.',
  locked: 'Sound starts at the next key press or click.',
  suspended: 'Sound is on hold until the next key press or click.',
  running: '',
};

export function FlightSettings() {
  const s = audioSettings.value;
  const status = audioStatus.value;
  const pct = Math.round(s.volume * 100);
  return (
    <div class="wxs" style={{ pointerEvents: 'auto' }}>
      <style>{CSS}</style>
      <div class="wxs-kicker">Acoustic and motion policy</div>
      <div class="wxs-row">
        <span>Volume</span>
        <input
          type="range"
          min={0}
          max={100}
          step={1}
          value={pct}
          disabled={s.muted}
          aria-label="Volume"
          onInput={(e) => {
            updateAudioSettings({ volume: Number((e.currentTarget as HTMLInputElement).value) / 100 });
            unlockAudio();
          }}
        />
        <span class="wxs-num">{pct}%</span>
      </div>
      <div class="wxs-row">
        <label>
          <input
            type="checkbox"
            checked={s.muted}
            onChange={(e) => updateAudioSettings({ muted: (e.currentTarget as HTMLInputElement).checked })}
          />
          Mute all sound
        </label>
      </div>
      <div class="wxs-row">
        <label>
          <input
            type="checkbox"
            checked={s.reduceMotion}
            onChange={(e) => updateAudioSettings({ reduceMotion: (e.currentTarget as HTMLInputElement).checked })}
          />
          Reduce motion (no camera shake, softer flashes)
        </label>
      </div>
      {STATUS_TEXT[status] ? <div class="wxs-status">{STATUS_TEXT[status]}</div> : null}
    </div>
  );
}
