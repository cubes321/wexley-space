/**
 * Orbital mechanics API.
 *
 * Session 0 fixed these signatures; Session S1 implemented them, split across this folder:
 * - kepler.ts   Kepler's equation and anomaly conversions (robust near e = 1)
 * - conic.ts    elements <-> state, propagation, apsides, timing, sampling
 * - frames.ts   body positions on rails, frame conversion
 * - soi.ts      sphere-of-influence exit/entry times
 * - patches.ts  patched-conic trajectory prediction
 *
 * Other sessions import from 'src/core/orbit' only. Do not change a signature without
 * recording it in docs/CONTRACTS.md.
 *
 * All state vectors are relative to the orbited body's non-rotating centred frame.
 */

export {
  // Fixed API
  stateToElements,
  elementsToState,
  trueAnomalyAt,
  positionAtTrueAnomaly,
  orbitPeriod,
  periapsisRadius,
  apoapsisRadius,
  timeToPeriapsis,
  timeToApoapsis,
  sampleOrbit,
  // Extras
  isHyperbolic,
  anomalyAtRadius,
  meanAtAnomaly,
  timeAtAnomaly,
  meanMotion,
  meanAnomalyAt,
  semiLatusRectum,
  radiusAtTrueAnomaly,
  trueAnomalyAtRadius,
  timeAtTrueAnomaly,
  speedAtRadius,
} from './conic';
export { bodyStateAt, bodyAbsoluteState, convertFrame, childBodies } from './frames';
export { nextSoiTransition, soiExitTime, soiEntryTime, descentTime } from './soi';
export { predictPatches, CLOSED_ORBIT_SEARCH_REVOLUTIONS } from './patches';
export {
  NODE_DONE_DV,
  NODE_WARP_LEAD,
  NODE_EXEC_EARLY,
  NODE_MISSED_AFTER,
  orbitFrame,
  burnVectorIn,
  componentsIn,
  nodeDeltaV,
  nodeFrameOn,
  nodeBurnVector,
  nodeBurnVectorAhead,
  polarAngle,
  vesselPropulsion,
  burnTime,
  nodeTiming,
  patchIndexAt,
  truncatePatches,
  applyNode,
  predictWithNodes,
  trajectoryForNode,
  closestApproach,
  type Propulsion,
  type NodeTiming,
  type NodeTrajectory,
  type PlannedTrajectory,
  type ClosestApproach,
} from './maneuver';
