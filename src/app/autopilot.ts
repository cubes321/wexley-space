import type { BodyDef, ControlInput, OrbitElements, PartCatalogue, StarSystem, VesselState, World } from '../core/types';
import { NEUTRAL_INPUT } from '../core/types';
import { inAtmosphere } from '../core/bodies/atmosphere';
import { altitudeAt, surfaceVelocityAt } from '../core/bodies/surface';
import { clamp, wrapAngle } from '../core/math/vec2';
import { apoapsisRadius, periapsisRadius, stateToElements, timeToApoapsis } from '../core/orbit';
import { vesselMassProps } from '../core/vessel/massProps';
import { activeEngines } from '../core/flight/propulsion';
import { isThrusting } from '../core/flight/rails';

/**
 * A simple gravity-turn autopilot that flies a two-stage rocket like "Intern One" from the pad to
 * a low circular orbit, and later back down under its parachute. It only reads `world.state` and
 * returns ControlInput, so it is the same thing a player does with the keyboard: the flagship
 * scripted flight (tests/padToOrbit.test.ts) uses it, and in the browser `__wex.autopilot()`
 * drives the real game with it.
 *
 * Ascent: full throttle straight up; at KICK_SPEED tip KICK_ANGLE towards the east (the way the
 * planet turns) and, once the velocity has followed, let SAS hold surface prograde (a gravity
 * turn). Stage when an engine flames out. Cut the engine when the apoapsis reaches the target,
 * coast to it and circularise.
 *
 * Descent: point retrograde, burn until the periapsis is well inside the atmosphere, coast down,
 * keep retrograde, open the parachute below a safe speed.
 */

export interface AscentPlan {
  /** Surface speed (m/s) at which the pitch-over starts. */
  kickSpeed: number;
  /** Pitch-over angle (rad from vertical, towards the east). */
  kickAngle: number;
  /** Apoapsis altitude (m) to coast to. */
  targetApoapsis: number;
  /** Stop circularising once the periapsis altitude passes this (m). */
  targetPeriapsis: number;
}

export const DEFAULT_ASCENT: AscentPlan = {
  kickSpeed: 50,
  kickAngle: 0.14,
  targetApoapsis: 90_000,
  targetPeriapsis: 80_000,
};

/** The parachute is opened below this fraction of its safe speed. */
const CHUTE_SPEED_FRACTION = 0.9;
/** Below this altitude (m), a descent still too fast for the parachute burns retrograde. */
const BRAKE_ALTITUDE = 12_000;

export type AutopilotPhase =
  | 'launch'
  | 'vertical'
  | 'kick'
  | 'gravityTurn'
  | 'coast'
  | 'circularise'
  | 'orbit'
  | 'deorbitAlign'
  | 'deorbitBurn'
  | 'descent'
  | 'parachute'
  | 'landed'
  | 'lost';

export interface FlightTelemetry {
  body: BodyDef;
  altitude: number;
  /** Surface-relative speed (m/s). */
  airSpeed: number;
  elements: OrbitElements;
  apoapsisAlt: number;
  periapsisAlt: number;
  /** Polar angle of the vessel (rad). */
  polar: number;
}

export function telemetry(system: StarSystem, v: VesselState, ut: number): FlightTelemetry {
  const body = system.bodies[v.parentBodyId];
  const air = surfaceVelocityAt(body, v.pos);
  const elements = v.orbit ?? stateToElements({ pos: v.pos, vel: v.vel }, body.mu, ut);
  return {
    body,
    altitude: altitudeAt(body, v.pos),
    airSpeed: Math.hypot(v.vel.x - air.x, v.vel.y - air.y),
    elements,
    apoapsisAlt: elements.a > 0 ? apoapsisRadius(elements) - body.radius : Infinity,
    periapsisAlt: periapsisRadius(elements) - body.radius,
    polar: Math.atan2(v.pos.y, v.pos.x),
  };
}

