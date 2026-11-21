import { makeRng } from '../../core/math/rng';

/**
 * Procedural staff-ID portraits (S15, Wave 4b). A face is chosen deterministically from a crew
 * member's id (`faceOf`) and drawn as a list of plain shapes (`drawFace`) in a 100 x 120 box, so
 * any renderer (SVG in the Staff scene, a canvas, a test) can show it. Pure functions, no DOM.
 *
 * The look: a staff ID photo. Plain backdrop, head and shoulders, straight to camera, faintly
 * resigned. Variety comes from head shape, skin, hair (style and colour), brows, mouth, glasses,
 * facial hair, and what they wear: a shirt, sometimes a hi-vis vest, always a lanyard.
 */

export type HeadShape = 'oval' | 'round' | 'long' | 'square';
export type HairStyle = 'bald' | 'crop' | 'side-part' | 'quiff' | 'curly' | 'bob' | 'long' | 'bun';
export type Mouth = 'flat' | 'smile' | 'slight' | 'o';
export type Glasses = 'none' | 'round' | 'square' | 'half';
export type FacialHair = 'none' | 'moustache' | 'beard' | 'stubble';

export interface Face {
  backdrop: string;
  skin: string;
  head: HeadShape;
  hair: HairStyle;
  hairColour: string;
  /** Eye spacing from the centre line (px in the 100 x 120 box). */
  eyeGap: number;
  /** Brow thickness (px). */
  brow: number;
  mouth: Mouth;
  glasses: Glasses;
  facialHair: FacialHair;
  shirt: string;
  /** Hi-vis vest colour, or null for none. */
  vest: string | null;
  lanyard: string;
}

export const BACKDROPS = ['#c9d6df', '#d8d2c4', '#cfd8cc', '#d6cdd6', '#c4cdd8', '#dcd6c8'];
export const SKINS = ['#f3d2b8', '#e8b998', '#d9a27c', '#c08560', '#a26b47', '#87573a', '#6b4430', '#f0c7a6'];
export const HAIR_COLOURS = ['#2b2420', '#4a3426', '#6e4a2e', '#a8743f', '#d0aa6a', '#8c8c8c', '#cfcfcf', '#7a2e1f', '#1c1c24'];
export const SHIRTS = ['#e9ecef', '#b9c8d8', '#5d7189', '#8c9a7a', '#c9b79c', '#4e5a6b', '#dfe7ef', '#a47c6a'];
export const VESTS = ['#d9f23a', '#ff8a2a'];
export const LANYARDS = ['#e8742c', '#2f6fb3', '#2e8b57', '#9b2d3a', '#4b4b55'];

const HEADS: HeadShape[] = ['oval', 'round', 'long', 'square'];
const HAIRS: HairStyle[] = ['bald', 'crop', 'side-part', 'quiff', 'curly', 'bob', 'long', 'bun'];
const MOUTHS: Mouth[] = ['flat', 'flat', 'slight', 'slight', 'smile', 'o'];

/** FNV-1a hash of a string: the seed of a face. */
export function hashId(id: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** The face for a crew member's id: always the same face for the same id. */
export function faceOf(id: string): Face {
  const rng = makeRng(hashId(`wexley-staff-id:${id}`));
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rng() * xs.length)];
  const chance = (p: number) => rng() < p;
  const hair = pick(HAIRS);
  const glassesRoll = rng();
  const facialRoll = rng();
  return {
    backdrop: pick(BACKDROPS),
    skin: pick(SKINS),
    head: pick(HEADS),
    hair,
    hairColour: pick(HAIR_COLOURS),
    eyeGap: 9 + Math.floor(rng() * 4),
    brow: 1.6 + Math.floor(rng() * 3) * 0.7,
    mouth: pick(MOUTHS),
    glasses: glassesRoll < 0.55 ? 'none' : glassesRoll < 0.75 ? 'round' : glassesRoll < 0.92 ? 'square' : 'half',
    facialHair: hair === 'long' || hair === 'bun' || hair === 'bob' || facialRoll < 0.7 ? 'none' : facialRoll < 0.8 ? 'moustache' : facialRoll < 0.92 ? 'beard' : 'stubble',
    shirt: pick(SHIRTS),
    vest: chance(0.25) ? pick(VESTS) : null,
    lanyard: pick(LANYARDS),
  };
}

