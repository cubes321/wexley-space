/**
 * Wexley Space Corporation — shared simulation contracts.
 *
 * FROZEN DURING A WAVE: parallel sessions must not edit this file. If you need a new type,
 * declare it in your own folder; if you need a change here, request it in your final report.
 * Conventions (units, frames, angles) are spelled out in docs/CONTRACTS.md.
 *
 * Units: SI (m, kg, s, N), radians. Angles are counter-clockwise positive. World +y is "up"
 * on screen (renderers flip y for Pixi).
 */

// ---------------------------------------------------------------------------------------------
// Maths
// ---------------------------------------------------------------------------------------------

export interface Vec2 {
  x: number;
  y: number;
}

/** Position and velocity, both relative to some parent body's non-rotating centred frame. */
export interface StateVector {
  pos: Vec2;
  vel: Vec2;
}

// ---------------------------------------------------------------------------------------------
// Star system
// ---------------------------------------------------------------------------------------------

export type BodyId = string;

/**
 * A 2D Kepler orbit around a parent body.
 * - `a`: semi-major axis in metres. Negative for hyperbolic orbits.
 * - `e`: eccentricity (>= 0). e < 1 elliptic, e > 1 hyperbolic.
 * - `argPe`: angle of periapsis measured CCW from the parent frame's +x axis.
 * - `meanAnomalyAtEpoch`: mean anomaly at time `epoch` (hyperbolic mean anomaly when e > 1).
 * - `dir`: +1 = counter-clockwise motion, -1 = clockwise.
 */
export interface OrbitElements {
  a: number;
  e: number;
  argPe: number;
  meanAnomalyAtEpoch: number;
  epoch: number;
  dir: 1 | -1;
}

export interface AtmosphereDef {
  /** Hard cut-off altitude above sea level (m). No drag or pressure above this. */
  height: number;
  /** Exponential scale height (m). */
  scaleHeight: number;
  /** Sea-level density (kg/m^3). */
  seaLevelDensity: number;
  /** Sea-level pressure in atmospheres (home world = 1). Drives engine Isp/thrust interpolation. */
  seaLevelPressure: number;
  /** Sky colour at sea level, 0xRRGGBB. */
  colour: number;
}

export interface TerrainDef {
  /** Seed for the deterministic terrain noise. */
  seed: number;
  /** Maximum terrain height above the body's `radius` (m). Terrain is always in [0, maxHeight]. */
  maxHeight: number;
  /** Flattened pads, e.g. the launch site. Angles are body-fixed surface angles. */
  flatSites: { surfaceAngle: number; halfWidth: number }[];
  /** Ground colour, 0xRRGGBB. */
  colour: number;
  /** How fast terrain amplitude falls with frequency; lower = rougher. Absent = 0.85. (Wave 3, S8) */
  roughness?: number;
  /**
   * Impact craters cut into the natural terrain: bowls with a raised rim, flat where the bowl
   * reaches the datum. Radii in metres along the surface. Absent = none. (Wave 3 S8; moved here
   * from `TerrainDetail` in Wave 4, S13)
   */
  craters?: {
    count: number;
    minRadius: number;
    maxRadius: number;
    /** Bowl depth as a fraction of the crater radius (about 0.05-0.1). */
    depth: number;
  };
  /** Quantise the terrain into this many flat-topped steps with steeper risers (mesas). Absent = none. */
  terraces?: number;
}

export interface BodyDef {
  id: BodyId;
  name: string;
  /** null for the star. */
  parent: BodyId | null;
  /** Gravitational parameter GM (m^3/s^2). */
  mu: number;
  /** Sea-level / datum radius (m). */
  radius: number;
  /** Sphere-of-influence radius (m). Infinity for the star. */
  soiRadius: number;
  /** Orbit around `parent`; null for the star. */
  orbit: OrbitElements | null;
  /** Sidereal rotation period (s). Positive = CCW. 0 = does not rotate. */
  rotationPeriod: number;
  /** Rotation angle at ut = 0 (rad). */
  rotationAtEpoch: number;
  atmosphere: AtmosphereDef | null;
  /** null for bodies with no solid surface (star, gas giants). */
  terrain: TerrainDef | null;
  /** Map/limb colour, 0xRRGGBB. */
  colour: number;
  /** Absent = 'rocky' (or 'star' for the root). Gas giants have no surface. (Wave 3, S8) */
  kind?: 'star' | 'rocky' | 'gas';
  /** Ring system radii from the body centre (m). (Wave 3, S8) */
  rings?: { inner: number; outer: number; colour: number };
}