function engineThrustVac(v: VesselState, catalogue: PartCatalogue): number {
  return activeEngines(v, catalogue).reduce((s, e) => s + e.spec.thrustVac, 0);
}

export class Autopilot {
  phase: AutopilotPhase = 'launch';
  /** ut of each phase change, for reports. */
  readonly log: { phase: AutopilotPhase; ut: number; altitude: number }[] = [];

  constructor(
    readonly system: StarSystem,
    readonly catalogue: PartCatalogue,
    readonly plan: AscentPlan = DEFAULT_ASCENT,
  ) {}

  private go(phase: AutopilotPhase, ut: number, altitude: number): void {
    this.phase = phase;
    this.log.push({ phase, ut, altitude });
  }

  /** Air speed (m/s) at which to open the parachutes of the vessel's next stage (0 if none). */
  private chuteSpeed(v: VesselState): number {
    let safe = Infinity;
    for (const p of v.parts) {
      const chute = this.catalogue[p.defId]?.parachute;
      if (chute && p.stage === v.nextStage) safe = Math.min(safe, chute.maxSafeSpeed);
    }
    return Number.isFinite(safe) ? safe * CHUTE_SPEED_FRACTION : 0;
  }

  /** Rotate command that turns the nose to `target` (PD on attitude). */
  private steer(v: VesselState, target: number): number {
    const err = wrapAngle(target - v.angle);
    return clamp(4 * err - 3 * v.angVel, -1, 1);
  }

  /** Controls for the ascent, from the pad to a circular orbit. Phase ends at 'orbit'. */
  ascend(world: World): ControlInput {
    const s = world.state;
    const v = s.vessels.find((x) => x.id === s.activeVesselId);
    if (!v) {
      if (this.phase !== 'lost') this.go('lost', s.ut, NaN);
      return NEUTRAL_INPUT;
    }
    const t = telemetry(this.system, v, s.ut);
    const up = t.polar - Math.PI / 2;
    const p = this.plan;

    // Stage whenever the burning stage runs dry (but never fire the parachute stage this way).
    const thrusting = isThrusting(v, t.body, this.catalogue);
    const stageNow =
      this.phase !== 'launch' &&
      this.phase !== 'coast' &&
      this.phase !== 'orbit' &&
      v.nextStage <= 1 &&
      !thrusting &&
      v.throttle > 0;

    switch (this.phase) {
      case 'launch':
        this.go('vertical', s.ut, t.altitude);
        return { ...NEUTRAL_INPUT, stage: true, throttleSet: 1, sasMode: 'hold' };
      case 'vertical':
        if (t.airSpeed >= p.kickSpeed) this.go('kick', s.ut, t.altitude);
        return NEUTRAL_INPUT;
      case 'kick': {
        const air = surfaceVelocityAt(t.body, v.pos);
        const velAngle = wrapAngle(Math.atan2(-(v.vel.x - air.x), v.vel.y - air.y) - up);
        if (velAngle >= p.kickAngle * 0.9) {
          this.go('gravityTurn', s.ut, t.altitude);
          return { ...NEUTRAL_INPUT, sasMode: 'prograde' };
        }
        return { ...NEUTRAL_INPUT, rotate: this.steer(v, up + p.kickAngle) };
      }
      case 'gravityTurn':
        if (stageNow) return { ...NEUTRAL_INPUT, stage: true };
        if (t.apoapsisAlt >= p.targetApoapsis) {
          this.go('coast', s.ut, t.altitude);
          return { ...NEUTRAL_INPUT, throttleSet: 0, sasMode: 'prograde' };
        }
        return NEUTRAL_INPUT;
      case 'coast': {
        // Out of the air, keep the apoapsis topped up against drag.
        if (inAtmosphere(t.body, t.altitude) && t.apoapsisAlt < p.targetApoapsis - 500) {
          return { ...NEUTRAL_INPUT, throttleSet: 0.2 };
        }
        const mass = vesselMassProps(v.parts, this.catalogue).mass;
        const thrust = engineThrustVac(v, this.catalogue) || 1;
        const rAp = apoapsisRadius(t.elements);
        const vCirc = Math.sqrt(t.body.mu / rAp);
        const vAp = Math.sqrt(t.body.mu * (2 / rAp - 1 / t.elements.a));
        const burnTime = ((vCirc - vAp) * mass) / thrust;
        const tAp = timeToApoapsis(t.elements, t.body.mu, s.ut);
        if (!inAtmosphere(t.body, t.altitude) && tAp <= burnTime / 2) {
          this.go('circularise', s.ut, t.altitude);
          return { ...NEUTRAL_INPUT, throttleSet: 1, sasMode: 'prograde' };
        }
        return { ...NEUTRAL_INPUT, throttleSet: v.throttle > 0 ? 0 : null };
      }
      case 'circularise':
        if (stageNow) return { ...NEUTRAL_INPUT, stage: true };
        if (t.periapsisAlt >= p.targetPeriapsis || (t.periapsisAlt > 71_000 && t.apoapsisAlt > p.targetApoapsis + 30_000)) {
          this.go('orbit', s.ut, t.altitude);
          return { ...NEUTRAL_INPUT, throttleSet: 0 };
        }
        return NEUTRAL_INPUT;
      default:
        return NEUTRAL_INPUT;
    }
  }