// --- Drawing data ----------------------------------------------------------------------------------

export interface Paint {
  fill?: string;
  stroke?: string;
  width?: number;
  opacity?: number;
}

export type Shape =
  | ({ kind: 'rect'; x: number; y: number; w: number; h: number; r?: number } & Paint)
  | ({ kind: 'ellipse'; cx: number; cy: number; rx: number; ry: number } & Paint)
  | ({ kind: 'path'; d: string } & Paint);

export const FACE_BOX = { w: 100, h: 120 } as const;

const INK = '#2a2624';

/** Darken a #rrggbb colour by a factor (0..1). */
export function shade(hex: string, k: number): string {
  const n = parseInt(hex.slice(1), 16);
  const ch = (s: number) => Math.max(0, Math.min(255, Math.round(((n >> s) & 255) * k)));
  return `#${((ch(16) << 16) | (ch(8) << 8) | ch(0)).toString(16).padStart(6, '0')}`;
}

/** Head half-width, half-height and the jaw corner for each shape. */
const HEAD_DIMS: Record<HeadShape, { rx: number; ry: number }> = {
  oval: { rx: 19, ry: 24 },
  round: { rx: 21, ry: 22 },
  long: { rx: 17.5, ry: 26 },
  square: { rx: 20, ry: 23 },
};

