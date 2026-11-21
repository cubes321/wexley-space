import type {
  BodyId,
  OrbitElements,
  StarSystem,
  StateVector,
  TrajectoryPatch,
  Vec2,
} from '../types';

/**
 * Orbital mechanics API.
 *
 * STUBS: Session 0 fixed these signatures; Session S1 implements them (and may split the code
 * into more files in this folder, re-exporting from here). Other sessions import from
 * 'src/core/orbit' only. Do not change a signature without recording it in docs/CONTRACTS.md.
 *
 * All state vectors are relative to the orbited body's non-rotating centred frame.
 */

function notImplemented(name: string): never {
  throw new Error(`orbit.${name} is not implemented yet (Session S1)`);
}

/** Convert position/velocity at time `ut` into orbit elements around a body with GM `mu`. */
export function stateToElements(_sv: StateVector, _mu: number, _ut: number): OrbitElements {
  return notImplemented('stateToElements');
}

/** Position/velocity on an orbit at time `ut`. Must handle elliptic and hyperbolic orbits. */
export function elementsToState(_el: OrbitElements, _mu: number, _ut: number): StateVector {
  return notImplemented('elementsToState');
}

/** True anomaly (rad, measured in the direction of motion from periapsis) at time `ut`. */
export function trueAnomalyAt(_el: OrbitElements, _mu: number, _ut: number): number {
  return notImplemented('trueAnomalyAt');
}

/** Position on the orbit at a given true anomaly (pure geometry, no time). */
export function positionAtTrueAnomaly(_el: OrbitElements, _trueAnomaly: number): Vec2 {
  return notImplemented('positionAtTrueAnomaly');
}

/** Orbital period (s). Infinity for hyperbolic orbits. */
export function orbitPeriod(_el: OrbitElements, _mu: number): number {
  return notImplemented('orbitPeriod');
}

/** Periapsis distance from the body centre (m). */
export function periapsisRadius(_el: OrbitElements): number {
  return notImplemented('periapsisRadius');
}

/** Apoapsis distance from the body centre (m). Infinity for hyperbolic orbits. */
export function apoapsisRadius(_el: OrbitElements): number {
  return notImplemented('apoapsisRadius');
}

/** Seconds from `ut` until the next periapsis passage (negative only if hyperbolic and past it). */
export function timeToPeriapsis(_el: OrbitElements, _mu: number, _ut: number): number {
  return notImplemented('timeToPeriapsis');
}

/** Seconds from `ut` until the next apoapsis passage. Infinity for hyperbolic orbits. */
export function timeToApoapsis(_el: OrbitElements, _mu: number, _ut: number): number {
  return notImplemented('timeToApoapsis');
}

/**
 * Points along an orbit for drawing, between two true anomalies (defaults: the whole ellipse,
 * or the part of a hyperbola within `maxRadius`).
 */
export function sampleOrbit(
  _el: OrbitElements,
  _count: number,
  _opts?: { fromTrueAnomaly?: number; toTrueAnomaly?: number; maxRadius?: number },
): Vec2[] {
  return notImplemented('sampleOrbit');
}

/** A body's position/velocity relative to its parent at `ut`. Zero vectors for the root star. */
export function bodyStateAt(_system: StarSystem, _bodyId: BodyId, _ut: number): StateVector {
  return notImplemented('bodyStateAt');
}

/** A body's position/velocity in the root star's frame at `ut`. */
export function bodyAbsoluteState(_system: StarSystem, _bodyId: BodyId, _ut: number): StateVector {
  return notImplemented('bodyAbsoluteState');
}

/** Re-express a state vector from one body's frame into another body's frame at `ut`. */
export function convertFrame(
  _system: StarSystem,
  _sv: StateVector,
  _fromBodyId: BodyId,
  _toBodyId: BodyId,
  _ut: number,
): StateVector {
  return notImplemented('convertFrame');
}

/**
 * The next sphere-of-influence change for an object on orbit `el` around `bodyId`, searching
 * from `fromUt` to `maxUt`: either leaving this body's SOI ('exit', to its parent) or entering
 * one of its children's ('enter'). null if none in the window.
 */
export function nextSoiTransition(
  _system: StarSystem,
  _bodyId: BodyId,
  _el: OrbitElements,
  _fromUt: number,
  _maxUt: number,
): { ut: number; kind: 'exit' | 'enter'; bodyId: BodyId } | null {
  return notImplemented('nextSoiTransition');
}

/**
 * Predict the patched-conic trajectory from a state: a list of conic patches, each within one
 * sphere of influence, ending at SOI changes, terrain-clearance/atmosphere entry, or never.
 */
export function predictPatches(
  _system: StarSystem,
  _bodyId: BodyId,
  _sv: StateVector,
  _ut: number,
  _maxPatches: number,
): TrajectoryPatch[] {
  return notImplemented('predictPatches');
}
