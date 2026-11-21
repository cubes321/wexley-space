import type { TechNode } from '../tech';

/**
 * The tech tree (S14, Wave 4b): Research & Development's proposals. Costs are science points.
 *
 * The natural route: instruments and a probe core first; boosters, bigger tanks and the efficient
 * vacuum engine for reaching Pip; legs and the lander kit for landing there; medium-size parts
 * for going further. Every catalogue part belongs to exactly one node or to `STARTING_PARTS`
 * (a test enforces it).
 */

/**
 * Approved on day one: everything the reference rocket "Intern One" uses, so a new career can
 * launch it at once, and the thermometer, so the first flight can bring something home.
 */
export const STARTING_PARTS: string[] = ['pod-s', 'chute-s', 'tank-s-2000', 'engine-s-liquid', 'decoupler-s', 'fin-s', 'sci-thermometer'];

export const TECH_NODES: TechNode[] = [
  {
    id: 'measurement-culture',
    name: 'Measurement Culture',
    description: 'What gets measured gets managed. What gets managed gets a pressure gauge.',
    cost: 10,
    requires: [],
    parts: ['sci-barometer'],
  },
  {
    id: 'streamlining',
    name: 'Streamlining Initiative',
    description: 'A review of how the rocket meets the air, and a smaller tank for leaner projects.',
    cost: 10,
    requires: [],
    parts: ['nose-s', 'tank-s-1000'],
  },
  {
    id: 'remote-oversight',
    name: 'Remote Oversight',
    description: 'Management from a safe distance: a probe core that needs no chair, and a reaction wheel to keep it on message.',
    cost: 25,
    requires: ['measurement-culture'],
    parts: ['probe-s', 'wheel-s'],
  },
  {
    id: 'internal-comms',
    name: 'Internal Communications',
    description: 'Findings sent to head office as they happen. Some nuance is lost in transmission; head office prefers it that way.',
    cost: 30,
    requires: ['measurement-culture'],
    parts: ['antenna-s'],
  },
  {
    id: 'quick-wins',
    name: 'Quick Wins Programme',
    description: 'Solid boosters for results this quarter, and the brackets to let them go afterwards.',
    cost: 20,
    requires: ['streamlining'],
    parts: ['booster-s-solid', 'decoupler-radial'],
  },
  {
    id: 'duty-of-care',
    name: 'Duty of Care',
    description: 'A drogue parachute, after Legal reviewed the arrival speeds of recent returns.',
    cost: 20,
    requires: ['streamlining'],
    parts: ['chute-drogue'],
  },
  {
    id: 'materials-review',
    name: 'Materials Review',
    description: 'A cabinet of samples exposed to the elements, landed or in space. The findings are filed in triplicate.',
    cost: 45,
    requires: ['remote-oversight'],
    parts: ['sci-materials'],
  },
  {
    id: 'long-horizon',
    name: 'Long-Horizon Planning',
    description: 'An efficient vacuum engine for strategies that only pay off well above the weather.',
    cost: 35,
    requires: ['quick-wins'],
    parts: ['engine-s-vac'],
  },
  {
    id: 'fiscal-growth',
    name: 'Fiscal Growth',
    description: 'A medium tank and the adapters to fit it, for budgets that have outgrown 1.2 metres.',
    cost: 40,
    requires: ['quick-wins'],
    parts: ['tank-m-6000', 'adapter-sm', 'adapter-ms'],
  },
  {
    id: 'soft-landing',
    name: 'Soft Landing Assurance',
    description: 'Landing legs, so that arrivals elsewhere are a touchdown rather than an incident report.',
    cost: 60,
    requires: ['long-horizon', 'duty-of-care'],
    parts: ['legs-s'],
  },
  {
    id: 'discretionary-descent',
    name: 'Discretionary Descent',
    description: 'A lander engine that throttles down further than morale, and a petty-cash tank to feed it.',
    cost: 80,
    requires: ['soft-landing'],
    parts: ['tank-s-400', 'engine-s-lander'],
  },
  {
    id: 'ground-truth',
    name: 'Ground Truth',
    description: 'A sampling scoop for what is actually under the vessel, as opposed to what the slides said.',
    cost: 90,
    requires: ['materials-review', 'soft-landing'],
    parts: ['sci-scoop'],
  },
  {
    id: 'big-picture',
    name: 'Big Picture Thinking',
    description: 'A medium lifter and the ring to drop it, for ambitions that no longer fit in a small stack.',
    cost: 180,
    requires: ['fiscal-growth'],
    parts: ['engine-m-liquid', 'decoupler-m'],
  },
  {
    id: 'firm-footing',
    name: 'Firm Footing',
    description: 'Larger landing legs for heavier commitments on other worlds.',
    cost: 260,
    requires: ['discretionary-descent', 'big-picture'],
    parts: ['legs-m'],
  },
  {
    id: 'executive-seating',
    name: 'Executive Seating',
    description: 'A three-seat command pod, so that decisions in deep space can at last be made by committee.',
    cost: 350,
    requires: ['big-picture'],
    parts: ['pod-m'],
  },
];

/**
 * Where each node sits in the Research diagram: column (left to right, after its prerequisites)
 * and row. Display only.
 */
export const TECH_LAYOUT: Record<string, { col: number; row: number }> = {
  'measurement-culture': { col: 0, row: 0 },
  'remote-oversight': { col: 1, row: 0 },
  'internal-comms': { col: 1, row: 1 },
  'materials-review': { col: 2, row: 0 },
  'ground-truth': { col: 4, row: 1 },
  streamlining: { col: 0, row: 3 },
  'duty-of-care': { col: 1, row: 2 },
  'quick-wins': { col: 1, row: 4 },
  'long-horizon': { col: 2, row: 3 },
  'fiscal-growth': { col: 2, row: 5 },
  'soft-landing': { col: 3, row: 2 },
  'discretionary-descent': { col: 4, row: 3 },
  'big-picture': { col: 3, row: 5 },
  'firm-footing': { col: 5, row: 4 },
  'executive-seating': { col: 5, row: 5 },
};
