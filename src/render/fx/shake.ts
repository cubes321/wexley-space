/**
 * Camera shake maths. Pure: no Pixi, no clock (time arrives as dt).
 *
 * Two sources add up:
 * - a continuous rumble (0..1) from thrust and dynamic pressure, set every frame;
 * - "trauma" (0..1) from impulses (explosions, staging), which decays.
 * Amplitude grows faster than linearly with each (rumble^1.3, trauma^2), so small inputs barely
 * move the view. The offset is a sum of incommensurate sines (smooth, deterministic), scaled down
 * when zoomed out and forced to exactly zero when paused or when the player asked for reduced
 * motion.
 */

/** Pixels at full continuous rumble / at full trauma. */
export const SHAKE_RUMBLE_PX = 7;
/** Rumble amplitude grows as rumble^this: the reference rocket's liftoff (~0.4) gives ~2 px. */
export const RUMBLE_EXPONENT = 1.3;
export const SHAKE_TRAUMA_PX = 18;
/** Trauma lost per second. */
export const TRAUMA_DECAY = 1.1;
/** Zoom (pixels per metre) at and above which shake is at full strength. */
export const SHAKE_FULL_PPM = 8;

/** 0..1 multiplier for the zoom: full when zoomed in, fading as the view zooms out. */
export function shakeZoomScale(ppm: number): number {
  if (!(ppm > 0)) return 0;
  return Math.min(1, Math.sqrt(ppm / SHAKE_FULL_PPM));
}

/** Continuous rumble 0..1 from thrust (N), how much air there is (atm) and dynamic pressure (Pa). */
export function rumbleLevel(thrust: number, pressureAtm: number, dynPressure: number, nearGround: number): number {
  const air = Math.min(1, Math.max(0, pressureAtm));
  const t = 1 - Math.exp(-thrust / 250_000);
  // Engines shake hardest on the pad (ground reflection) and in thick air; a little in vacuum.
  const thrustPart = t * (0.25 + 0.45 * air + 0.3 * nearGround);
  const q = dynPressure / (dynPressure + 25_000);
  return Math.min(1, thrustPart + 0.6 * q);
}

/** Trauma (0..1) to add for an explosion `distance` metres from the camera, of a given size. */
export function explosionTrauma(distance: number, size = 1): number {
  return Math.min(1, (0.75 * size) / (1 + Math.max(0, distance) / 120));
}

export class Shake {
  trauma = 0;
  rumble = 0;
  private time = 0;

  /** Add an impulse (0..1). */
  kick(amount: number): void {
    if (amount > 0) this.trauma = Math.min(1, this.trauma + amount);
  }

  /** Amplitude in pixels before the zoom and motion settings. */
  amplitude(): number {
    return SHAKE_RUMBLE_PX * Math.pow(this.rumble, RUMBLE_EXPONENT) + SHAKE_TRAUMA_PX * this.trauma * this.trauma;
  }

  /**
   * Advance by `dt` (wall-clock s) with this frame's continuous `rumble` (0..1) and write the
   * offset in pixels to `out`.
   */
  update(
    dt: number,
    rumble: number,
    ppm: number,
    opts: { paused: boolean; reduceMotion: boolean },
    out: { x: number; y: number },
  ): void {
    if (opts.paused) {
      out.x = 0;
      out.y = 0;
      return;
    }
    const step = Math.max(0, dt);
    this.time += step;
    this.rumble = Math.min(1, Math.max(0, rumble));
    this.trauma = Math.max(0, this.trauma - TRAUMA_DECAY * step);
    const amp = opts.reduceMotion ? 0 : this.amplitude() * shakeZoomScale(ppm);
    if (amp < 0.05) {
      out.x = 0;
      out.y = 0;
      return;
    }
    const t = this.time;
    // Sums of incommensurate sines in [-1, 1].
    const nx = (Math.sin(t * 37.1) + 0.6 * Math.sin(t * 61.7 + 1.3) + 0.35 * Math.sin(t * 103.9 + 0.4)) / 1.95;
    const ny = (Math.sin(t * 41.3 + 2.1) + 0.6 * Math.sin(t * 67.9 + 0.7) + 0.35 * Math.sin(t * 97.1 + 2.9)) / 1.95;
    out.x = amp * nx;
    out.y = amp * ny;
  }
}
