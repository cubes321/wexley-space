import type { PartDef } from '../../core/types';
import { PALETTE, disc, rect, stackNodes, trapezoid } from './shapes';

/**
 * Wave 1 additions to the catalogue (S4). Two sizes: "S" (1.2 m across) and "M" (2.0 m).
 * Numbers are first-pass and may be retuned by S5 in Wave 2.
 */

const DEG = Math.PI / 180;

const podM: PartDef = {
  id: 'pod-m',
  name: 'WX-3 "Boardroom" Command Pod',
  description: 'Seats three, so that every decision can be made by committee at altitude.',
  category: 'command',
  dryMass: 2_600,
  size: { w: 2.0, h: 1.6 },
  attachNodes: stackNodes(1.6, 'M'),
  radialAttachable: false,
  acceptsRadial: false,
  resources: {},
  crashTolerance: 14,
  cdA: 1.0,
  reactionWheel: { torque: 15_000 },
  shape: {
    polys: [
      { points: trapezoid(2.0, 1.0, -0.8, 0.8), fill: PALETTE.hull },
      { points: trapezoid(2.0, 1.81, -0.8, -0.5), fill: PALETTE.orange },
      { points: rect(0.6, 0.08, 0, 0.76), fill: PALETTE.steel },
      { points: rect(0.22, 0.26, -0.42, 0.08), fill: PALETTE.glass },
      { points: rect(0.22, 0.26, 0, 0.08), fill: PALETTE.glass },
      { points: rect(0.22, 0.26, 0.42, 0.08), fill: PALETTE.glass },
    ],
  },
};

const probe: PartDef = {
  id: 'probe-s',
  name: 'Remote Oversight Unit',
  description: 'Manages the vessel from a safe distance, as all good management does. No seats.',
  category: 'command',
  dryMass: 120,
  size: { w: 1.2, h: 0.5 },
  attachNodes: stackNodes(0.5),
  radialAttachable: false,
  acceptsRadial: false,
  resources: {},
  crashTolerance: 10,
  cdA: 0.3,
  reactionWheel: { torque: 2_000 },
  shape: {
    polys: [
      { points: rect(1.2, 0.5), fill: PALETTE.charcoal },
      { points: rect(1.0, 0.3), fill: PALETTE.steel },
      { points: rect(0.5, 0.1, 0, 0.05), fill: PALETTE.glass },
      { points: disc(0.06, 0.38, 0.05, 8), fill: PALETTE.orange },
    ],
  },
};

const tankS1000: PartDef = {
  id: 'tank-s-1000',
  name: 'Quarterly Reserve Tank S-1000',
  description: 'Half the reserve, for projects whose budget has been reprioritised.',
  category: 'tank',
  dryMass: 130,
  size: { w: 1.2, h: 1.0 },
  attachNodes: stackNodes(1.0),
  radialAttachable: false,
  acceptsRadial: true,
  resources: { liquid: 1_000 },
  crashTolerance: 8,
  cdA: 0.3,
  shape: {
    polys: [
      { points: rect(1.2, 1.0), fill: PALETTE.hull },
      { points: rect(1.2, 0.1, 0, 0.45), fill: PALETTE.hullShade },
      { points: rect(1.2, 0.1, 0, -0.45), fill: PALETTE.hullShade },
      { points: rect(0.16, 0.6, -0.32, 0), fill: PALETTE.orange },
    ],
  },
};

const tankM6000: PartDef = {
  id: 'tank-m-6000',
  name: 'Fiscal Year Tank M-6000',
  description: 'Twelve months of propellant, front-loaded into the first two minutes.',
  category: 'tank',
  dryMass: 700,
  size: { w: 2.0, h: 2.2 },
  attachNodes: stackNodes(2.2, 'M'),
  radialAttachable: false,
  acceptsRadial: true,
  resources: { liquid: 6_000 },
  crashTolerance: 8,
  cdA: 0.8,
  shape: {
    polys: [
      { points: rect(2.0, 2.2), fill: PALETTE.hull },
      { points: rect(2.0, 0.14, 0, 1.03), fill: PALETTE.hullShade },
      { points: rect(2.0, 0.14, 0, -1.03), fill: PALETTE.hullShade },
      { points: rect(0.14, 1.9, 0.62, 0), fill: PALETTE.hullShade },
      { points: rect(0.24, 1.6, -0.55, 0), fill: PALETTE.orange },
      { points: rect(0.24, 0.24, -0.55, 0.62), fill: PALETTE.memo },
    ],
  },
};