  /**
   * Controls for coming home from orbit: retrograde burn to a periapsis of `targetPeriapsis`,
   * then coast, keep retrograde, and open the parachute (the next stage) once slow enough. With
   * `brake`, a descent still too fast for the parachute low down burns leftover propellant.
   */
  descend(world: World, targetPeriapsis = 25_000, brake = false): ControlInput {
    const s = world.state;
    const v = s.vessels.find((x) => x.id === s.activeVesselId);
    if (!v) {
      if (this.phase !== 'lost') this.go('lost', s.ut, NaN);
      return NEUTRAL_INPUT;
    }
    const t = telemetry(this.system, v, s.ut);
    if (this.phase === 'orbit') {
      this.go('deorbitAlign', s.ut, t.altitude);
      return { ...NEUTRAL_INPUT, sasMode: 'retrograde', throttleSet: 0 };
    }
    switch (this.phase) {
      case 'deorbitAlign': {
        const retro = Math.atan2(v.vel.x, -v.vel.y);
        if (Math.abs(wrapAngle(retro - v.angle)) < 0.02 && Math.abs(v.angVel) < 0.02) {
          this.go('deorbitBurn', s.ut, t.altitude);
          return { ...NEUTRAL_INPUT, throttleSet: 1 };
        }
        return NEUTRAL_INPUT;
      }
      case 'deorbitBurn':
        if (t.periapsisAlt <= targetPeriapsis) {
          this.go('descent', s.ut, t.altitude);
          return { ...NEUTRAL_INPUT, throttleSet: 0 };
        }
        return NEUTRAL_INPUT;
      case 'descent':
        if (v.situation === 'landed') {
          this.go('landed', s.ut, t.altitude);
          return NEUTRAL_INPUT;
        }
        if (inAtmosphere(t.body, t.altitude) && t.airSpeed < this.chuteSpeed(v) && t.altitude < 25_000) {
          this.go('parachute', s.ut, t.altitude);
          return { ...NEUTRAL_INPUT, stage: true, throttleSet: 0 };
        }
        // Too fast for the parachute low down: brake with whatever propellant is left.
        if (brake && inAtmosphere(t.body, t.altitude) && t.altitude < BRAKE_ALTITUDE) {
          return { ...NEUTRAL_INPUT, throttleSet: 1, sasMode: 'retrograde' };
        }
        return NEUTRAL_INPUT;
      case 'parachute':
        if (v.situation === 'landed') this.go('landed', s.ut, t.altitude);
        return NEUTRAL_INPUT;
      default:
        return NEUTRAL_INPUT;
    }
  }
}
