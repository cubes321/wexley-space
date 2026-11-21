import { describe, expect, it } from 'vitest';
import {
  applyWheel,
  Camera,
  easeZoom,
  followFactor,
  MAX_PPM,
  minPpmFor,
  nextUpAngle,
  pixiRotationFor,
  screenToWorld,
  type View,
  viewRadius,
  worldToScreen,
  wrapPi,
  STAR_UP_OFFSET,
} from './camera';

const R = 640_000;

function view(over: Partial<View> = {}): View {
  return { centre: { x: 0, y: R + 10 }, ppm: 20, upAngle: Math.PI / 2, width: 800, height: 600, ...over };
}

describe('worldToScreen', () => {
  it('puts the camera centre in the middle of the screen', () => {
    const v = view();
    expect(worldToScreen(v, v.centre)).toEqual({ x: 400, y: 300 });
  });

  it('maps world up to screen up when upAngle is PI/2 (y flips)', () => {
    const v = view();
    const s = worldToScreen(v, { x: v.centre.x, y: v.centre.y + 10 });
    expect(s.x).toBeCloseTo(400, 9);
    expect(s.y).toBeCloseTo(300 - 200, 9);
    const r = worldToScreen(v, { x: v.centre.x + 5, y: v.centre.y });
    expect(r.x).toBeCloseTo(500, 9);
    expect(r.y).toBeCloseTo(300, 9);
  });

  it('puts the local vertical at the top of the screen off-axis (upAngle = 0, vessel on +x)', () => {
    // Vessel on the +x axis: away from the planet is world +x. That must be screen-up.
    const v = view({ centre: { x: R, y: 0 }, upAngle: 0 });
    const above = worldToScreen(v, { x: R + 10, y: 0 });
    expect(above.x).toBeCloseTo(400, 9);
    expect(above.y).toBeCloseTo(100, 9);
    // World +y (counter-clockwise along the surface, "east" at this point) is then screen-left.
    const ccw = worldToScreen(v, { x: R, y: 10 });
    expect(ccw.x).toBeCloseTo(200, 9);
    expect(ccw.y).toBeCloseTo(300, 9);
    // The planet's centre is straight down.
    const centre = worldToScreen(v, { x: 0, y: 0 });
    expect(centre.x).toBeCloseTo(400, 6);
    expect(centre.y).toBeGreaterThan(300);
  });

  it('round-trips through screenToWorld at any orientation', () => {
    for (const upAngle of [0, 0.7, Math.PI / 2, 2.5, -2.9]) {
      const v = view({ upAngle, ppm: 3.3 });
      const p = { x: v.centre.x + 123.4, y: v.centre.y - 56.7 };
      const back = screenToWorld(v, worldToScreen(v, p));
      expect(back.x).toBeCloseTo(p.x, 6);
      expect(back.y).toBeCloseTo(p.y, 6);
    }
  });

  it('keeps sub-millimetre offsets exact far from the origin (floating origin)', () => {
    // A vessel 1e10 m out: offsets are taken in doubles before scaling, so 1 mm at 60 px/m is
    // still 0.06 px.
    const far = { x: 1e10, y: -3e9 };
    const v = view({ centre: far, ppm: 60 });
    const s = worldToScreen(v, { x: far.x + 0.001, y: far.y });
    expect(s.x - 400).toBeCloseTo(0.06, 4);
  });
});

describe('pixiRotationFor', () => {
  it('draws an upright vessel upright, at any position around the planet', () => {
    for (const theta of [Math.PI / 2, 0, 2, -1.3]) {
      // Upright at polar angle theta: angle = theta - PI/2; camera locked to local vertical.
      const r = pixiRotationFor({ upAngle: theta }, theta - Math.PI / 2);
      expect(wrapPi(r)).toBeCloseTo(0, 9);
    }
  });

  it('turns a vessel pointing counter-clockwise along the surface to point screen-left', () => {
    // At the top of the planet, nose along -x has angle PI/2; Pixi rotation -PI/2 turns a
    // nose-up picture to point left.
    expect(pixiRotationFor({ upAngle: Math.PI / 2 }, Math.PI / 2)).toBeCloseTo(-Math.PI / 2, 9);
  });
});