const engineVac: PartDef = {
  id: 'engine-s-vac',
  name: 'Long Horizon 60 Vacuum Engine',
  description: 'Efficient, patient and largely useless at sea level. Thinks in five-year plans.',
  category: 'engine',
  dryMass: 250,
  size: { w: 1.2, h: 1.3 },
  attachNodes: stackNodes(1.3),
  radialAttachable: false,
  acceptsRadial: false,
  resources: {},
  crashTolerance: 6,
  cdA: 0.3,
  engine: {
    thrustVac: 60_000,
    ispVac: 345,
    ispSL: 120,
    gimbal: 2 * DEG,
    throttleable: true,
    propellant: 'liquid',
  },
  shape: {
    polys: [
      { points: rect(1.2, 0.2, 0, 0.55), fill: PALETTE.steel },
      { points: rect(0.36, 0.3, 0, 0.3), fill: PALETTE.charcoal },
      { points: trapezoid(1.1, 0.26, -0.65, 0.15), fill: PALETTE.steelLight },
      { points: trapezoid(0.8, 0.2, -0.6, 0.12), fill: PALETTE.charcoal },
      { points: rect(1.1, 0.06, 0, -0.62), fill: PALETTE.orange },
    ],
  },
};

const engineLifter: PartDef = {
  id: 'engine-m-liquid',
  name: 'Synergy 600 "Big Picture" Lifter',
  description: 'Two combustion chambers aligned behind a single shared vision.',
  category: 'engine',
  dryMass: 1_600,
  size: { w: 2.0, h: 2.0 },
  attachNodes: stackNodes(2.0, 'M'),
  radialAttachable: false,
  acceptsRadial: false,
  resources: {},
  crashTolerance: 7,
  cdA: 0.8,
  engine: {
    thrustVac: 650_000,
    ispVac: 300,
    ispSL: 275,
    gimbal: 5 * DEG,
    throttleable: true,
    propellant: 'liquid',
  },
  shape: {
    polys: [
      { points: rect(2.0, 0.4, 0, 0.8), fill: PALETTE.steel },
      { points: rect(1.3, 0.5, 0, 0.35), fill: PALETTE.charcoal },
      { points: rect(1.3, 0.08, 0, 0.35), fill: PALETTE.orange },
      { points: trapezoid(0.9, 0.36, -1.0, 0.1, -0.5), fill: PALETTE.charcoal },
      { points: trapezoid(0.9, 0.36, -1.0, 0.1, 0.5), fill: PALETTE.charcoal },
      { points: rect(0.9, 0.08, -0.5, -0.96), fill: PALETTE.steel },
      { points: rect(0.9, 0.08, 0.5, -0.96), fill: PALETTE.steel },
    ],
  },
};

const booster: PartDef = {
  id: 'booster-s-solid',
  name: 'Quick Win SRB',
  description:
    'Delivers immediate, highly visible results and cannot be switched off. Attach to the side.',
  category: 'engine',
  dryMass: 700,
  size: { w: 1.0, h: 4.0 },
  attachNodes: stackNodes(4.0),
  radialAttachable: true,
  acceptsRadial: true,
  resources: { solid: 4_500 },
  crashTolerance: 8,
  cdA: 0.25,
  engine: {
    thrustVac: 240_000,
    ispVac: 230,
    ispSL: 205,
    gimbal: 0,
    throttleable: false,
    propellant: 'solid',
  },
  shape: {
    polys: [
      { points: rect(1.0, 3.5, 0, 0.25), fill: PALETTE.hull },
      { points: rect(1.0, 0.1, 0, 1.95), fill: PALETTE.hullShade },
      { points: rect(1.0, 0.24, 0, 1.4), fill: PALETTE.orange },
      { points: rect(1.0, 0.24, 0, 0.2), fill: PALETTE.orange },
      { points: rect(1.0, 0.24, 0, -1.0), fill: PALETTE.orange },
      { points: rect(0.12, 3.3, 0.3, 0.25), fill: PALETTE.hullShade },
      { points: trapezoid(0.8, 0.5, -2.0, -1.5), fill: PALETTE.charcoal },
    ],
  },
};

const radialDecoupler: PartDef = {
  id: 'decoupler-radial',
  name: 'Spin-off Bracket',
  description: 'Attach to the side of a tank, then attach a booster to it. Divests on request.',
  category: 'decoupler',
  dryMass: 60,
  size: { w: 0.3, h: 1.0 },
  attachNodes: [],
  radialAttachable: true,
  acceptsRadial: true,
  resources: {},
  crashTolerance: 8,
  cdA: 0.05,
  decoupler: { ejectionImpulse: 1_500 },
  shape: {
    // Left-side bracket: inner edge at x = +0.15 against the parent.
    polys: [
      { points: rect(0.3, 1.0), fill: PALETTE.charcoal },
      { points: rect(0.08, 1.0, 0.11, 0), fill: PALETTE.steel },
      { points: rect(0.3, 0.12, 0, 0.3), fill: PALETTE.orange },
      { points: rect(0.3, 0.12, 0, -0.3), fill: PALETTE.orange },
    ],
  },
};

const decouplerM: PartDef = {
  id: 'decoupler-m',
  name: 'Restructuring Ring M',
  description: 'For larger reorganisations. Severance impulse scaled to match.',
  category: 'decoupler',
  dryMass: 200,
  size: { w: 2.0, h: 0.5 },
  attachNodes: stackNodes(0.5, 'M'),
  radialAttachable: false,
  acceptsRadial: false,
  resources: {},
  crashTolerance: 8,
  cdA: 0.3,
  decoupler: { ejectionImpulse: 8_000 },
  shape: {
    polys: [
      { points: rect(2.0, 0.5), fill: PALETTE.charcoal },
      { points: rect(2.0, 0.12, 0, 0), fill: PALETTE.orange },
    ],
  },
};

