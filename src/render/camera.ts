import type { Vec2 } from '../core/types';

/**
 * The flight camera. Pure maths, no Pixi: everything here works in JS doubles so it can be
 * unit-tested and so that no large world coordinate ever reaches the GPU (floating origin).
 *
 * Model
 * - `centre`: the world point (in the parent body's non-rotating frame) at the middle of the
 *   screen. The flight scene sets it to the active vessel's centre of mass every frame, with no
 *   smoothing, so a fast vessel can never slide off-screen.
 * - `ppm`: pixels per metre. Zoom is logarithmic: the wheel moves a target in log space and the
 *   displayed value eases towards it (dt-based, frame-rate independent).
 * - `upAngle`: the world polar angle that points to the top of the screen.
 *
 * Orientation behaviour ("which way is up"), chosen and documented here:
 * - Zoomed in (the view is small compared with the distance to the body's centre), up is locked
 *   exactly to the local vertical: the horizon is level and the ground is at the bottom.
 * - Zoomed out (the view spans a good fraction of the planet), the camera stops turning: the
 *   orientation freezes, so the planet does not swing round as the vessel orbits.
 * - In between, the camera turns by a fraction `follow` of the local vertical's own turning and
 *   is eased back towards local vertical at a rate that also scales with `follow`.
 * This is stateful on purpose: any stateless blend between "local vertical" and one fixed world
 * angle has a seam where the two are opposite. The stateful follow is continuous everywhere.
 *
 * Screen convention: Pixi screen coordinates, x right, y DOWN. Sim world y is up.
 */

/** Rotate a vector counter-clockwise by `angle` (rad). */
function rot(x: number, y: number, angle: number): Vec2 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return { x: x * c - y * s, y: x * s + y * c };
}

/** Wrap into (-PI, PI]. */
export function wrapPi(a: number): number {
  const t = (a + Math.PI) % (2 * Math.PI);
  return (t <= 0 ? t + 2 * Math.PI : t) - Math.PI;
}

const smoothstep = (t: number): number => {
  const c = t < 0 ? 0 : t > 1 ? 1 : t;
  return c * c * (3 - 2 * c);
};

/** The state the projection needs. A plain object so tests can build one directly. */
export interface View {
  /** World point at the screen centre (m). */
  centre: Vec2;
  /** Pixels per metre. */
  ppm: number;
  /** World polar angle that maps to screen-up (rad). */
  upAngle: number;
  /** Screen size in CSS pixels. */
  width: number;
  height: number;
}

/**
 * Counter-clockwise angle that takes a world direction to its on-screen direction (in sim-style
 * y-up terms). A world direction at polar angle `upAngle` must land on +y, so this is
 * PI/2 - upAngle. A Pixi display object that is drawn in world orientation (with y flipped)
 * therefore gets `rotation = -screenRotation(view)` (Pixi rotates clockwise).
 */
export function screenRotation(view: Pick<View, 'upAngle'>): number {
  return Math.PI / 2 - view.upAngle;
}

/** Offset (world metres, relative to the camera) to screen pixels. Doubles in, doubles out. */
export function offsetToScreen(view: View, dx: number, dy: number): Vec2 {
  const r = rot(dx, dy, screenRotation(view));
  return { x: view.width / 2 + r.x * view.ppm, y: view.height / 2 - r.y * view.ppm };
}

/** World point to screen pixels. */
export function worldToScreen(view: View, p: Vec2): Vec2 {
  return offsetToScreen(view, p.x - view.centre.x, p.y - view.centre.y);
}

/** Screen pixels back to a world point. Inverse of worldToScreen. */
export function screenToWorld(view: View, s: Vec2): Vec2 {
  const rx = (s.x - view.width / 2) / view.ppm;
  const ry = -(s.y - view.height / 2) / view.ppm;
  const w = rot(rx, ry, -screenRotation(view));
  return { x: view.centre.x + w.x, y: view.centre.y + w.y };
}

/** Pixi rotation for something whose world attitude is `angle` (see VesselState.angle). */
export function pixiRotationFor(view: Pick<View, 'upAngle'>, angle: number): number {
  return -(angle + screenRotation(view));
}

/** Radius (m) of the smallest circle around the camera centre that covers the whole screen. */
export function viewRadius(view: Pick<View, 'width' | 'height' | 'ppm'>): number {
  return Math.hypot(view.width, view.height) / 2 / view.ppm;
}

// --- Zoom ------------------------------------------------------------------------------------

/** Closest zoom: a single part fills a good part of the screen. */
export const MAX_PPM = 60;
/** Wheel sensitivity: log(ppm) change per wheel deltaY unit (one notch is ~100). */
export const WHEEL_LOG_PER_UNIT = 0.0018;

/**
 * Furthest zoom: the whole of the parent body (and the vessel, which is at the centre) fits on
 * the screen with a margin. `distance` is the vessel's distance from the body's centre.
 */
export function minPpmFor(width: number, height: number, distance: number, bodyRadius: number): number {
  const reach = (distance + bodyRadius) * 1.1;
  return Math.min(width, height) / 2 / Math.max(reach, 1);
}

/** Apply a wheel movement to a zoom target. Positive deltaY = scroll down = zoom out. */
export function applyWheel(ppmTarget: number, wheelDeltaY: number, minPpm: number, maxPpm = MAX_PPM): number {
  const next = ppmTarget * Math.exp(-wheelDeltaY * WHEEL_LOG_PER_UNIT);
  return Math.min(maxPpm, Math.max(minPpm, next));
}