describe('zoom', () => {
  it('wheel zoom is logarithmic and clamped', () => {
    const a = applyWheel(10, 100, 0.001);
    const b = applyWheel(a, 100, 0.001);
    expect(10 / a).toBeCloseTo(a / b, 9);
    expect(applyWheel(10, -1e6, 0.001)).toBe(MAX_PPM);
    expect(applyWheel(10, 1e6, 0.001)).toBe(0.001);
  });

  it('eases in log space without overshoot and independent of frame rate', () => {
    let fast = 1;
    for (let i = 0; i < 60; i++) fast = easeZoom(fast, 100, 1 / 60);
    let slow = 1;
    for (let i = 0; i < 30; i++) slow = easeZoom(slow, 100, 1 / 30);
    expect(fast).toBeCloseTo(slow, 6);
    expect(fast).toBeLessThanOrEqual(100);
    expect(fast).toBeGreaterThan(99);
  });

  it('furthest zoom fits the whole planet and the vessel', () => {
    const ppm = minPpmFor(800, 600, R + 80_000, R);
    const v = view({ centre: { x: 0, y: R + 80_000 }, ppm, upAngle: Math.PI / 2 });
    const bottom = worldToScreen(v, { x: 0, y: -R });
    expect(bottom.y).toBeLessThanOrEqual(600);
    expect(viewRadius(v)).toBeGreaterThan(2 * R);
  });
});

describe('orientation follow', () => {
  it('is locked when zoomed in and free when zoomed out', () => {
    expect(followFactor(10, R)).toBe(1);
    expect(followFactor(R, R)).toBe(0);
    const mid = followFactor(0.15 * R, R);
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(1);
  });

  it('follows the local vertical exactly when locked', () => {
    expect(nextUpAngle(1, 1, 1.01, 1, 1 / 60)).toBeCloseTo(1.01, 12);
  });

  it('does not turn at all when free', () => {
    expect(nextUpAngle(0.3, 1, 1.5, 0, 1 / 60)).toBeCloseTo(0.3, 12);
  });

  it('has no seam when the vertical crosses the +-PI wrap', () => {
    let up = Math.PI - 0.01;
    let vert = up;
    for (let i = 0; i < 100; i++) {
      const next = vert + 0.001;
      const before = up;
      up = nextUpAngle(up, vert, next, 0.5, 1 / 60);
      expect(Math.abs(wrapPi(up - before))).toBeLessThan(0.01);
      vert = next;
    }
  });

  it('eases back to vertical after zooming back in', () => {
    let up = 0;
    for (let i = 0; i < 120; i++) up = nextUpAngle(up, 1, 1, 1, 1 / 60);
    expect(up).toBeCloseTo(1, 2);
  });

  it('Camera.update keeps an orbiting vessel upright when zoomed in', () => {
    const cam = new Camera();
    const r = R + 80_000;
    cam.reset({ x: 0, y: r }, 20);
    for (let i = 1; i <= 120; i++) {
      const th = Math.PI / 2 + i * 0.002;
      cam.update({ x: r * Math.cos(th), y: r * Math.sin(th) }, R, 800, 600, 0, 1 / 60);
      expect(cam.upAngle).toBeCloseTo(th, 9);
    }
  });
});

