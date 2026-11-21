import { WARP_RATES } from '../../core/types';
import { formatClock } from './trackingData';

/**
 * The universal-time clock and time-warp controls for the hub and the tracking station (S11).
 * Warp requests travel to the world as ControlInput.warpStep (the buttons queue steps on the
 * InputManager; the `,` and `.` keys work too). `notice` is the world's last warp message.
 */
export function TimeBar({
  ut,
  warpIndex,
  notice,
  onWarp,
}: {
  ut: number;
  warpIndex: number;
  notice: string | null;
  onWarp: (step: number) => void;
}) {
  const rate = WARP_RATES[warpIndex] ?? 1;
  const max = WARP_RATES.length - 1;
  return (
    <div class="wxt-time" aria-label="Time controls">
      <div class="wxt-clock" title="Universal time">
        <span class="wxt-kicker">UT</span> {formatClock(ut)}
      </div>
      <div class="wxt-warp">
        <button type="button" class="wxt-wbtn" title="Back to 1× (hold your horses)" disabled={warpIndex === 0} onClick={() => onWarp(-warpIndex)}>
          ■
        </button>
        <button type="button" class="wxt-wbtn" title="Slower ( , )" disabled={warpIndex === 0} onClick={() => onWarp(-1)}>
          ‹
        </button>
        <span class="wxt-rate" data-warp={warpIndex}>
          {rate.toLocaleString('en-GB')}×
        </span>
        <button type="button" class="wxt-wbtn" title="Faster ( . )" disabled={warpIndex === max} onClick={() => onWarp(1)}>
          ›
        </button>
      </div>
      {notice && <div class="wxt-notice">{notice}</div>}
    </div>
  );
}
