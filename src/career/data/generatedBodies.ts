import type { BodyId } from '../../core/types';

/**
 * What the contract generator (S16) knows about the Halden system: figures copied from
 * `docs/DELTAV.md` (patched conics, from low Brindle orbit at 80 km). The generator is called
 * without the star system in hand (`refreshOffers(career, ut)`), so the numbers it needs live
 * here. Regenerate them with the delta-v map if the bodies change.
 *
 * Delta-v figures are km/s beyond low Brindle orbit. Reaching low Brindle orbit from the pad
 * costs about `ASCENT_DV` more; rewards are scaled on the total from the pad.
 */

/** Where a body sits, for the generator's gates and the reward's travel multiplier. */
export type GenRegion = 'home' | 'moon' | 'planet' | 'far';

export interface GenBody {
  id: BodyId;
  name: string;
  region: GenRegion;
  /** Body radius (km). */
  radius: number;
  /** Gravitational parameter (m^3/s^2). */
  mu: number;
  /** The low, safe circular orbit altitude (km): the floor for orbit windows. */
  lowOrbit: number;
  /** Sphere of influence radius (km). */
  soi: number;
  /** Transfer burn from low Brindle orbit (km/s): the price of a flyby. */
  transfer: number;
  /** Capture into low orbit on arrival (km/s); the same burn starts the trip home. */
  capture: number;
  /** Total from low Brindle orbit to low orbit here (km/s). */
  toOrbit: number;
  /** Total from low Brindle orbit to the surface (km/s); absent = no surface to land on. */
  land?: number;
  /** A landing here is one-way with today's parts (Veil). */
  noReturnFromSurface?: boolean;
  /** Hohmann travel time from Brindle (days of 24 h). */
  travel: number;
  /** Launch window every (days); the worst-case wait before setting off. */
  windowDays: number;
}

/** Low Brindle orbit from the pad, about 3.2-3.6 km/s flown; the middle of the range. */
export const ASCENT_DV = 3.4;

export const GEN_BODIES: GenBody[] = [
  { id: 'brindle', name: 'Brindle', region: 'home', radius: 640, mu: 4.018e12, lowOrbit: 80, soi: 90_379, transfer: 0, capture: 0, toOrbit: 0, travel: 0, windowDays: 0 },
  { id: 'pip', name: 'Pip', region: 'moon', radius: 190, mu: 5.415e10, lowOrbit: 6, soi: 1_964, transfer: 0.87, capture: 0.31, toOrbit: 1.19, land: 1.79, travel: 0.26, windowDays: 0.02 },
  { id: 'morrow', name: 'Morrow', region: 'moon', radius: 70, mu: 2.45e9, lowOrbit: 5, soi: 2_174, transfer: 0.95, capture: 0.18, toOrbit: 1.13, land: 1.34, travel: 1.79, windowDays: 0.02 },
  { id: 'veil', name: 'Veil', region: 'planet', radius: 680, mu: 6.474e12, lowOrbit: 102, soi: 76_562, transfer: 1.09, capture: 1.3, toOrbit: 2.38, land: 2.38, noReturnFromSurface: true, travel: 43.1, windowDays: 155.4 },
  { id: 'ochre', name: 'Ochre', region: 'planet', radius: 330, mu: 3.376e11, lowOrbit: 52, soi: 50_339, transfer: 1.09, capture: 0.61, toOrbit: 1.7, land: 1.9, travel: 76.8, windowDays: 241.3 },
  { id: 'grist', name: 'Grist', region: 'planet', radius: 45, mu: 4.05e8, lowOrbit: 5, soi: 353, transfer: 1.09, capture: 0.54, toOrbit: 1.64, land: 1.75, travel: 76.8, windowDays: 241.3 },
  { id: 'cinder', name: 'Cinder', region: 'far', radius: 240, mu: 1.498e11, lowOrbit: 8, soi: 9_525, transfer: 1.7, capture: 2.35, toOrbit: 4.05, land: 4.93, travel: 32, windowDays: 35.9 },
  { id: 'bombast', name: 'Bombast', region: 'far', radius: 5_800, mu: 2.859e14, lowOrbit: 332, soi: 2_204_089, transfer: 1.85, capture: 2.98, toOrbit: 4.83, travel: 245.9, windowDays: 123.2 },
  { id: 'bluster', name: 'Bluster', region: 'far', radius: 520, mu: 5.138e11, lowOrbit: 7, soi: 16_750, transfer: 1.85, capture: 0.87, toOrbit: 2.72, land: 3.82, travel: 245.9, windowDays: 123.2 },
  { id: 'gavel', name: 'Gavel', region: 'far', radius: 260, mu: 7.436e10, lowOrbit: 8, soi: 2_577, transfer: 1.85, capture: 0.99, toOrbit: 2.84, land: 3.44, travel: 245.9, windowDays: 123.2 },
  { id: 'tassel', name: 'Tassel', region: 'far', radius: 90, mu: 2.835e9, lowOrbit: 5, soi: 279, transfer: 1.85, capture: 1.49, toOrbit: 3.34, land: 3.54, travel: 245.9, windowDays: 123.2 },
  { id: 'hush', name: 'Hush', region: 'far', radius: 200, mu: 6.4e10, lowOrbit: 7, soi: 117_091, transfer: 2.1, capture: 1.37, toOrbit: 3.47, land: 4.1, travel: 422.3, windowDays: 116.6 },
];

export const genBody = (id: BodyId): GenBody | undefined => GEN_BODIES.find((b) => b.id === id);

/**
 * What each completed milestone proves the programme can do: a stage reached at a body
 * (0 sphere of influence, 1 orbit, 2 landed, 3 landed and back) and the delta-v beyond low
 * Brindle orbit it took. The generator offers work up to one stage beyond what is proven, and up
 * to `DV_REACH` beyond the hardest thing done so far.
 */
export const MILESTONE_PROOF: Record<string, { body: BodyId; stage: number; dv: number }> = {
  'm-orbit': { body: 'brindle', stage: 1, dv: 0 },
  'm-return': { body: 'brindle', stage: 3, dv: 0.1 },
  'm-pip-flyby': { body: 'pip', stage: 0, dv: 0.87 },
  'm-pip-orbit': { body: 'pip', stage: 1, dv: 1.19 },
  'm-pip-landing': { body: 'pip', stage: 2, dv: 1.79 },
  'm-pip-return': { body: 'pip', stage: 3, dv: 2.7 },
  'm-morrow-flyby': { body: 'morrow', stage: 0, dv: 0.95 },
  'm-morrow-landing': { body: 'morrow', stage: 2, dv: 1.34 },
  // Escaping Brindle: escape speed less orbital speed at 80 km (3.34 - 2.36).
  'm-escape': { body: 'halden', stage: 0, dv: 0.98 },
  'm-ochre-flyby': { body: 'ochre', stage: 0, dv: 1.09 },
  'm-veil-flyby': { body: 'veil', stage: 0, dv: 1.09 },
  'm-ochre-landing': { body: 'ochre', stage: 2, dv: 1.9 },
};

/** The milestone that opens the generated board: nothing is generated before a first orbit. */
export const GENERATOR_OPENS = 'm-orbit';
/** The milestone that opens bodies beyond Brindle's sphere of influence. */
export const INTERPLANETARY_OPENS = 'm-escape';
/** How far beyond the hardest proven delta-v the generator will reach (km/s). */
export const DV_REACH = 1.0;