describe('horizon after a landing far downrange (Wave 3 check)', () => {
  // Seen once at the Milestone 1 playthrough: the ground looked tilted after landing ~250 km
  // downrange. These pin down that the camera itself always comes back level when zoomed in.
  const at = (theta: number, h = 100) => ({ x: (R + h) * Math.cos(theta), y: (R + h) * Math.sin(theta) });
  const dt = 1 / 60;

  it('is level after a long zoomed-out flight and a zoom back in', () => {
    const cam = new Camera();
    cam.reset(at(Math.PI / 2), 20);
    // Zoomed right out (orientation frozen) while the vessel travels 250 km downrange.
    const theta1 = Math.PI / 2 + 250_000 / R;
    for (let k = 0; k <= 600; k++) {
      cam.setZoom(1e-6);
      cam.update(at(Math.PI / 2 + ((theta1 - Math.PI / 2) * k) / 600, 50_000 * (1 - k / 600)), R, 1280, 900, 0, dt);
    }
    expect(Math.abs(wrapPi(cam.upAngle - theta1))).toBeGreaterThan(0.01); // tilted while zoomed out, by design
    cam.setZoom(10);
    for (let k = 0; k < 60; k++) cam.update(at(theta1), R, 1280, 900, 0, dt);
    expect(Math.abs(wrapPi(cam.upAngle - theta1))).toBeLessThan(1e-3);
  });

  it('stays level when the world jumps far between frames while zoomed in', () => {
    const cam = new Camera();
    cam.reset(at(Math.PI / 2), 20);
    // e.g. many world steps with no frames drawn (console stepping, a hidden tab).
    const theta1 = Math.PI / 2 + 250_000 / R;
    cam.update(at(theta1), R, 1280, 900, 0, dt);
    expect(Math.abs(wrapPi(cam.upAngle - theta1))).toBeLessThan(1e-9);
  });

  it('converges only with frame time: tiny realDt leaves a residual tilt (why console-driven frames can show one)', () => {
    const cam = new Camera();
    cam.reset(at(Math.PI / 2), 20);
    cam.setZoom(1e-6);
    const theta1 = Math.PI / 2 + 0.3;
    for (let k = 0; k <= 100; k++) cam.update(at(Math.PI / 2 + (0.3 * k) / 100, 400_000), R, 1280, 900, 0, dt);
    cam.setZoom(10);
    for (let k = 0; k < 10; k++) cam.update(at(theta1), R, 1280, 900, 0, 1e-4);
    expect(Math.abs(wrapPi(cam.upAngle - theta1))).toBeGreaterThan(1e-3);
    for (let k = 0; k < 60; k++) cam.update(at(theta1), R, 1280, 900, 0, dt);
    expect(Math.abs(wrapPi(cam.upAngle - theta1))).toBeLessThan(1e-3);
  });
});

describe("in the star's own sphere of influence (Wave 4, S13 item 10)", () => {
  it('upOffset turns screen-up a quarter turn, putting the star on the left, not under the dial', () => {
    const d = 1.4e10;
    const cam = new Camera();
    cam.upOffset = STAR_UP_OFFSET;
    cam.reset({ x: 0, y: d }, 1e-6);
    cam.update({ x: 0, y: d }, 2.5e8, 800, 600, 0, 1 / 60);
    // The star is at the body's centre, straight "down" from the vessel in world terms.
    const star = worldToScreen(cam, { x: 0, y: 0 });
    expect(star.x).toBeLessThan(400 - 100);
    expect(Math.abs(star.y - 300)).toBeLessThan(1);
    // Turning with the orbit keeps it there.
    for (let i = 1; i <= 60; i++) {
      const a = Math.PI / 2 + i * 0.01;
      cam.update({ x: d * Math.cos(a), y: d * Math.sin(a) }, 2.5e8, 800, 600, 0, 1 / 60);
    }
    expect(wrapPi(cam.upAngle - (Math.PI / 2 + 0.6 + STAR_UP_OFFSET))).toBeCloseTo(0, 6);
  });

  it('without an offset (near a planet) the body stays below', () => {
    const cam = new Camera();
    cam.reset({ x: 0, y: R + 1000 }, 1);
    cam.update({ x: 0, y: R + 1000 }, R, 800, 600, 0, 1 / 60);
    expect(cam.upAngle).toBeCloseTo(Math.PI / 2, 9);
  });
});