export interface LaunchSite {
  bodyId: BodyId;
  /** Body-fixed surface angle (rad). */
  surfaceAngle: number;
  name: string;
}

export interface StarSystem {
  rootId: BodyId;
  bodies: Record<BodyId, BodyDef>;
  launchSite: LaunchSite;
}

// ---------------------------------------------------------------------------------------------
// Parts
// ---------------------------------------------------------------------------------------------

export type PartCategory =
  | 'command'
  | 'tank'
  | 'engine'
  | 'decoupler'
  | 'structural'
  | 'aero'
  | 'landing'
  | 'utility';

export type Propellant = 'liquid' | 'solid';

/** Propellant amounts in kg. */
export type Resources = Partial<Record<Propellant, number>>;

/**
 * Stack attachment node. `pos` is in part-local metres: origin at the part's centre, +y towards
 * the nose. Standard ids are 'top' and 'bottom'.
 */
export interface AttachNode {
  id: string;
  pos: Vec2;
  /** Stack diameter class. Nodes only join when sizes match; absent = 'S'. (Wave 3, S9) */
  size?: 'S' | 'M';
}

/** One filled polygon of a part's picture, in part-local metres (+y towards the nose). */
export interface ShapePoly {
  /** Flat list x0, y0, x1, y1, ... */
  points: number[];
  /** 0xRRGGBB. */
  fill: number;
}

export interface PartShape {
  /** Drawn in order (first = back). */
  polys: ShapePoly[];
}

export interface EngineSpec {
  /** Vacuum thrust at full throttle (N). */
  thrustVac: number;
  /** Specific impulse in vacuum (s). */
  ispVac: number;
  /** Specific impulse at 1 atm (s). Thrust scales with Isp: thrust = thrustVac * isp / ispVac. */
  ispSL: number;
  /** Max gimbal deflection (rad). */
  gimbal: number;
  /** false for solid boosters: full thrust until empty. */
  throttleable: boolean;
  propellant: Propellant;
}

export interface DecouplerSpec {
  /** Separation impulse applied between the two halves (N*s). */
  ejectionImpulse: number;
}

export interface ParachuteSpec {
  /** Drag area (Cd*A, m^2) when fully deployed. */
  deployedCdA: number;
  /** Above this air-relative speed (m/s) a deployed parachute is destroyed. */
  maxSafeSpeed: number;
}

export interface ReactionWheelSpec {
  /** Max torque (N*m). */
  torque: number;
}

export interface PartDef {
  id: string;
  name: string;
  description: string;
  category: PartCategory;
  /** Mass without propellant (kg). */
  dryMass: number;
  /** Bounding box in metres, centred on the part-local origin. */
  size: { w: number; h: number };
  /** Stack nodes. Parts with no stack nodes can only be attached radially. */
  attachNodes: AttachNode[];
  /** Can this part be stuck onto the side of another part? */
  radialAttachable: boolean;
  /** Can other parts be stuck onto this part's sides? */
  acceptsRadial: boolean;
  /** Propellant capacity (kg). */
  resources: Resources;
  /** Impact speed (m/s) above which terrain contact destroys the part. */
  crashTolerance: number;
  /** Drag area Cd*A (m^2) when stowed / in normal flight. */
  cdA: number;
  shape: PartShape;
  engine?: EngineSpec;
  decoupler?: DecouplerSpec;
  parachute?: ParachuteSpec;
  reactionWheel?: ReactionWheelSpec;
  /** Present on landing legs. (Wave 3, S9 fleshes out LandingLegSpec.) */
  landingLeg?: LandingLegSpec;
}

// --- Wave 3 / S9 region: S9 may add fields to LandingLegSpec. ---------------------------------
export interface LandingLegSpec {
  /** Touchdown speed (m/s) this leg absorbs without damage to itself or the vessel. */
  maxTouchdownSpeed: number;
  /** Seconds to swing from stowed to fully deployed. */
  deployTime: number;
  /**
   * The strut's pivot in part-local metres, for the left-side picture (as `shape`). Deploying
   * rotates the strut (and its foot) about this point by `deployAngle` times `PartState.deploy`.
   */
  hinge: Vec2;
  /** Swing when fully deployed (rad, CCW positive, for the left-side picture). */
  deployAngle: number;
  /** Centre of the foot pad when stowed, part-local, left-side picture. */
  foot: Vec2;
  /** Half the width of the foot pad (m). The pad's two ends are the leg's ground contacts. */
  footHalfWidth: number;
  /** How many of the LAST polygons in `shape` form the strut and foot (they swing with it). */
  strutPolys: number;
}
// --- end S9 region ---------------------------------------------------------------------------

