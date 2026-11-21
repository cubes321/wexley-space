import { airDensity } from '../bodies/atmosphere';
import { altitudeAt, surfaceVelocityAt } from '../bodies/surface';
import type { BodyDef, Vec2 } from '../types';

/**
 * Aerodynamic loads for the instruments: dynamic pressure ("Q") and an estimate of skin
 * temperature. Display only for now: nothing in the sim is damaged by heat yet. Kept in the core
 * so a later heating model reads the same numbers the HUD shows.
 */

/** Stefan-Boltzmann constant (W/m^2/K^4). */
const SIGMA = 5.670374e-8;
/** Skin emissivity. */
const EMISSIVITY = 0.85;
/** Sutton-Graves stagnation-point heating constant for air (SI units). */
const SUTTON_GRAVES = 1.7415e-4;
/** Effective nose radius of a small capsule (m). */
const NOSE_RADIUS = 0.6;
/** Skin temperature with no aerodynamic heating (K). */
export const AMBIENT_SKIN_TEMP = 288;

export interface AeroLoads {
  /** Air density at the vessel (kg/m^3); 0 outside the atmosphere. */
  density: number;
  /** Air-relative speed (m/s). */
  airSpeed: number;
  /** Dynamic pressure 0.5 * rho * v^2 (Pa). */
  dynamicPressure: number;
  /** Stagnation-point convective heat flux (W/m^2). */
  heatFlux: number;
  /** Radiative-equilibrium skin temperature at the nose (K). */
  skinTemp: number;
}

/** Aerodynamic loads on a vessel at `pos` moving at `vel` (both in the body's frame). */
export function aeroLoads(body: BodyDef, pos: Vec2, vel: Vec2): AeroLoads {
  const density = airDensity(body, altitudeAt(body, pos));
  const air = surfaceVelocityAt(body, pos);
  const airSpeed = Math.hypot(vel.x - air.x, vel.y - air.y);
  if (density <= 0) {
    return { density: 0, airSpeed, dynamicPressure: 0, heatFlux: 0, skinTemp: AMBIENT_SKIN_TEMP };
  }
  const dynamicPressure = 0.5 * density * airSpeed * airSpeed;
  const heatFlux = SUTTON_GRAVES * Math.sqrt(density / NOSE_RADIUS) * airSpeed * airSpeed * airSpeed;
  // The skin radiates away what the airflow puts in, on top of its resting temperature.
  const skinTemp = Math.pow(Math.pow(AMBIENT_SKIN_TEMP, 4) + heatFlux / (EMISSIVITY * SIGMA), 0.25);
  return { density, airSpeed, dynamicPressure, heatFlux, skinTemp };
}
