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
/**
 * Seconds a staged parachute takes to open fully (S9). Its drag area grows with the square of
 * the deployment fraction, so most of the pull arrives in the second half.
 */
export const PARACHUTE_DEPLOY_TIME = 1.5;

// --- Terrain contact ----------------------------------------------------------------------------------

/**
 * A vessel touching the ground is pushed out of the terrain with inelastic impulses (so it rocks,
 * slides or topples). Once its centre of mass moves slower than this relative to the ground
 * (m/s), it turns slower than LAND_REST_SPIN relative to the ground (rad/s), and its support is
 * stable, it settles into `landed` as it stands, keeping its tilt. (S9: there is no longer an
 * "upright enough" snap.)
 */
export const LAND_REST_SPEED = 0.3;
export const LAND_REST_SPIN = 0.05;
/** Half the baseline (m) over which the terrain slope under a contact point is measured. */
export const SLOPE_BASELINE = 1.0;
/** Points within this height (m) of the terrain count as supporting a vessel at rest. */
export const SUPPORT_SLOP = 0.05;
/**
 * The centre of mass must lie at least this far (m, horizontally) inside the outermost support
 * points for a vessel to settle; closer to the edge it is balanced, not standing.
 */
export const SUPPORT_MARGIN = 0.02;
/**
 * Landing-leg suspension. A fully deployed leg's foot is a spring-damper, not a rigid stop: it
 * may sink up to LEG_STROKE metres into the ground (the strut compressing), pushed back by a
 * spring and a damper sized so that with ALL the vessel's feet down it would bounce at
 * LEG_SPRING_HZ. Each foot point gets an equal share of the vessel's mass. Past the stroke the
 * foot is a rigid contact again.
 *
 * Compression is lightly damped and extension heavily (LEG_EXTENSION_DAMPING_RATIO): the first
 * foot down must not slam (a stiff or strongly damped first foot is a pivot, and turns a lander's
 * fall into spin before its other foot arrives), and what the springs take in must not come back
 * out as a bounce. With rigid feet a lander touching down one foot first (any slope, any tilt)
 * bounced off the other foot and toppled.
 */
export const LEG_SPRING_HZ = 1.5;
export const LEG_DAMPING_RATIO = 0.3;
export const LEG_EXTENSION_DAMPING_RATIO = 3;
export const LEG_STROKE = 0.6;
/**
 * Legs are sprung only while the vessel's nose is within this angle (rad) of the ground's normal
 * (loaded along their struts). A vessel falling on its side meets the ground with rigid feet.
 */
export const LEG_SPRING_MAX_TILT = Math.PI / 4;
/**
 * A vessel on its legs settles only once every foot on its spring moves slower than this (m/s)
 * along the ground's normal: the struts have finished re-extending.
 */
export const LEG_REST_SPEED = 0.02;
/**
 * ...and once its leg springs together push no harder than this many times its weight (at rest
 * they push exactly its weight, less what any rigid point carries).
 */
export const LEG_REST_LOAD = 1.25;
/**
 * Friction coefficient of a foot pad on its spring (GROUND_FRICTION elsewhere). Pads skid on
 * loose ground: a lander touching down with some sideways drift slides a little instead of
 * tripping over its feet. A lander still stands on slopes up to atan(0.4), about 22 degrees.
 */
export const LEG_FOOT_FRICTION = 0.4;
/** Friction coefficient for the toppling contact impulse. */
export const GROUND_FRICTION = 0.8;
/** Sequential-impulse passes over the contact points per sub-step. */
export const CONTACT_ITERATIONS = 12;
/** Extra margin (m) above the highest terrain before contact checks are skipped. */
export const CONTACT_SKIP_MARGIN = 50;
/**
 * A touchdown is over (the remembered first-contact speed is forgotten) once no contact point
 * is within this many metres of the terrain: rocking and sliding never lift a vessel this far;
 * a hop or a take-off does. (Wave 4, S13)
 */
export const TOUCHDOWN_RESET_HEIGHT = 3;

// --- Rails, time warp and debris (S5) ------------------------------------------------------------

/**
 * A coasting vessel goes on rails only this far (m) above the rails floor (the atmosphere top or
 * the terrain-clearance altitude, whichever is higher). It comes off rails exactly at the floor,
 * so the margin stops a vessel that has just left rails from going straight back on.
 */
export const RAILS_ENTRY_MARGIN = 100;
/** Largest attitude error (rad) from the SAS target for a vessel to go on rails. */
export const RAILS_ATTITUDE_TOL = 0.02;
/** Largest spin (rad/s) a vessel with SAS on may have to go on rails. */
export const RAILS_SPIN_TOL = 0.01;

/**
 * Debris (any vessel the player is not flying) is simulated in `flight` only while it is within
 * this distance (m) of the active vessel and cannot go on rails; otherwise it is put on rails or,
 * if it is inside the atmosphere / below terrain clearance, removed.
 */
export const DEBRIS_RANGE = 2_000;

/**
 * Time warp eases down ahead of an event (SOI change, atmosphere entry, descent below terrain
 * clearance): the rate drops until the event is at least this many ticks (1/60 s of wall-clock
 * time each) away.
 */
export const WARP_LOOKAHEAD_TICKS = 30;
/**
 * Lowest altitude for each rails warp index (4 = 10x ... 10 = 1,000,000x), as height above the
 * rails floor in units of the body's radius. Rails are exact and warp always stops at the next
 * event, so these are about comfort, not safety: any orbit may run at up to 10,000x (a low
 * orbit goes round several times a second); the two fastest rates need some height.
 */
export const WARP_ALTITUDE_RADII: Readonly<Record<number, number>> = {
  4: 0,
  5: 0,
  6: 0,
  7: 0,
  8: 0,
  9: 0.25,
  10: 2,
};
/** Safety cap on the events one `step` may process before it gives up for this call. */
export const MAX_EVENTS_PER_STEP = 64;
