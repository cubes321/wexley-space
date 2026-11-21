import type { Propellant } from '../../core/types';

/**
 * Part prices for career mode (S12). Keyed by part id (`src/data/parts`).
 *
 * The figure here is the part's price **empty**. Propellant is charged separately per kilogram
 * (`PROPELLANT_PRICE`), so a full tank costs its hardware plus its contents, and a recovered
 * vessel is refunded for the propellant it still carries. A test fails if a catalogue part has
 * no price: a new part must be priced here before it can ship.
 *
 * Reference points: Intern One (the starter rocket) costs 19,900 credits on the pad. A command
 * pod is the dearest small part; structural odds and ends are a few hundred.
 */
export const PART_PRICES: Record<string, number> = {
  // Command
  'pod-s': 5_000,
  'pod-m': 16_000,
  'probe-s': 3_500,
  // Utility (parachutes, reaction wheel)
  'chute-s': 900,
  'chute-drogue': 700,
  'wheel-s': 1_500,
  // Tanks (empty)
  'tank-s-400': 250,
  'tank-s-1000': 500,
  'tank-s-2000': 800,
  'tank-m-6000': 2_400,
  // Engines
  'engine-s-liquid': 3_500,
  'engine-s-vac': 3_000,
  'engine-m-liquid': 14_000,
  'engine-s-lander': 1_800,
  'booster-s-solid': 900,
  // Decouplers
  'decoupler-s': 500,
  'decoupler-m': 1_200,
  'decoupler-radial': 450,
  // Aero and structural
  'fin-s': 250,
  'nose-s': 300,
  'adapter-sm': 400,
  'adapter-ms': 400,
  // Landing
  'legs-s': 600,
  'legs-m': 1_100,
  // Science (S14, Wave 4b)
  'sci-thermometer': 400,
  'sci-barometer': 600,
  'sci-materials': 2_000,
  'sci-scoop': 1_200,
  'antenna-s': 1_500,
};

/** Credits per kilogram of propellant. */
export const PROPELLANT_PRICE: Record<Propellant, number> = {
  liquid: 0.35,
  solid: 0.25,
};