/** The shapes of a face, back to front, in a 100 x 120 box. */
export function drawFace(f: Face): Shape[] {
  const out: Shape[] = [];
  const cx = 50;
  const cy = 50;
  const { rx, ry } = HEAD_DIMS[f.head];
  const top = cy - ry;
  const hairDark = shade(f.hairColour, 0.75);

  out.push({ kind: 'rect', x: 0, y: 0, w: 100, h: 120, fill: f.backdrop });

  // Hair that falls behind the head.
  if (f.hair === 'long') out.push({ kind: 'path', d: `M${cx - rx - 4} ${cy - 6} Q${cx - rx - 6} ${cy + ry + 14} ${cx - rx + 2} ${cy + ry + 18} L${cx + rx - 2} ${cy + ry + 18} Q${cx + rx + 6} ${cy + ry + 14} ${cx + rx + 4} ${cy - 6} Z`, fill: f.hairColour, stroke: hairDark, width: 1 });
  if (f.hair === 'bob') out.push({ kind: 'path', d: `M${cx - rx - 4} ${cy - 8} Q${cx - rx - 6} ${cy + ry - 2} ${cx - rx + 1} ${cy + ry - 4} L${cx + rx - 1} ${cy + ry - 4} Q${cx + rx + 6} ${cy + ry - 2} ${cx + rx + 4} ${cy - 8} Z`, fill: f.hairColour, stroke: hairDark, width: 1 });
  if (f.hair === 'bun') out.push({ kind: 'ellipse', cx, cy: top - 4, rx: 9, ry: 7, fill: f.hairColour, stroke: hairDark, width: 1 });

  // Shoulders and shirt, collar, neck.
  out.push({ kind: 'path', d: 'M6 120 Q8 96 30 90 L70 90 Q92 96 94 120 Z', fill: f.shirt, stroke: shade(f.shirt, 0.7), width: 1.2 });
  out.push({ kind: 'rect', x: cx - 8, y: cy + ry - 8, w: 16, h: 20, r: 4, fill: shade(f.skin, 0.9) });
  out.push({ kind: 'path', d: `M${cx - 11} 90 L${cx} 101 L${cx + 11} 90 L${cx + 6} 88 L${cx} 95 L${cx - 6} 88 Z`, fill: shade(f.shirt, 1.08), stroke: shade(f.shirt, 0.7), width: 1 });

  // Hi-vis vest with reflective bands.
  if (f.vest) {
    out.push({ kind: 'path', d: 'M10 120 Q12 99 30 92 L40 92 L44 120 Z', fill: f.vest, stroke: shade(f.vest, 0.7), width: 1 });
    out.push({ kind: 'path', d: 'M90 120 Q88 99 70 92 L60 92 L56 120 Z', fill: f.vest, stroke: shade(f.vest, 0.7), width: 1 });
    out.push({ kind: 'rect', x: 13, y: 108, w: 30, h: 4, fill: '#e6e8ea', opacity: 0.9 });
    out.push({ kind: 'rect', x: 57, y: 108, w: 30, h: 4, fill: '#e6e8ea', opacity: 0.9 });
  }

  // Lanyard and badge.
  out.push({ kind: 'path', d: `M${cx - 13} 90 L${cx - 3} 110 M${cx + 13} 90 L${cx + 3} 110`, stroke: f.lanyard, width: 3 });
  out.push({ kind: 'rect', x: cx - 7, y: 108, w: 14, h: 12, r: 1.5, fill: '#f6f4ee', stroke: shade(f.lanyard, 0.7), width: 1 });
  out.push({ kind: 'rect', x: cx - 4.5, y: 111, w: 9, h: 2, fill: f.lanyard });

  // Ears, then the head.
  out.push({ kind: 'ellipse', cx: cx - rx, cy: cy + 2, rx: 3.5, ry: 5.5, fill: shade(f.skin, 0.93), stroke: shade(f.skin, 0.72), width: 1 });
  out.push({ kind: 'ellipse', cx: cx + rx, cy: cy + 2, rx: 3.5, ry: 5.5, fill: shade(f.skin, 0.93), stroke: shade(f.skin, 0.72), width: 1 });
  if (f.head === 'square') {
    out.push({ kind: 'rect', x: cx - rx, y: top, w: rx * 2, h: ry * 2, r: 11, fill: f.skin, stroke: shade(f.skin, 0.72), width: 1.2 });
  } else {
    out.push({ kind: 'ellipse', cx, cy, rx, ry, fill: f.skin, stroke: shade(f.skin, 0.72), width: 1.2 });
  }

  // Facial hair (under the features).
  if (f.facialHair === 'beard') out.push({ kind: 'path', d: `M${cx - rx + 2} ${cy + 2} Q${cx - rx + 4} ${cy + ry + 4} ${cx} ${cy + ry + 3} Q${cx + rx - 4} ${cy + ry + 4} ${cx + rx - 2} ${cy + 2} Q${cx} ${cy + 16} ${cx - rx + 2} ${cy + 2} Z`, fill: f.hairColour, opacity: 0.95 });
  if (f.facialHair === 'stubble') out.push({ kind: 'path', d: `M${cx - rx + 3} ${cy + 4} Q${cx} ${cy + ry + 6} ${cx + rx - 3} ${cy + 4} Q${cx} ${cy + 18} ${cx - rx + 3} ${cy + 4} Z`, fill: f.hairColour, opacity: 0.28 });

  // Eyes and brows.
  const ey = cy - 1;
  for (const s of [-1, 1]) {
    const ex = cx + s * f.eyeGap;
    out.push({ kind: 'ellipse', cx: ex, cy: ey, rx: 2.1, ry: 2.4, fill: INK });
    out.push({ kind: 'path', d: `M${ex - 4.5} ${ey - 6.5 + (s > 0 ? 0.4 : 0)} Q${ex} ${ey - 8} ${ex + 4.5} ${ey - 6.2}`, stroke: shade(f.hairColour === '#cfcfcf' ? '#8c8c8c' : f.hairColour, 0.9), width: f.brow });
  }

  // Nose and mouth.
  out.push({ kind: 'path', d: `M${cx + 0.5} ${ey + 3} Q${cx + 3.5} ${ey + 9} ${cx - 1} ${ey + 10}`, stroke: shade(f.skin, 0.65), width: 1.3 });
  const my = cy + ry * 0.55;
  if (f.mouth === 'flat') out.push({ kind: 'path', d: `M${cx - 5} ${my} L${cx + 5} ${my}`, stroke: INK, width: 1.5 });
  if (f.mouth === 'slight') out.push({ kind: 'path', d: `M${cx - 5.5} ${my - 0.5} Q${cx} ${my + 2} ${cx + 5.5} ${my - 0.5}`, stroke: INK, width: 1.5 });
  if (f.mouth === 'smile') out.push({ kind: 'path', d: `M${cx - 7} ${my - 1.5} Q${cx} ${my + 5} ${cx + 7} ${my - 1.5}`, stroke: INK, width: 1.6 });
  if (f.mouth === 'o') out.push({ kind: 'ellipse', cx, cy: my + 0.5, rx: 2.2, ry: 2.6, fill: '#5a2f2a' });
  if (f.facialHair === 'moustache') out.push({ kind: 'path', d: `M${cx - 8} ${my - 2} Q${cx} ${my - 7} ${cx + 8} ${my - 2} Q${cx} ${my - 3.5} ${cx - 8} ${my - 2} Z`, fill: f.hairColour });

  // Glasses.
  if (f.glasses !== 'none') {
    const frame = { stroke: '#2c2a2a', width: 1.4, fill: '#ffffff', opacity: 0.85 };
    for (const s of [-1, 1]) {
      const gx = cx + s * f.eyeGap;
      if (f.glasses === 'round') out.push({ kind: 'ellipse', cx: gx, cy: ey, rx: 5.6, ry: 5.2, ...frame, opacity: 0.35 });
      else if (f.glasses === 'square') out.push({ kind: 'rect', x: gx - 6, y: ey - 4.5, w: 12, h: 9, r: 1.5, ...frame, opacity: 0.35 });
      else out.push({ kind: 'path', d: `M${gx - 6} ${ey} L${gx - 6} ${ey + 3} Q${gx} ${ey + 6} ${gx + 6} ${ey + 3} L${gx + 6} ${ey} Z`, ...frame, opacity: 0.35 });
    }
    out.push({ kind: 'path', d: `M${cx - f.eyeGap + 5.5} ${ey - 0.5} Q${cx} ${ey - 3} ${cx + f.eyeGap - 5.5} ${ey - 0.5}`, stroke: '#2c2a2a', width: 1.3 });
  }

  // Hair on top of the head.
  const hairPaint = { fill: f.hairColour, stroke: hairDark, width: 1 };
  switch (f.hair) {
    case 'bald':
      out.push({ kind: 'path', d: `M${cx - rx + 1} ${cy - 3} Q${cx - rx - 1} ${cy + 6} ${cx - rx + 2} ${cy + 8} L${cx - rx + 4} ${cy - 3} Z M${cx + rx - 1} ${cy - 3} Q${cx + rx + 1} ${cy + 6} ${cx + rx - 2} ${cy + 8} L${cx + rx - 4} ${cy - 3} Z`, ...hairPaint });
      break;
    case 'crop':
      out.push({ kind: 'path', d: `M${cx - rx} ${cy - 4} Q${cx - rx} ${top - 3} ${cx} ${top - 3} Q${cx + rx} ${top - 3} ${cx + rx} ${cy - 4} Q${cx} ${top + 6} ${cx - rx} ${cy - 4} Z`, ...hairPaint });
      break;
    case 'side-part':
      out.push({ kind: 'path', d: `M${cx - rx - 1} ${cy - 2} Q${cx - rx - 2} ${top - 4} ${cx - 4} ${top - 4} Q${cx + rx + 3} ${top - 4} ${cx + rx + 1} ${cy - 2} Q${cx + rx - 2} ${top + 8} ${cx - 6} ${top + 5} Q${cx - rx + 2} ${top + 10} ${cx - rx - 1} ${cy - 2} Z`, ...hairPaint });
      break;
    case 'quiff':
      out.push({ kind: 'path', d: `M${cx - rx} ${cy - 4} Q${cx - rx - 2} ${top - 2} ${cx - 6} ${top - 8} Q${cx + 10} ${top - 12} ${cx + rx + 1} ${top + 2} Q${cx + rx + 1} ${cy - 6} ${cx + rx} ${cy - 4} Q${cx} ${top + 7} ${cx - rx} ${cy - 4} Z`, ...hairPaint });
      break;
    case 'curly':
      for (let i = 0; i < 7; i++) {
        const a = Math.PI * (1.05 + (i / 6) * 0.9);
        out.push({ kind: 'ellipse', cx: cx + Math.cos(a) * (rx + 1), cy: cy - 4 + Math.sin(a) * (ry + 1), rx: 7, ry: 6.5, ...hairPaint });
      }
      break;
    case 'bob':
    case 'long':
    case 'bun':
      out.push({ kind: 'path', d: `M${cx - rx - 2} ${cy - 1} Q${cx - rx - 2} ${top - 4} ${cx} ${top - 4} Q${cx + rx + 2} ${top - 4} ${cx + rx + 2} ${cy - 1} Q${cx + 8} ${top + 9} ${cx - 2} ${top + 5} Q${cx - rx + 2} ${top + 9} ${cx - rx - 2} ${cy - 1} Z`, ...hairPaint });
      break;
  }
  return out;
}