export type PartCatalogue = Record<string, PartDef>;

// ---------------------------------------------------------------------------------------------
// Blueprints (what the rocket builder produces)
// ---------------------------------------------------------------------------------------------

export type Attachment =
  /** Child's `childNode` is joined to parent's `parentNode`. */
  | { kind: 'stack'; parentNode: string; childNode: string }
  /** Child sits on the parent's left or right side, `offsetY` metres above the parent's centre. */
  | { kind: 'radial'; side: 'left' | 'right'; offsetY: number };

export interface BlueprintPart {
  /** Unique within the blueprint. */
  id: string;
  /** PartDef id. */
  defId: string;
  /** null for the root part (always a command part). */
  parentId: string | null;
  /** null for the root part. */
  attach: Attachment | null;
  /** Centre of the part in the vessel-local frame: root part centre is (0,0), +y towards the nose. */
  pos: Vec2;
  /** Drawn mirrored left-right (the right-hand copy of a symmetric pair). */
  flip: boolean;
  /**
   * Stage in which this part activates: engines ignite, decouplers fire, parachutes deploy.
   * Stages fire in ascending order, 0 first. -1 = never activated by staging.
   */
  stage: number;
}

export interface Blueprint {
  version: 1;
  name: string;
  rootId: string;
  parts: BlueprintPart[];
}

// ---------------------------------------------------------------------------------------------
// Live vessels
// ---------------------------------------------------------------------------------------------

export type VesselId = string;

/**
 * - 'landed': fixed to the rotating surface.
 * - 'flight': force-integrated every physics step.
 * - 'rails':  coasting on a Kepler orbit, propagated analytically (time warp allowed).
 */
export type Situation = 'landed' | 'flight' | 'rails';

/** 'node' points along the next manoeuvre node's burn direction (Wave 3, S7). */
export type SasMode = 'off' | 'hold' | 'prograde' | 'retrograde' | 'node';

/**
 * A planned burn (Wave 3, S7). Delta-v is given in the orbit frame at time `ut`:
 * `prograde` along the velocity; `radial` perpendicular to the velocity, on the side pointing
 * away from the body (m/s). The two are independent: changing one never changes the other.
 * (Identical to the outward radial direction on a circular orbit.)
 */
export interface ManeuverNode {
  id: string;
  ut: number;
  prograde: number;
  radial: number;
}

export interface PartState {
  /** Unique within the vessel (carried over from the blueprint). */
  id: string;
  defId: string;
  /** Parent in the part tree; null for the vessel's root part. */
  parentId: string | null;
  /** Centre of the part in the vessel-local frame (same frame as BlueprintPart.pos). */
  pos: Vec2;
  flip: boolean;
  stage: number;
  /** Remaining propellant (kg). */
  resources: Resources;
  /** Engine ignited / parachute deployed. */
  active: boolean;
  /** Deployment fraction 0..1 for parachutes and legs; absent = fully deployed when active. (S9) */
  deploy?: number;
  /** Set by the sim each step: this engine produced thrust. Absent = unknown. (S9 sets, S10 reads) */
  burning?: boolean;
}

