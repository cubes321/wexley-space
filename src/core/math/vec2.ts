import type { Vec2 } from '../types';

/** Small functional 2D vector helpers. All return new objects; none mutate. */

export const vec = (x: number, y: number): Vec2 => ({ x, y });
export const ZERO: Readonly<Vec2> = Object.freeze({ x: 0, y: 0 });

export const add = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, y: a.y + b.y });
export const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
export const scale = (a: Vec2, s: number): Vec2 => ({ x: a.x * s, y: a.y * s });
export const dot = (a: Vec2, b: Vec2): number => a.x * b.x + a.y * b.y;
/** z-component of the 3D cross product. Positive when b is counter-clockwise from a. */
export const cross = (a: Vec2, b: Vec2): number => a.x * b.y - a.y * b.x;
export const len2 = (a: Vec2): number => a.x * a.x + a.y * a.y;
export const len = (a: Vec2): number => Math.hypot(a.x, a.y);
export const dist = (a: Vec2, b: Vec2): number => Math.hypot(a.x - b.x, a.y - b.y);

/** Unit vector; (0,0) stays (0,0). */
export const normalize = (a: Vec2): Vec2 => {
  const l = Math.hypot(a.x, a.y);
  return l > 0 ? { x: a.x / l, y: a.y / l } : { x: 0, y: 0 };
};

/** Rotate counter-clockwise by `angle` radians. */
export const rotate = (a: Vec2, angle: number): Vec2 => {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return { x: a.x * c - a.y * s, y: a.x * s + a.y * c };
};

/** 90 degrees counter-clockwise. */
export const perp = (a: Vec2): Vec2 => ({ x: -a.y, y: a.x });

export const fromPolar = (r: number, theta: number): Vec2 => ({
  x: r * Math.cos(theta),
  y: r * Math.sin(theta),
});

/** Polar angle of a vector, in (-PI, PI]. */
export const angleOf = (a: Vec2): number => Math.atan2(a.y, a.x);

/** Wrap an angle into (-PI, PI]. */
export const wrapAngle = (a: number): number => {
  const t = (a + Math.PI) % (2 * Math.PI);
  return (t <= 0 ? t + 2 * Math.PI : t) - Math.PI;
};

/** Wrap an angle into [0, 2PI). */
export const wrapAngle2Pi = (a: number): number => {
  const t = a % (2 * Math.PI);
  return t < 0 ? t + 2 * Math.PI : t;
};

export const clamp = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x);

/** The vessel "nose" direction for a given attitude angle (see VesselState.angle). */
export const noseDir = (angle: number): Vec2 => ({ x: -Math.sin(angle), y: Math.cos(angle) });
