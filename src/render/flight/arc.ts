/**
 * Pure geometry for drawing a body's limb: which arc is on screen and how finely to sample it.
 * No Pixi here; see planet.ts for the drawing.
 */

/**
 * Half-angle (rad, 0..PI) of the arc of a circle of radius `r` (centred on the body) that lies
 * within `viewR` metres of a camera `distance` metres from the body's centre. 0 if none of it
 * does, PI if all of it does.
 */
export function arcHalfAngle(distance: number, viewR: number, r: number): number {
  if (r <= 0) return 0;
  if (distance + r <= viewR) return Math.PI; // whole circle in view
  if (Math.abs(distance - r) >= viewR) return 0; // circle entirely outside the view disc
  if (distance <= 0) return Math.PI;
  const c = (distance * distance + r * r - viewR * viewR) / (2 * distance * r);
  if (c <= -1) return Math.PI;
  if (c >= 1) return 0;
  return Math.acos(c);
}

/**
 * Half-angle of the visible part of a band of radii [rMin, rMax] (terrain, atmosphere): the
 * widest arc any radius in the band shows. The extremes and the radius nearest the camera are
 * enough because the half-angle is unimodal in r.
 */
export function bandHalfAngle(distance: number, viewR: number, rMin: number, rMax: number): number {
  let best = Math.max(arcHalfAngle(distance, viewR, rMin), arcHalfAngle(distance, viewR, rMax));
  // Widest arc is at r = sqrt(d^2 - viewR^2) (tangent from the camera to the view circle).
  const rt2 = distance * distance - viewR * viewR;
  if (rt2 > 0) {
    const rt = Math.sqrt(rt2);
    if (rt > rMin && rt < rMax) best = Math.max(best, arcHalfAngle(distance, viewR, rt));
  }
  return best;
}

/** Number of samples around the full circle at LOD level 0. Each level doubles it. */
export const BASE_SAMPLES = 1024;

/**
 * Pick a level of detail: the coarsest power-of-two grid whose on-screen spacing is at most
 * `targetPx`, never finer than `minSpacingM` metres along the surface (the terrain has no
 * detail below that).
 */
export function lodLevel(radius: number, ppm: number, targetPx = 3, minSpacingM = 40): number {
  const circumference = 2 * Math.PI * radius;
  const maxLevel = Math.max(0, Math.ceil(Math.log2(circumference / (BASE_SAMPLES * minSpacingM))));
  const wantSamples = (circumference * ppm) / targetPx;
  const level = Math.ceil(Math.log2(Math.max(wantSamples / BASE_SAMPLES, 1)));
  return Math.min(Math.max(level, 0), maxLevel);
}

/** Angular step (rad) of a LOD level. */
export function lodStep(level: number): number {
  return (2 * Math.PI) / (BASE_SAMPLES * 2 ** level);
}

/**
 * Integer grid indices k (sample at surface angle k * step) covering [centre - half, centre +
 * half], padded by one sample each side. Because samples sit on a fixed body-fixed grid they
 * do not slide over the terrain as the camera moves, so the outline does not shimmer.
 * When `half` is PI the result covers exactly one full turn.
 */
export function gridRange(centre: number, half: number, step: number): { k0: number; k1: number; full: boolean } {
  const n = Math.round((2 * Math.PI) / step);
  if (half >= Math.PI) {
    const k0 = Math.floor(centre / step);
    return { k0, k1: k0 + n - 1, full: true };
  }
  const k0 = Math.floor((centre - half) / step) - 1;
  const k1 = Math.ceil((centre + half) / step) + 1;
  if (k1 - k0 + 1 >= n) return { k0, k1: k0 + n - 1, full: true };
  return { k0, k1, full: false };
}
