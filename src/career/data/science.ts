/**
 * Science values for career mode (S14, Wave 4b). Every number the balance pass may want to tune
 * is here; `src/career/science.ts` holds only the rules.
 *
 * A reading's value is
 *
 *     round(experiment base × body factor × situation factor × repeat share)
 *
 * with the situation factor for landing on the home world replaced by `HOME_LANDED_FACTOR`.
 * The numbers are chosen so that Brindle's values are whole before rounding, so a flight at home
 * can be worked out by hand.
 */

/** Where a vessel is, as science sees it. */
export type ScienceSituation = 'landed' | 'flyingLow' | 'flyingHigh' | 'spaceLow' | 'spaceHigh';

export const SITUATIONS: ScienceSituation[] = ['landed', 'flyingLow', 'flyingHigh', 'spaceLow', 'spaceHigh'];

/** How each situation reads in a sentence: "Thermometer, flying high over Brindle". */
export const SITUATION_LABEL: Record<ScienceSituation, (body: string) => string> = {
  landed: (b) => `landed on ${b}`,
  flyingLow: (b) => `flying low over ${b}`,
  flyingHigh: (b) => `flying high over ${b}`,
  spaceLow: (b) => `in space near ${b}`,
  spaceHigh: (b) => `in high space over ${b}`,
};

export const SITUATION_SHORT: Record<ScienceSituation, string> = {
  landed: 'Landed',
  flyingLow: 'Flying low',
  flyingHigh: 'Flying high',
  spaceLow: 'Space, low',
  spaceHigh: 'Space, high',
};

/**
 * Thresholds. In an atmosphere, "flying high" starts at this fraction of the atmosphere's height;
 * space starts at the top of the atmosphere (or, on an airless body, anywhere off the ground).
 * "High space" starts at this many body radii above sea level (always inside the sphere of
 * influence; a test checks every body).
 */
export const FLYING_HIGH_FRACTION = 0.25;
export const SPACE_HIGH_RADII = 1;

export const SITUATION_FACTOR: Record<ScienceSituation, number> = {
  landed: 3,
  flyingLow: 1,
  flyingHigh: 1.5,
  spaceLow: 2,
  spaceHigh: 2.5,
};

/** Landing at home is no achievement (and the touchdown is all that counts; the pad never does). */
export const HOME_LANDED_FACTOR = 0.5;

export interface ExperimentDef {
  id: string;
  /** Short name for toasts and the archive. */
  name: string;
  /** Points at home, flying low (factor 1), first time. */
  base: number;
  /** Situations it can be performed in. */
  situations: ScienceSituation[];
  /** Only around a body with an atmosphere (the barometer). */
  needsAtmosphere?: boolean;
}

export const EXPERIMENTS: Record<string, ExperimentDef> = {
  'crew-report': { id: 'crew-report', name: 'Crew report', base: 2, situations: ['landed', 'flyingLow', 'flyingHigh', 'spaceLow', 'spaceHigh'] },
  thermometer: { id: 'thermometer', name: 'Thermometer', base: 4, situations: ['landed', 'flyingLow', 'flyingHigh', 'spaceLow', 'spaceHigh'] },
  barometer: { id: 'barometer', name: 'Pressure reading', base: 5, situations: ['landed', 'flyingLow', 'flyingHigh'], needsAtmosphere: true },
  materials: { id: 'materials', name: 'Materials samples', base: 8, situations: ['landed', 'spaceLow', 'spaceHigh'] },
  surface: { id: 'surface', name: 'Surface sample', base: 10, situations: ['landed'] },
};

/** Experiment ids in display order. */
export const EXPERIMENT_ORDER = ['crew-report', 'thermometer', 'barometer', 'materials', 'surface'];

/**
 * Which part performs which experiment. A crewed pod files a crew report with no instrument. The
 * part definitions in `src/data/parts` carry no science field; this table is the link.
 */
export const INSTRUMENT_PARTS: Record<string, string> = {
  'pod-s': 'crew-report',
  'pod-m': 'crew-report',
  'sci-thermometer': 'thermometer',
  'sci-barometer': 'barometer',
  'sci-materials': 'materials',
  'sci-scoop': 'surface',
};

/** Parts that transmit readings as they are taken. */
export const ANTENNA_PARTS: string[] = ['antenna-s'];

/** Share of a reading paid at once when it is transmitted; the rest waits for recovery. */
export const TRANSMIT_SHARE = 0.4;

/**
 * Share of the full value paid by the first, second, … reading of the same experiment, body and
 * situation (by any vessel). Beyond the end of the list a reading is worth nothing and is not
 * logged.
 */
export const REPEAT_SHARES = [1, 0.25];

/**
 * How far and how hard each place is. Home is 1; the moons a few times that; other planets and
 * their moons ten or so. A body not listed uses `DEFAULT_BODY_FACTOR`.
 */
export const BODY_FACTOR: Record<string, number> = {
  brindle: 1,
  pip: 3,
  morrow: 4,
  halden: 6,
  cinder: 10,
  veil: 9,
  ochre: 8,
  grist: 9,
  bombast: 10,
  tassel: 12,
  gavel: 12,
  bluster: 12,
  hush: 14,
};

export const DEFAULT_BODY_FACTOR = 8;