/** Ease ppm towards its target in log space. `rate` is per second; frame-rate independent. */
export function easeZoom(ppm: number, target: number, dt: number, rate = 12): number {
  const k = 1 - Math.exp(-rate * Math.max(dt, 0));
  return Math.exp(Math.log(ppm) + (Math.log(target) - Math.log(ppm)) * k);
}

// --- Orientation -------------------------------------------------------------------------------

/** View half-height as a fraction of distance-from-centre below which up locks to local vertical. */
export const FOLLOW_LOCK = 0.04;
/** ...and above which the orientation is frozen. */
export const FOLLOW_FREE = 0.6;

/**
 * How strongly the camera follows the local vertical: 1 = locked, 0 = frozen. A smoothstep in
 * log space of (view half-height / distance from the body's centre).
 */
export function followFactor(viewHalfHeight: number, distance: number): number {
  if (distance <= 0) return 1;
  const span = viewHalfHeight / distance;
  if (span <= FOLLOW_LOCK) return 1;
  if (span >= FOLLOW_FREE) return 0;
  const t = Math.log(span / FOLLOW_LOCK) / Math.log(FOLLOW_FREE / FOLLOW_LOCK);
  return 1 - smoothstep(t);
}

/**
 * Next camera up angle.
 * - `prevUp`: last frame's up angle.
 * - `prevVertical` / `vertical`: polar angle of the local vertical last frame and now.
 * - `follow`: followFactor() for this frame.
 * - `dt`: seconds since last frame.
 */
export function nextUpAngle(
  prevUp: number,
  prevVertical: number,
  vertical: number,
  follow: number,
  dt: number,
): number {
  if (follow >= 1) {
    // Locked. Converge quickly but smoothly if we were away from vertical (after zooming back in).
    const gap = wrapPi(vertical - (prevUp + wrapPi(vertical - prevVertical)));
    if (Math.abs(gap) < 1e-6) return vertical;
    return vertical - gap * Math.exp(-6 * Math.max(dt, 0));
  }
  // Turn with the vertical by a fraction `follow`, then pull towards it.
  let up = prevUp + follow * wrapPi(vertical - prevVertical);
  const pull = 1 - Math.exp(-3 * follow * follow * Math.max(dt, 0));
  up += wrapPi(vertical - up) * pull;
  return wrapPi(up);
}

// --- The camera object ---------------------------------------------------------------------------

/**
 * Camera.upOffset in the star's own sphere of influence: screen-up is a quarter turn CCW from
 * "away from the star", so the star (straight "down" otherwise) is on the left of the screen,
 * clear of the instrument dial at the bottom centre.
 */
export const STAR_UP_OFFSET = Math.PI / 2;

/** Mutable camera used by the flight scene. A thin stateful shell around the pure functions. */
export class Camera implements View {
  centre: Vec2 = { x: 0, y: 0 };
  ppm = 20;
  ppmTarget = 20;
  upAngle = Math.PI / 2;
  width = 800;
  height = 600;
  minPpm = 1e-6;
  /**
   * Screen-up is the local vertical turned CCW by this much (rad). 0 near a planet (ground at
   * the bottom). In the star's own sphere of influence the flight scene sets STAR_UP_OFFSET, so
   * the star sits to one side instead of straight below, behind the instrument dial.
   */
  upOffset = 0;
  private lastVertical: number | null = null;

  /** Snap everything (no easing): used on scene entry and when the followed vessel changes. */
  reset(centre: Vec2, ppm: number): void {
    this.centre = { x: centre.x, y: centre.y };
    this.ppm = this.ppmTarget = Math.min(MAX_PPM, Math.max(this.minPpm, ppm));
    const vertical = Math.atan2(centre.y, centre.x) + this.upOffset;
    this.upAngle = vertical;
    this.lastVertical = vertical;
  }

  /** Set the zoom instantly (debug and tests). */
  setZoom(ppm: number): void {
    this.ppm = this.ppmTarget = Math.min(MAX_PPM, Math.max(this.minPpm, ppm));
  }

  /**
   * Per-frame update. `centre` is in the parent body's frame (body centre at the origin);
   * `bodyRadius` limits the furthest zoom; `wheel` is the wheel deltaY since last frame.
   */
  update(centre: Vec2, bodyRadius: number, width: number, height: number, wheel: number, dt: number): void {
    this.width = width;
    this.height = height;
    this.centre = { x: centre.x, y: centre.y };
    const distance = Math.hypot(centre.x, centre.y);
    this.minPpm = minPpmFor(width, height, distance, bodyRadius);
    this.ppmTarget = applyWheel(this.ppmTarget, wheel, this.minPpm);
    this.ppm = Math.min(MAX_PPM, Math.max(this.minPpm, easeZoom(this.ppm, this.ppmTarget, dt)));

    const vertical = (distance > 0 ? Math.atan2(centre.y, centre.x) : Math.PI / 2) + this.upOffset;
    const prev = this.lastVertical ?? vertical;
    const follow = followFactor(height / 2 / this.ppm, distance);
    this.upAngle = nextUpAngle(this.upAngle, prev, vertical, follow, dt);
    this.lastVertical = vertical;
  }
}