const noseCone: PartDef = {
  id: 'nose-s',
  name: 'Thought Leadership Nose Cone',
  description: 'Goes first, takes the credit, reduces drag. Mounts on top of a stack.',
  category: 'aero',
  dryMass: 60,
  size: { w: 1.2, h: 1.0 },
  attachNodes: [{ id: 'bottom', pos: { x: 0, y: -0.5 }, size: 'S' }],
  radialAttachable: false,
  acceptsRadial: false,
  resources: {},
  crashTolerance: 10,
  cdA: 0.08,
  shape: {
    polys: [
      {
        points: [
          -0.6, -0.5, 0.6, -0.5, 0.56, -0.1, 0.44, 0.16, 0.26, 0.38, 0, 0.5, -0.26, 0.38,
          -0.44, 0.16, -0.56, -0.1,
        ],
        fill: PALETTE.hull,
      },
      { points: trapezoid(1.2, 1.18, -0.5, -0.38), fill: PALETTE.orange },
      { points: disc(0.05, 0, 0.44, 8), fill: PALETTE.charcoal },
    ],
  },
};

const legs: PartDef = {
  id: 'legs-s',
  name: 'Soft Landing Assurance Leg',
  description:
    'Guarantees a soft landing for the vessel, if not for its staff. Fit in pairs, low down; deploys when staged.',
  category: 'landing',
  dryMass: 60,
  size: { w: 0.4, h: 2.4 },
  attachNodes: [],
  radialAttachable: true,
  acceptsRadial: false,
  resources: {},
  // Stowed it is a folded strut; deployed it takes landingLeg.maxTouchdownSpeed (S9).
  crashTolerance: 8,
  cdA: 0.1,
  landingLeg: {
    maxTouchdownSpeed: 12,
    deployTime: 1.5,
    hinge: { x: 0.02, y: -0.95 },
    deployAngle: 2.6,
    foot: { x: 0.02, y: 0.6 },
    footHalfWidth: 0.16,
    strutPolys: 2,
  },
  shape: {
    // Left-side leg: housing against the parent at x = +0.2; the strut is folded up beside it with
    // its foot at the top, and swings down and out about the hinge when deployed.
    polys: [
      { points: rect(0.14, 2.3, 0.13, 0), fill: PALETTE.steel },
      { points: rect(0.14, 0.12, 0.13, 1.08), fill: PALETTE.orange },
      { points: disc(0.07, 0.02, -0.95, 8), fill: PALETTE.charcoal },
      // Strut (swings) and foot pad (moves with the foot, stays level).
      { points: rect(0.08, 1.55, 0.02, -0.175), fill: PALETTE.charcoal },
      { points: rect(0.32, 0.08, 0.02, 0.6), fill: PALETTE.orange },
    ],
  },
};

const reactionWheel: PartDef = {
  id: 'wheel-s',
  name: 'Alignment Workshop Reaction Wheel',
  description: 'Gets everyone pointing in the same direction. Mandatory attendance.',
  category: 'utility',
  dryMass: 150,
  size: { w: 1.2, h: 0.4 },
  attachNodes: stackNodes(0.4),
  radialAttachable: false,
  acceptsRadial: false,
  resources: {},
  crashTolerance: 8,
  cdA: 0.3,
  reactionWheel: { torque: 12_000 },
  shape: {
    polys: [
      { points: rect(1.2, 0.4), fill: PALETTE.charcoal },
      { points: rect(1.2, 0.06, 0, 0.17), fill: PALETTE.steel },
      { points: rect(1.2, 0.06, 0, -0.17), fill: PALETTE.steel },
      { points: disc(0.13, 0, 0, 10), fill: PALETTE.steelLight },
      { points: disc(0.05, 0, 0, 8), fill: PALETTE.orange },
    ],
  },
};

const adapter: PartDef = {
  id: 'adapter-sm',
  name: 'Cross-Functional Adapter S-M',
  description: 'Bridges a 2.0 m department below with a 1.2 m department above.',
  category: 'structural',
  dryMass: 120,
  size: { w: 2.0, h: 0.8 },
  attachNodes: stackNodes(0.8, 'S', 'M'),
  radialAttachable: false,
  acceptsRadial: false,
  resources: {},
  crashTolerance: 8,
  cdA: 0.6,
  shape: {
    polys: [
      { points: trapezoid(2.0, 1.2, -0.4, 0.4), fill: PALETTE.hull },
      { points: trapezoid(2.0, 1.85, -0.4, -0.25), fill: PALETTE.hullShade },
      { points: trapezoid(1.3, 1.2, 0.3, 0.4), fill: PALETTE.orange },
    ],
  },
};

/** The parts added in Wave 1, in palette order within each category. */
export const WAVE1_PARTS: PartDef[] = [
  probe,
  podM,
  tankS1000,
  tankM6000,
  engineVac,
  engineLifter,
  booster,
  decouplerM,
  radialDecoupler,
  noseCone,
  adapter,
  legs,
  reactionWheel,
];
