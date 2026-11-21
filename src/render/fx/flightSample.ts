import { airDensity, airPressure } from '../../core/bodies/atmosphere';
import { altitudeAt, bodyAngularVelocity, heightAboveTerrain } from '../../core/bodies/surface';
import type { BodyDef, PartCatalogue, PartState, VesselState } from '../../core/types';
import { engineThrust, fuelSourceIds } from '../../core/vessel/massProps';

/**
 * "What is the vessel doing right now", in the terms effects and sound care about. Pure (no Pixi,
 * no WebAudio), shared by the plumes (`vessels.ts`), the particle effects and the audio layer so
 * the three always agree about which engines are burning.
 */

/**
 * Throttle level (0..1) an engine is burning at this frame; 0 when it is not burning.
 *
 * Uses `PartState.burning` when the sim sets it (S9, Wave 3). When it is absent, falls back to the
 * Wave 1 inference: the engine is active, the throttle is open (solid motors ignore it) and some
 * propellant is reachable.
 */
export function engineLevel(
  v: Pick<VesselState, 'parts' | 'throttle'>,
  p: PartState,
  catalogue: PartCatalogue,
): number {
  const spec = catalogue[p.defId]?.engine;
  if (!spec) return 0;
  const level = spec.throttleable ? Math.min(Math.max(v.throttle, 0), 1) : 1;
  if (p.burning !== undefined) return p.burning ? level : 0;
  if (!p.active || level <= 0.001) return 0;
  return hasPropellant(v.parts, catalogue, p, spec.propellant) ? level : 0;
}

function hasPropellant(
  parts: readonly PartState[],
  catalogue: PartCatalogue,
  engine: PartState,
  propellant: 'liquid' | 'solid',
): boolean {
  for (const id of fuelSourceIds(parts, catalogue, engine.id)) {
    for (const q of parts) if (q.id === id && (q.resources[propellant] ?? 0) > 0) return true;
  }
  return false;
}

/**
 * Re-entry heating reference: density x speed^3 (W/m^2-ish) at which the glow is fully bright.
 * Measured with the reference rocket (autopilot): returning from an 80 km orbit peaks at ~1.2e8
 * around 21-24 km and 1.5-1.8 km/s, and passes 3e7 above 2 km/s near 33 km. The ascent peaks
 * near 2e7 around 600 m/s and falls off as it climbs; the speed gate keeps it dark.
 */
export const HEATING_FULL = 6e7;
/** Heating below which nothing glows (keeps the fast, thin-air end of the ascent dark). */
export const HEATING_ONSET = 1.2e7;
/** Air-relative speed (m/s) below which there is no plasma at all, and above which the full heating applies. */
export const PLASMA_SPEED_MIN = 1400;
export const PLASMA_SPEED_FULL = 1850;

export interface FlightSample {
  /** Altitude above the datum (m) and above the terrain directly below (m). */
  altitude: number;
  heightAboveGround: number;
  /** kg/m^3 and atmospheres. */
  density: number;
  pressure: number;
  /** Air-relative velocity (m/s) and its magnitude. */
  airVx: number;
  airVy: number;
  airSpeed: number;
  /** 0.5 rho v^2 (Pa). */
  dynPressure: number;
  /** rho v^3, raw. */
  heating: number;
  /** 0..1: how strongly the vessel glows (heating, gated by speed). */
  plasma: number;
  /** Thrust (N) produced this frame by liquid engines and by solid motors. */
  liquidThrust: number;
  solidThrust: number;
  /** Number of engines burning. */
  burning: number;
  landed: boolean;
}

export function emptySample(): FlightSample {
  return {
    altitude: 0,
    heightAboveGround: 0,
    density: 0,
    pressure: 0,
    airVx: 0,
    airVy: 0,
    airSpeed: 0,
    dynPressure: 0,
    heating: 0,
    plasma: 0,
    liquidThrust: 0,
    solidThrust: 0,
    burning: 0,
    landed: false,
  };
}

const smooth = (t: number): number => {
  const c = t < 0 ? 0 : t > 1 ? 1 : t;
  return c * c * (3 - 2 * c);
};

/** Glow strength 0..1 from raw heating and air speed. */
export function plasmaLevel(heating: number, airSpeed: number): number {
  const gate = smooth((airSpeed - PLASMA_SPEED_MIN) / (PLASMA_SPEED_FULL - PLASMA_SPEED_MIN));
  return gate * smooth((heating - HEATING_ONSET) / (HEATING_FULL - HEATING_ONSET));
}

/** Fill `out` for vessel `v` around `body` at time `ut`. Allocation-free apart from the fuel lookup. */
export function sampleFlight(
  v: VesselState,
  body: BodyDef,
  ut: number,
  catalogue: PartCatalogue,
  out: FlightSample = emptySample(),
): FlightSample {
  const alt = altitudeAt(body, v.pos);
  out.altitude = alt;
  out.heightAboveGround = heightAboveTerrain(body, v.pos, ut);
  out.density = airDensity(body, alt);
  out.pressure = airPressure(body, alt);
  const w = bodyAngularVelocity(body);
  out.airVx = v.vel.x + w * v.pos.y;
  out.airVy = v.vel.y - w * v.pos.x;
  out.airSpeed = Math.hypot(out.airVx, out.airVy);
  out.dynPressure = 0.5 * out.density * out.airSpeed * out.airSpeed;
  out.heating = out.density * out.airSpeed * out.airSpeed * out.airSpeed;
  out.plasma = plasmaLevel(out.heating, out.airSpeed);
  out.landed = v.situation === 'landed';
  out.liquidThrust = 0;
  out.solidThrust = 0;
  out.burning = 0;
  for (const p of v.parts) {
    const spec = catalogue[p.defId]?.engine;
    if (!spec) continue;
    const level = engineLevel(v, p, catalogue);
    if (level <= 0) continue;
    out.burning++;
    const thrust = engineThrust(spec, out.pressure) * level;
    if (spec.propellant === 'solid') out.solidThrust += thrust;
    else out.liquidThrust += thrust;
  }
  return out;
}
