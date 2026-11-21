import type { PartDef } from '../../core/types';
import { PALETTE, disc, rect, stackNodes, trapezoid } from './shapes';

/**
 * Wave 4b additions to the catalogue (S14): scientific instruments and an antenna for career
 * mode's science. Which experiment each one performs is career data (`src/career/data/science.ts`,
 * keyed by part id); the part definitions need no new field and behave as plain hardware in the
 * simulation.
 *
 * Radial parts are drawn for the LEFT side: their inner edge (the one against the parent) is at
 * local +x.
 */

const thermometer: PartDef = {
  id: 'sci-thermometer',
  name: 'Ambient Sentiment Thermometer',
  description:
    'Takes the temperature of the room, wherever the room happens to be. Readings are filed automatically; nobody has to ask.',
  category: 'utility',
  dryMass: 10,
  size: { w: 0.3, h: 0.6 },
  attachNodes: [],
  radialAttachable: true,
  acceptsRadial: false,
  resources: {},
  crashTolerance: 8,
  cdA: 0.02,
  shape: {
    polys: [
      { points: rect(0.06, 0.5, 0.12, 0), fill: PALETTE.steel },
      { points: rect(0.1, 0.06, 0.05, 0.16), fill: PALETTE.steel },
      { points: rect(0.08, 0.46, 0, 0.04), fill: PALETTE.fabric },
      { points: rect(0.03, 0.3, 0, -0.02), fill: PALETTE.orange },
      { points: disc(0.08, 0, -0.2, 10), fill: PALETTE.orange },
    ],
  },
};

const barometer: PartDef = {
  id: 'sci-barometer',
  name: 'Stakeholder Pressure Gauge',
  description:
    'Measures how much pressure everyone is under. Works only where there is an atmosphere to complain about.',
  category: 'utility',
  dryMass: 15,
  size: { w: 0.4, h: 0.4 },
  attachNodes: [],
  radialAttachable: true,
  acceptsRadial: false,
  resources: {},
  crashTolerance: 8,
  cdA: 0.03,
  shape: {
    polys: [
      { points: rect(0.06, 0.34, 0.17, 0), fill: PALETTE.steel },
      { points: disc(0.15, -0.03, 0, 12), fill: PALETTE.charcoal },
      { points: disc(0.12, -0.03, 0, 12), fill: PALETTE.fabric },
      { points: [-0.04, -0.01, -0.02, -0.01, 0.06, 0.07, 0.05, 0.08], fill: PALETTE.orange },
      { points: rect(0.06, 0.03, -0.03, -0.08), fill: PALETTE.memo },
    ],
  },
};

const materials: PartDef = {
  id: 'sci-materials',
  name: 'Lessons Learned Sample Cabinet',
  description:
    'Opens a drawer of material samples to the environment, then files them under "findings". Landed or in space; not in the air.',
  category: 'utility',
  dryMass: 120,
  size: { w: 1.2, h: 0.5 },
  attachNodes: stackNodes(0.5),
  radialAttachable: false,
  acceptsRadial: true,
  resources: {},
  crashTolerance: 9,
  cdA: 0.25,
  shape: {
    polys: [
      { points: rect(1.2, 0.5), fill: PALETTE.steelLight },
      { points: rect(1.2, 0.06, 0, 0.22), fill: PALETTE.steel },
      { points: rect(1.2, 0.06, 0, -0.22), fill: PALETTE.steel },
      { points: rect(0.62, 0.14, -0.18, 0.08), fill: PALETTE.hull },
      { points: rect(0.62, 0.14, -0.18, -0.09), fill: PALETTE.hull },
      { points: rect(0.16, 0.04, -0.18, 0.08), fill: PALETTE.charcoal },
      { points: rect(0.16, 0.04, -0.18, -0.09), fill: PALETTE.charcoal },
      { points: rect(0.22, 0.28, 0.36, 0), fill: PALETTE.memo },
      { points: rect(0.12, 0.04, 0.36, 0.05), fill: PALETTE.fabric },
    ],
  },
};

const scoop: PartDef = {
  id: 'sci-scoop',
  name: 'Ground Truth Sampling Scoop',
  description:
    'Gathers a handful of the local surface for further discussion. Only works when the vessel has its feet on the ground.',
  category: 'utility',
  dryMass: 40,
  size: { w: 0.5, h: 0.8 },
  attachNodes: [],
  radialAttachable: true,
  acceptsRadial: false,
  resources: {},
  crashTolerance: 8,
  cdA: 0.05,
  shape: {
    polys: [
      { points: rect(0.08, 0.44, 0.21, 0.12), fill: PALETTE.steel },
      { points: [0.17, 0.26, 0.17, 0.16, -0.08, -0.2, -0.13, -0.14], fill: PALETTE.charcoal },
      { points: trapezoid(0.16, 0.3, -0.4, -0.18, -0.08), fill: PALETTE.orange },
      { points: rect(0.3, 0.04, -0.08, -0.2), fill: PALETTE.orangeDark },
    ],
  },
};

const antenna: PartDef = {
  id: 'antenna-s',
  name: 'All-Hands Broadcast Antenna',
  description:
    'Sends every finding to head office the moment it is made, losing about 60% of the nuance on the way. The rest is paid if the vessel comes home.',
  category: 'utility',
  dryMass: 20,
  size: { w: 0.3, h: 1.0 },
  attachNodes: [],
  radialAttachable: true,
  acceptsRadial: false,
  resources: {},
  crashTolerance: 6,
  cdA: 0.04,
  shape: {
    polys: [
      { points: rect(0.08, 0.24, 0.11, -0.36), fill: PALETTE.steel },
      { points: rect(0.2, 0.08, 0.03, -0.3), fill: PALETTE.charcoal },
      { points: rect(0.03, 0.8, 0, 0.06), fill: PALETTE.steelLight },
      { points: trapezoid(0.24, 0.06, 0.24, 0.36, 0), fill: PALETTE.orange },
      { points: disc(0.04, 0, 0.44, 8), fill: PALETTE.orange },
    ],
  },
};

/** Science instruments and the antenna (S14). */
export const WAVE4_PARTS: PartDef[] = [thermometer, barometer, materials, scoop, antenna];
