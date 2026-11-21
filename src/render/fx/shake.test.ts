import { describe, expect, it } from 'vitest';
import { explosionTrauma, rumbleLevel, Shake, SHAKE_FULL_PPM, SHAKE_RUMBLE_PX, SHAKE_TRAUMA_PX, shakeZoomScale } from './shake';

const run = (s: Shake, rumble: number, ppm: number, opts = { paused: false, reduceMotion: false }, frames = 60) => {
  const out = { x: 0, y: 0 };
  let peak = 0;
  for (let k = 0; k < frames; k++) {
    s.update(1 / 60, rumble, ppm, opts, out);
    peak = Math.max(peak, Math.hypot(out.x, out.y));
  }
  return { out, peak };
};

describe('Shake', () => {
  it('is exactly zero with nothing going on', () => {
    const { out, peak } = run(new Shake(), 0, 20);
    expect(out).toEqual({ x: 0, y: 0 });
    expect(peak).toBe(0);
  });

  it('a liftoff-sized rumble (0.4) is a visible couple of pixels', () => {
    const { peak } = run(new Shake(), 0.4, 20);
    expect(peak).toBeGreaterThan(1.5);
    expect(peak).toBeLessThan(4);
  });

  it('rumble shakes a little, bounded by SHAKE_RUMBLE_PX', () => {
    const { peak } = run(new Shake(), 1, 20);
    expect(peak).toBeGreaterThan(0.5);
    expect(peak).toBeLessThanOrEqual(SHAKE_RUMBLE_PX * Math.SQRT2 + 1e-9);
  });

  it('an explosion kick decays to nothing', () => {
    const s = new Shake();
    s.kick(1);
    const first = run(s, 0, 20, undefined, 5).peak;
    expect(first).toBeGreaterThan(5);
    expect(first).toBeLessThanOrEqual(SHAKE_TRAUMA_PX * Math.SQRT2 + 1e-9);
    const later = run(s, 0, 20, undefined, 120);
    expect(later.out).toEqual({ x: 0, y: 0 });
    expect(s.trauma).toBe(0);
  });

  it('is zero when paused and with reduce motion', () => {
    const s = new Shake();
    s.kick(1);
    expect(run(s, 1, 20, { paused: true, reduceMotion: false }).peak).toBe(0);
    expect(run(s, 1, 20, { paused: false, reduceMotion: true }).peak).toBe(0);
  });

  it('is scaled down when zoomed out', () => {
    const near = new Shake();
    const far = new Shake();
    near.kick(1);
    far.kick(1);
    const a = run(near, 0, SHAKE_FULL_PPM * 2, undefined, 3).peak;
    const b = run(far, 0, SHAKE_FULL_PPM / 100, undefined, 3).peak;
    expect(b).toBeLessThan(a * 0.2);
  });
});

describe('shake inputs', () => {
  it('zoom scale is 1 zoomed in, falls when zoomed out, 0 for bad input', () => {
    expect(shakeZoomScale(SHAKE_FULL_PPM)).toBe(1);
    expect(shakeZoomScale(60)).toBe(1);
    expect(shakeZoomScale(SHAKE_FULL_PPM / 4)).toBeCloseTo(0.5);
    expect(shakeZoomScale(0)).toBe(0);
    expect(shakeZoomScale(NaN)).toBe(0);
  });

  it('rumble grows with thrust and dynamic pressure, within 0..1', () => {
    expect(rumbleLevel(0, 1, 0, 0)).toBe(0);
    expect(rumbleLevel(200_000, 1, 0, 1)).toBeGreaterThan(rumbleLevel(200_000, 0, 0, 0));
    expect(rumbleLevel(0, 1, 30_000, 0)).toBeGreaterThan(rumbleLevel(0, 1, 3_000, 0));
    expect(rumbleLevel(1e9, 1, 1e9, 1)).toBeLessThanOrEqual(1);
  });

  it('explosion trauma falls with distance', () => {
    expect(explosionTrauma(0)).toBeCloseTo(0.75);
    expect(explosionTrauma(1000)).toBeLessThan(explosionTrauma(100));
    expect(explosionTrauma(0, 10)).toBe(1);
  });
});
