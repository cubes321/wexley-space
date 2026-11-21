/**
 * Flight-physics tuning constants (S2). Everything that is a judgement call rather than a law of
 * physics lives here, so it can be retuned in one place.
 */

// --- SAS ------------------------------------------------------------------------------------------

/** Attitude loop: desired turn rate per radian of attitude error (1/s). */
export const SAS_ATTITUDE_GAIN = 2.0;
/**
 * Fraction of the available angular acceleration SAS plans to brake with. Below 1 so that
 * changes in inertia and aerodynamic torque do not make it overshoot.
 */
export const SAS_BRAKE_FRACTION = 0.5;
/** Rate loop time constant (s): how quickly SAS removes a turn-rate error. */
export const SAS_RATE_TIME = 0.25;
/** Below this reference speed (m/s) prograde/retrograde has no direction and only damps spin. */
export const SAS_MIN_PROGRADE_SPEED = 0.5;

// --- Aerodynamics -----------------------------------------------------------------------------------

/**
 * Fins (parts of category 'aero') also resist airflow ACROSS the vessel: an extra force
 * `-FIN_LATERAL_FACTOR * 0.5 * rho * cdA * |v_air| * v_lateral` along the vessel's lateral axis.
 * Without it drag is the same in every direction, and the starter rocket's drag centre sits
 * above its centre of mass whatever the fins do (fins are 0.3 of its 2.75 m^2 of cdA).
 */
export const FIN_LATERAL_FACTOR = 8;

/**
 * Largest stiffness number (rate * dt) one integration sub-step may see. Big parachutes on light
 * vessels are stiff enough to make a 1/60 s explicit step overshoot; such steps are split.
 */
export const AERO_MAX_STIFFNESS_PER_SUBSTEP = 0.4;
/** Upper bound on sub-steps per physics step. */
export const MAX_SUBSTEPS = 64;

// --- Terrain contact ----------------------------------------------------------------------------------

/**
 * Largest angle (rad) between the nose and local vertical for a touchdown to count as
 * "upright". An upright, survivable touchdown snaps straight into `landed`.
 */
export const LAND_MAX_TILT = 0.35;
/**
 * A vessel touching the ground but NOT upright is pushed out of the terrain with an inelastic
 * impulse (so it topples). Once its centre of mass moves slower than this relative to the
 * ground (m/s) and it turns slower than LAND_REST_SPIN relative to the ground (rad/s), it settles
 * into `landed` where it lies, keeping its tilt.
 */
export const LAND_REST_SPEED = 0.3;
export const LAND_REST_SPIN = 0.05;
/** Friction coefficient for the toppling contact impulse. */
export const GROUND_FRICTION = 0.8;
/** Sequential-impulse passes over the contact points per sub-step. */
export const CONTACT_ITERATIONS = 4;
/** Extra margin (m) above the highest terrain before contact checks are skipped. */
export const CONTACT_SKIP_MARGIN = 50;