export interface VesselState {
  id: VesselId;
  name: string;
  /** Body whose sphere of influence the vessel is in. `pos` and `vel` are relative to it. */
  parentBodyId: BodyId;
  situation: Situation;
  /** Centre of mass, in the parent body's non-rotating centred frame (m). */
  pos: Vec2;
  /** Velocity of the centre of mass in that frame (m/s). */
  vel: Vec2;
  /**
   * Attitude (rad). The nose (vessel-local +y) points along world (-sin(angle), cos(angle)).
   * angle = 0 means nose towards world +y. A vessel standing upright at world polar angle
   * theta has angle = theta - PI/2.
   */
  angle: number;
  /** Angular velocity (rad/s), CCW positive. */
  angVel: number;
  /** 0..1 */
  throttle: number;
  sasMode: SasMode;
  /** Attitude held when sasMode is 'hold' (rad). */
  sasTarget: number;
  /** The next stage number that pressing "stage" will fire. */
  nextStage: number;
  rootPartId: string;
  parts: PartState[];
  /** Valid (non-null) whenever situation === 'rails'. */
  orbit: OrbitElements | null;
  /** Body-fixed surface angle while situation === 'landed', else null. */
  landedSurfaceAngle: number | null;
  /** Mission elapsed time start (ut at launch). */
  launchUt: number;
  /** Planned burns, earliest first. Absent = none. (Wave 3, S7) */
  nodes?: ManeuverNode[];
  /**
   * Set by `World.switchVessel` when the player switches away from this vessel while it is in
   * flight; cleared when it becomes the active vessel again, lands or goes on rails. A vessel
   * with a command part so
   * left is never removed as out-of-range debris, even after the vessel the player went to is
   * gone. Absent = false. (Wave 4, S13)
   */
  leftInFlight?: boolean;
  /**
   * Ground-relative speed (m/s) of the first contact of the touchdown in progress, kept by the
   * contact code while the vessel rocks or slides before settling and reported as the `landed`
   * event's speed. Absent while clear of the ground. (Wave 4, S13)
   */
  touchdownSpeed?: number;
}

export interface WorldState {
  /** Universal time (s). */
  ut: number;
  vessels: VesselState[];
  /** The vessel the player controls; null if none. */
  activeVesselId: VesselId | null;
  /** Index into WARP_RATES. */
  warpIndex: number;
  /** Monotonic counter used to mint vessel ids deterministically. */
  nextVesselSeq: number;
  /**
   * Warp-to in progress (ControlInput.warpTo): the world raises warp as far as it may and stops
   * at 1x exactly at `ut`. Absent when there is none. Cleared by any player warp step or manual
   * control, by any other automatic stop, an SOI change, or a change of active vessel.
   */
  warpTarget?: WarpTarget;
}

/** What ControlInput.warpTo can aim at: WARP_TO_LEAD seconds before it (see src/core/world.ts). */
export type WarpToKind = 'apoapsis' | 'periapsis' | 'node';

export interface WarpTarget {
  kind: WarpToKind;
  /** The vessel the target belongs to (it lapses if another vessel becomes active). */
  vesselId: VesselId;
  /** Universal time to stop at (s). */
  ut: number;
}

/** Time-warp multipliers. Indices 0..3 are "physics warp" (more steps); the rest need rails. */
export const WARP_RATES = [1, 2, 3, 4, 10, 50, 100, 1000, 10000, 100000, 1000000] as const;
/** Highest index of WARP_RATES that is allowed while any loaded vessel is force-integrated. */
export const MAX_PHYSICS_WARP_INDEX = 3;
/** Fixed physics step (s). */
export const PHYSICS_DT = 1 / 60;
/** Standard gravity used in the rocket equation (m/s^2). */
export const G0 = 9.80665;

// ---------------------------------------------------------------------------------------------
// Input and events
// ---------------------------------------------------------------------------------------------

/** Player intent for one physics step. Applied to the active vessel. */
export interface ControlInput {
  /** -1..1. +1 = rotate counter-clockwise. */
  rotate: number;
  /** -1..1. Throttle change direction; the world applies THROTTLE_RATE per second. */
  throttleRate: number;
  /** If non-null, snap throttle to this value (0..1). */
  throttleSet: number | null;
  /** Edge-triggered: fire the next stage. */
  stage: boolean;
  /** Edge-triggered: cycle SAS off -> hold -> prograde -> retrograde -> off. */
  sasCycle: boolean;
  /** If non-null, set SAS mode directly. */
  sasMode: SasMode | null;
  /** Edge-triggered: change the warp index by this much (clamped by the world). */
  warpStep: -1 | 0 | 1;
  /**
   * Edge-triggered, optional: warp to WARP_TO_LEAD seconds before the active vessel's next
   * apoapsis, periapsis or manoeuvre-node burn start (resolved by the world when it arrives).
   * `null` cancels a warp-to in progress and returns to 1x. Absent: no request.
   */
  warpTo?: WarpToKind | null;
}

/** Throttle change per second when the throttle keys are held. */
export const THROTTLE_RATE = 0.5;

export const NEUTRAL_INPUT: Readonly<ControlInput> = Object.freeze({
  rotate: 0,
  throttleRate: 0,
  throttleSet: null,
  stage: false,
  sasCycle: false,
  sasMode: null,
  warpStep: 0,
});

