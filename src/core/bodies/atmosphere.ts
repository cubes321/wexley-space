import type { BodyDef } from '../types';

/**
 * Atmosphere model: exponential with a hard cut-off. Written by Session 0; import it rather
 * than re-implementing it.
 */

/** Air density (kg/m^3) at an altitude above the datum radius. 0 outside the atmosphere. */
export function airDensity(body: BodyDef, altitude: number): number {
  const atm = body.atmosphere;
  if (!atm || altitude >= atm.height) return 0;
  return atm.seaLevelDensity * Math.exp(-Math.max(altitude, 0) / atm.scaleHeight);
}

/** Pressure in atmospheres at an altitude. 0 outside the atmosphere. */
export function airPressure(body: BodyDef, altitude: number): number {
  const atm = body.atmosphere;
  if (!atm || altitude >= atm.height) return 0;
  return atm.seaLevelPressure * Math.exp(-Math.max(altitude, 0) / atm.scaleHeight);
}

/** Is this altitude inside the atmosphere? */
export function inAtmosphere(body: BodyDef, altitude: number): boolean {
  return !!body.atmosphere && altitude < body.atmosphere.height;
}
