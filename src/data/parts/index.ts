import type { PartCatalogue, PartDef } from '../../core/types';

/**
 * The Wexley parts catalogue.
 *
 * Session 0 seeded the six starter parts below. Their NUMBERS are relied on by the starter-rocket
 * budget test (src/data/starterRocket.test.ts): S4 may add parts and improve the pictures, but
 * must not change these six parts' masses, propellant or engine figures in Wave 1.
 *
 * Shapes are polygons in part-local metres: origin at the part centre, +y towards the nose.
 * Radial parts (fins) are drawn for the LEFT side: their inner edge is at local +x.
 */

// Wexley corporate palette.
export const PALETTE = {
  hull: 0xe9e4d8,
  hullShade: 0xc9c3b4,
  orange: 0xf28c28,
  charcoal: 0x3a3f4b,
  steel: 0x8d96a6,
  glass: 0x243447,
  fabric: 0xf2f0ea,
} as const;

/** Rectangle polygon centred at (cx, cy). */
const rect = (w: number, h: number, cx = 0, cy = 0): number[] => [
  cx - w / 2, cy - h / 2,
  cx + w / 2, cy - h / 2,
  cx + w / 2, cy + h / 2,
  cx - w / 2, cy + h / 2,
];

/** Symmetric trapezoid: bottom width, top width, between y0 (bottom) and y1 (top). */
const trapezoid = (bottomW: number, topW: number, y0: number, y1: number): number[] => [
  -bottomW / 2, y0,
  bottomW / 2, y0,
  topW / 2, y1,
  -topW / 2, y1,
];

const stackNodes = (h: number) => [
  { id: 'top', pos: { x: 0, y: h / 2 } },
  { id: 'bottom', pos: { x: 0, y: -h / 2 } },
];

const pod: PartDef = {
  id: 'pod-s',
  name: 'WX-1 "Corner Office" Command Pod',
  description: 'Seats one. Window included, at considerable expense to the board.',
  category: 'command',
  dryMass: 800,
  size: { w: 1.2, h: 1.1 },
  attachNodes: stackNodes(1.1),
  radialAttachable: false,
  acceptsRadial: false,
  resources: {},
  crashTolerance: 14,
  cdA: 0.5,
  reactionWheel: { torque: 5_000 },
  shape: {
    polys: [
      { points: trapezoid(1.2, 0.6, -0.55, 0.55), fill: PALETTE.hull },
      { points: trapezoid(1.2, 1.09, -0.55, -0.35), fill: PALETTE.orange },
      { points: rect(0.3, 0.3, 0, 0.08), fill: PALETTE.glass },
    ],
  },
};

const parachute: PartDef = {
  id: 'chute-s',
  name: 'Golden Parachute Mk1',
  description: 'A generous exit package for the returning employee.',
  category: 'utility',
  dryMass: 100,
  size: { w: 0.6, h: 0.3 },
  attachNodes: [{ id: 'bottom', pos: { x: 0, y: -0.15 } }],
  radialAttachable: false,
  acceptsRadial: false,
  resources: {},
  crashTolerance: 10,
  cdA: 0.05,
  parachute: { deployedCdA: 420, maxSafeSpeed: 250 },
  shape: {
    polys: [
      { points: trapezoid(0.6, 0.4, -0.15, 0.15), fill: PALETTE.orange },
      { points: rect(0.6, 0.06, 0, -0.12), fill: PALETTE.charcoal },
    ],
  },
};

const tank: PartDef = {
  id: 'tank-s-2000',
  name: 'Quarterly Reserve Tank S-2000',
  description: 'Two tonnes of propellant, fully accounted for.',
  category: 'tank',
  dryMass: 250,
  size: { w: 1.2, h: 2.0 },
  attachNodes: stackNodes(2.0),
  radialAttachable: false,
  acceptsRadial: true,
  resources: { liquid: 2_000 },
  crashTolerance: 8,
  cdA: 0.3,
  shape: {
    polys: [
      { points: rect(1.2, 2.0), fill: PALETTE.hull },
      { points: rect(1.2, 0.12, 0, 0.94), fill: PALETTE.hullShade },
      { points: rect(1.2, 0.12, 0, -0.94), fill: PALETTE.hullShade },
      { points: rect(0.16, 1.5, -0.32, 0), fill: PALETTE.orange },
    ],
  },
};

const engine: PartDef = {
  id: 'engine-s-liquid',
  name: 'Synergy 200 Liquid Engine',
  description: 'Leverages combustion to deliver upward-trending outcomes.',
  category: 'engine',
  dryMass: 600,
  size: { w: 1.2, h: 1.5 },
  attachNodes: stackNodes(1.5),
  radialAttachable: false,
  acceptsRadial: false,
  resources: {},
  crashTolerance: 7,
  cdA: 0.3,
  engine: {
    thrustVac: 200_000,
    ispVac: 320,
    ispSL: 270,
    gimbal: (4 * Math.PI) / 180,
    throttleable: true,
    propellant: 'liquid',
  },
  shape: {
    polys: [
      { points: rect(1.2, 0.3, 0, 0.6), fill: PALETTE.steel },
      { points: rect(0.5, 0.35, 0, 0.3), fill: PALETTE.charcoal },
      { points: trapezoid(1.0, 0.4, -0.75, 0.15), fill: PALETTE.charcoal },
      { points: rect(1.0, 0.08, 0, -0.71), fill: PALETTE.steel },
    ],
  },
};

const decoupler: PartDef = {
  id: 'decoupler-s',
  name: 'Restructuring Ring S',
  description: 'Lets go of underperforming stages, effective immediately.',
  category: 'decoupler',
  dryMass: 80,
  size: { w: 1.2, h: 0.4 },
  attachNodes: stackNodes(0.4),
  radialAttachable: false,
  acceptsRadial: false,
  resources: {},
  crashTolerance: 8,
  cdA: 0.1,
  decoupler: { ejectionImpulse: 3_000 },
  shape: {
    polys: [
      { points: rect(1.2, 0.4), fill: PALETTE.charcoal },
      { points: rect(1.2, 0.1, 0, 0), fill: PALETTE.orange },
    ],
  },
};

const fin: PartDef = {
  id: 'fin-s',
  name: 'Stability Initiative Fin',
  description: 'Keeps the pointy end forward-looking.',
  category: 'aero',
  dryMass: 30,
  size: { w: 0.8, h: 1.2 },
  attachNodes: [],
  radialAttachable: true,
  acceptsRadial: false,
  resources: {},
  crashTolerance: 6,
  cdA: 0.15,
  shape: {
    // Left-side fin: root chord along the inner edge at x = +0.4, swept back and outward.
    polys: [
      { points: [0.4, 0.6, 0.4, -0.45, -0.4, -0.6, -0.4, -0.25], fill: PALETTE.orange },
    ],
  },
};

export const STARTER_PARTS: PartDef[] = [pod, parachute, tank, engine, decoupler, fin];

/** Every part in the game, keyed by id. S4 extends this. */
export const PART_CATALOGUE: PartCatalogue = Object.fromEntries(
  [...STARTER_PARTS].map((p) => [p.id, p]),
);