export type SimEvent =
  | { type: 'staged'; ut: number; vesselId: VesselId; stage: number }
  | { type: 'vesselSplit'; ut: number; vesselId: VesselId; newVesselId: VesselId }
  | { type: 'partDestroyed'; ut: number; vesselId: VesselId; partId: string; defId: string }
  | { type: 'engineFlameout'; ut: number; vesselId: VesselId; partId: string }
  | { type: 'situationChanged'; ut: number; vesselId: VesselId; from: Situation; to: Situation }
  | { type: 'soiChanged'; ut: number; vesselId: VesselId; from: BodyId; to: BodyId }
  | { type: 'landed'; ut: number; vesselId: VesselId; bodyId: BodyId; speed: number }
  | { type: 'crashed'; ut: number; vesselId: VesselId; bodyId: BodyId; speed: number }
  | { type: 'vesselRemoved'; ut: number; vesselId: VesselId; reason: string }
  | { type: 'warpChanged'; ut: number; warpIndex: number; reason: string };

// ---------------------------------------------------------------------------------------------
// The world
// ---------------------------------------------------------------------------------------------

export interface World {
  readonly system: StarSystem;
  readonly catalogue: PartCatalogue;
  /** Plain serialisable data. May be replaced wholesale (fixtures, loading a save). */
  state: WorldState;
  /**
   * Advance the simulation by `dt` seconds and return what happened. This is the ONLY way time
   * moves. Deterministic: same state + same inputs = same result.
   * Callers pass PHYSICS_DT while physics is running; larger dt is only valid when every
   * vessel is landed or on rails (see src/app/loop.ts for how warp turns into step calls).
   */
  step(dt: number, input: ControlInput): SimEvent[];
  /** Put a new vessel on the launch pad, make it the active vessel, and return its id. */
  spawnOnPad(blueprint: Blueprint): VesselId;
  /**
   * Replace a vessel's planned manoeuvre nodes (the map UI's only way to change the world).
   * Nodes are stored sorted by `ut`. (Wave 3, S7)
   */
  setManeuverNodes(vesselId: VesselId, nodes: ManeuverNode[]): void;
  /**
   * Make another vessel the active one. Refused (returns false) if the target does not exist,
   * or if the current active vessel is in `flight` and the target is not in the same sphere of
   * influence within 2 km (in that case the vessel left behind has its throttle cut).
   * Resets warp to 1x. (Wave 3, S11)
   */
  switchVessel(vesselId: VesselId): boolean;
  /**
   * Give a vessel a new name (trimmed, at most 40 characters). Returns false, changing nothing,
   * if there is no such vessel or the name is empty. (Wave 4, S13)
   */
  renameVessel(vesselId: VesselId, name: string): boolean;
  /**
   * Remove a vessel from the world for good (the tracking station's "terminate", recovery by
   * the app). If it was the active vessel there is then no active vessel and warp goes back to
   * 1x. Returns the `vesselRemoved` event (with `reason`) for the caller to pass on with the
   * step's events, or null if there is no such vessel. (Wave 4, S13)
   */
  removeVessel(vesselId: VesselId, reason: string): SimEvent | null;
  /**
   * Stop flying the active vessel (returning to the hub): its throttle is cut, it stays in the
   * world, there is no active vessel and warp goes back to 1x. (Wave 4, S13)
   */
  releaseActiveVessel(): void;
}

// ---------------------------------------------------------------------------------------------
// Orbit prediction
// ---------------------------------------------------------------------------------------------

/** One conic segment of a predicted trajectory, within a single sphere of influence. */
export interface TrajectoryPatch {
  bodyId: BodyId;
  elements: OrbitElements;
  startUt: number;
  /** Infinity for a closed orbit that never leaves. */
  endUt: number;
  /** Why the patch ends. */
  end: 'none' | 'soiExit' | 'soiEnter' | 'impact' | 'atmosphere';
  /** Body entered/returned to when end is 'soiEnter' or 'soiExit'. */
  nextBodyId: BodyId | null;
}

// ---------------------------------------------------------------------------------------------
// Saves
// ---------------------------------------------------------------------------------------------

export interface SaveGame {
  version: 1;
  /** Free-text label; the core never reads the clock. */
  label: string;
  world: WorldState;
}
