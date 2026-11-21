import type { AttachNode } from '../../core/types';

/**
 * Shared drawing helpers for part definitions. Every shape is a polygon in part-local metres:
 * origin at the part centre, +y towards the nose. Radial parts are drawn for the LEFT side
 * (their inner edge, the one touching the parent, is at local +x).
 */

// Wexley corporate palette.
export const PALETTE = {
  hull: 0xe9e4d8,
  hullShade: 0xc9c3b4,
  orange: 0xf28c28,
  orangeDark: 0xc8661a,
  charcoal: 0x3a3f4b,
  steel: 0x8d96a6,
  steelLight: 0xb8bfcb,
  glass: 0x243447,
  fabric: 0xf2f0ea,
  memo: 0x5b8fb9,
} as const;

/** Rectangle polygon centred at (cx, cy). */
export const rect = (w: number, h: number, cx = 0, cy = 0): number[] => [
  cx - w / 2, cy - h / 2,
  cx + w / 2, cy - h / 2,
  cx + w / 2, cy + h / 2,
  cx - w / 2, cy + h / 2,
];

/** Symmetric trapezoid centred on x = cx: bottom width, top width, between y0 (bottom) and y1 (top). */
export const trapezoid = (bottomW: number, topW: number, y0: number, y1: number, cx = 0): number[] => [
  cx - bottomW / 2, y0,
  cx + bottomW / 2, y0,
  cx + topW / 2, y1,
  cx - topW / 2, y1,
];

/** Regular polygon approximating a circle. */
export const disc = (r: number, cx = 0, cy = 0, sides = 10): number[] => {
  const pts: number[] = [];
  for (let i = 0; i < sides; i++) {
    const a = (i / sides) * Math.PI * 2;
    pts.push(cx + r * Math.cos(a), cy + r * Math.sin(a));
  }
  return pts;
};

/**
 * Standard top and bottom stack nodes for a part of height h. `size` is the stack diameter class
 * ('S' = 1.2 m, 'M' = 2.0 m); `bottomSize` defaults to the same (adapters differ).
 */
export const stackNodes = (h: number, size: 'S' | 'M' = 'S', bottomSize: 'S' | 'M' = size): AttachNode[] => [
  { id: 'top', pos: { x: 0, y: h / 2 }, size },
  { id: 'bottom', pos: { x: 0, y: -h / 2 }, size: bottomSize },
];
