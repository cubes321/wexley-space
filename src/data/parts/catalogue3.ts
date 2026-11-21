import type { PartDef } from '../../core/types';
import { PALETTE, disc, rect, stackNodes, trapezoid } from './shapes';

/**
 * Wave 3 additions to the catalogue (S9): what a landing on Pip needs, and a drogue that makes a
 * heavy re-entry less of a negotiation.
 */

const DEG = Math.PI / 180;

const legsM: PartDef = {
  id: 'legs-m',
  name: 'Firm Footing Assurance Leg L',
  description:
    'For heavier commitments. A wider stance and a stiffer spine than its predecessor. Deploys when staged.',
  category: 'landing',
  dryMass: 140,
  size: { w: 0.6, h: 3.4 },
  attachNodes: [],
  radialAttachable: true,
  acceptsRadial: false,
  resources: {},
  crashTolerance: 10,
  cdA: 0.15,
  landingLeg: {
    maxTouchdownSpeed: 15,
    deployTime: 2,
    hinge: { x: 0.03, y: -1.35 },
    deployAngle: 2.6,
    foot: { x: 0.03, y: 0.85 },
    footHalfWidth: 0.25,
    strutPolys: 2,
  },
  shape: {
    polys: [
      { points: rect(0.22, 3.3, 0.19, 0), fill: PALETTE.steel },
      { points: rect(0.22, 0.16, 0.19, 1.55), fill: PALETTE.orange },
      { points: rect(0.22, 0.1, 0.19, -0.4), fill: PALETTE.hullShade },
      { points: disc(0.1, 0.03, -1.35, 8), fill: PALETTE.charcoal },
      { points: rect(0.12, 2.2, 0.03, -0.25), fill: PALETTE.charcoal },
      { points: rect(0.5, 0.1, 0.03, 0.85), fill: PALETTE.orange },
    ],
  },
};

const landerTank: PartDef = {
  id: 'tank-s-400',
  name: 'Petty Cash Tank S-400',
  description: 'A modest float of propellant for small, discretionary descents. Receipts required.',
  category: 'tank',
  dryMass: 60,
  size: { w: 1.2, h: 0.6 },
  attachNodes: stackNodes(0.6),
  radialAttachable: false,
  acceptsRadial: true,
  resources: { liquid: 400 },
  crashTolerance: 9,
  cdA: 0.25,
  shape: {
    polys: [
      { points: rect(1.2, 0.6), fill: PALETTE.hull },
      { points: rect(1.2, 0.08, 0, 0.26), fill: PALETTE.hullShade },
      { points: rect(1.2, 0.08, 0, -0.26), fill: PALETTE.hullShade },
      { points: rect(0.36, 0.14, -0.3, 0), fill: PALETTE.memo },
    ],
  },
};

const landerEngine: PartDef = {
  id: 'engine-s-lander',
  name: 'Incremental Gains 20 Lander Engine',
  description:
    'Delivers modest, sustainable growth. Throttles down further than morale. Poor at sea level.',
  category: 'engine',
  dryMass: 150,
  size: { w: 1.2, h: 0.7 },
  attachNodes: stackNodes(0.7),
  radialAttachable: false,
  acceptsRadial: false,
  resources: {},
  crashTolerance: 9,
  cdA: 0.25,
  engine: {
    thrustVac: 20_000,
    ispVac: 315,
    ispSL: 190,
    gimbal: 5 * DEG,
    throttleable: true,
    propellant: 'liquid',
  },
  shape: {
    polys: [
      { points: rect(1.2, 0.16, 0, 0.27), fill: PALETTE.steel },
      { points: rect(0.3, 0.16, 0, 0.11), fill: PALETTE.charcoal },
      { points: trapezoid(0.6, 0.24, -0.35, 0.03), fill: PALETTE.charcoal },
      { points: rect(0.6, 0.05, 0, -0.325), fill: PALETTE.orange },
    ],
  },
};

const drogue: PartDef = {
  id: 'chute-drogue',
  name: 'Silver Parachute Drogue',
  description:
    'A smaller package for a faster exit. Survives speeds that would void the Golden Parachute, and slows you down only somewhat. Stacks under a main chute.',
  category: 'utility',
  dryMass: 60,
  size: { w: 1.2, h: 0.3 },
  attachNodes: stackNodes(0.3),
  radialAttachable: false,
  acceptsRadial: false,
  resources: {},
  crashTolerance: 10,
  cdA: 0.05,
  parachute: { deployedCdA: 30, maxSafeSpeed: 1_000 },
  shape: {
    polys: [
      { points: rect(1.2, 0.3), fill: PALETTE.charcoal },
      { points: rect(0.7, 0.2, 0, 0), fill: PALETTE.steelLight },
      { points: rect(0.7, 0.06, 0, 0), fill: PALETTE.orange },
    ],
  },
};

const adapterMS: PartDef = {
  id: 'adapter-ms',
  name: 'Rightsizing Adapter M-S',
  description: 'Bridges a 2.0 m department above with a 1.2 m department below. Nobody is being let go.',
  category: 'structural',
  dryMass: 120,
  size: { w: 2.0, h: 0.8 },
  attachNodes: stackNodes(0.8, 'M', 'S'),
  radialAttachable: false,
  acceptsRadial: false,
  resources: {},
  crashTolerance: 8,
  cdA: 0.6,
  shape: {
    polys: [
      { points: trapezoid(1.2, 2.0, -0.4, 0.4), fill: PALETTE.hull },
      { points: trapezoid(1.85, 2.0, 0.25, 0.4), fill: PALETTE.hullShade },
      { points: trapezoid(1.2, 1.3, -0.4, -0.3), fill: PALETTE.orange },
    ],
  },
};

/** The parts added in Wave 3, in palette order within each category. */
export const WAVE3_PARTS: PartDef[] = [landerTank, landerEngine, drogue, adapterMS, legsM];
