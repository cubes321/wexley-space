import { bodyRotationAngle } from '../../core/bodies/surface';
import { bodyStateAt } from '../../core/orbit';
import type { BodyId, PartCatalogue, StarSystem, VesselState, WorldState } from '../../core/types';
import { vesselFromBlueprint } from '../../core/vessel/fromBlueprint';
import { emptyWorldState, placeOnSurface } from '../../core/world';
import { STARTER_ROCKET } from '../../data/starterRocket';

/**
 * Static world snapshots for developing and checking scenes without a working simulation.
 * Owned by Session 0. Load one with `?fixture=<name>` or `__wex.loadFixture('<name>')`.
 *
 * The state vectors are computed here from textbook formulas (circular speed, vis-viva), not
 * from src/core/orbit, so the fixtures work before S1 lands and act as an independent check
 * on it afterwards.
 */

/** Low circular orbits (metres above the datum), one per body: `<body>-orbit`. (Wave 3, S8) */
const LOW_ORBITS = {
  cinder: 25_000,
  veil: 110_000,
  pip: 30_000,
  morrow: 10_000,
  ochre: 60_000,
  grist: 6_000,
  bombast: 350_000,
  tassel: 8_000,
  gavel: 20_000,
  bluster: 30_000,
  hush: 20_000,
} as const;
type LowOrbitBody = keyof typeof LOW_ORBITS;

/** Landed states: `<body>-landed`. (Wave 3, S8) */
const LANDED = ['pip', 'ochre', 'veil'] as const;
type LandedBody = (typeof LANDED)[number];

export type FixtureName = 'pad' | 'orbit' | 'transfer' | `${LowOrbitBody}-orbit` | `${LandedBody}-landed`;
export const FIXTURE_NAMES: FixtureName[] = [
  'pad',
  'orbit',
  'transfer',
  ...(Object.keys(LOW_ORBITS) as LowOrbitBody[]).map((b) => `${b}-orbit` as const),
  ...LANDED.map((b) => `${b}-landed` as const),
];

type FixtureFn = (system: StarSystem, catalogue: PartCatalogue) => WorldState;

function starter(catalogue: PartCatalogue): VesselState {
  return vesselFromBlueprint(STARTER_ROCKET, catalogue, 'v1');
}

/** Only the second stage: what is left after stage 1 has fired. */
function upperStage(catalogue: PartCatalogue): VesselState {
  const v = starter(catalogue);
  const keep = new Set(['pod', 'chute', 'tank-u', 'engine-u']);
  v.parts = v.parts.filter((p) => keep.has(p.id));
  v.nextStage = 2;
  const engine = v.parts.find((p) => p.id === 'engine-u')!;
  engine.active = true;
  return v;
}

function worldWith(vessel: VesselState, ut: number): WorldState {
  return { ...emptyWorldState(), ut, vessels: [vessel], activeVesselId: vessel.id, nextVesselSeq: 2 };
}

/** The starter rocket standing on the launch pad at ut = 0. */
const pad: FixtureFn = (system, catalogue) => {
  const v = starter(catalogue);
  const site = system.launchSite;
  placeOnSurface(v, system, catalogue, site.bodyId, site.surfaceAngle, 0);
  return worldWith(v, 0);
};

/**
 * The second stage in an 80 km circular, counter-clockwise orbit of Brindle, directly above
 * the +y axis, pointing prograde, half its propellant left. ut = 600.
 */
const orbit: FixtureFn = (system, catalogue) => {
  const ut = 600;
  const body = system.bodies.brindle;
  const r = body.radius + 80_000;
  const speed = Math.sqrt(body.mu / r);
  const v = upperStage(catalogue);
  v.parentBodyId = 'brindle';
  v.situation = 'rails';
  v.pos = { x: 0, y: r };
  v.vel = { x: -speed, y: 0 };
  v.angle = Math.PI / 2; // nose along -x = prograde
  v.sasMode = 'prograde';
  v.parts.find((p) => p.id === 'tank-u')!.resources.liquid = 1000;
  v.orbit = { a: r, e: 0, argPe: 0, meanAnomalyAtEpoch: Math.PI / 2, epoch: ut, dir: 1 };
  return worldWith(v, ut);
};

/**
 * The second stage at the periapsis of a transfer ellipse from an 80 km Brindle orbit out to
 * Pip's orbit, timed so that it arrives at apoapsis just as Pip gets there. ut = 0.
 * A correct map view shows the ellipse ending in a Pip sphere-of-influence encounter.
 */
const transfer: FixtureFn = (system, catalogue) => {
  const ut = 0;
  const brindle = system.bodies.brindle;
  const pip = system.bodies.pip;
  const rPe = brindle.radius + 80_000;
  const rAp = pip.orbit!.a;
  const a = (rPe + rAp) / 2;
  const e = (rAp - rPe) / (rAp + rPe);
  const transferTime = Math.PI * Math.sqrt((a * a * a) / brindle.mu);
  const pipRate = Math.sqrt(brindle.mu / (rAp * rAp * rAp));
  // Pip's polar angle when we reach apoapsis; apoapsis is opposite periapsis.
  const pipAngleAtArrival = pip.orbit!.meanAnomalyAtEpoch + pipRate * (ut + transferTime - pip.orbit!.epoch);
  const argPe = pipAngleAtArrival - Math.PI;
  const speedPe = Math.sqrt(brindle.mu * (2 / rPe - 1 / a));
  const v = upperStage(catalogue);
  v.parentBodyId = 'brindle';
  v.situation = 'rails';
  v.pos = { x: rPe * Math.cos(argPe), y: rPe * Math.sin(argPe) };
  v.vel = { x: -speedPe * Math.sin(argPe), y: speedPe * Math.cos(argPe) };
  v.angle = argPe; // nose along the velocity (prograde)
  v.sasMode = 'prograde';
  v.parts.find((p) => p.id === 'tank-u')!.resources.liquid = 600;
  v.orbit = { a, e, argPe, meanAnomalyAtEpoch: 0, epoch: ut, dir: 1 };
  return worldWith(v, ut);
};

/**
 * World polar angle (in the body's frame) a little way round from the direction of the body's
 * parent, or of the star for planets: a vessel there sees the parent (or Halden) high in its
 * sky. For the star itself, any angle.
 */
function skyFacingAngle(system: StarSystem, bodyId: BodyId, ut: number): number {
  const p = bodyStateAt(system, bodyId, ut).pos;
  if (p.x === 0 && p.y === 0) return Math.PI / 2;
  return Math.atan2(-p.y, -p.x) - 0.6;
}

/**
 * The second stage in a circular, counter-clockwise orbit `altitude` metres above `bodyId`'s
 * datum, pointing prograde, half its propellant left, positioned so the parent body (or the
 * star) is up in its sky. ut = 600.
 */
function lowOrbit(bodyId: BodyId, altitude: number): FixtureFn {
  return (system, catalogue) => {
    const ut = 600;
    const body = system.bodies[bodyId];
    const r = body.radius + altitude;
    const speed = Math.sqrt(body.mu / r);
    const theta = skyFacingAngle(system, bodyId, ut);
    const v = upperStage(catalogue);
    v.parentBodyId = bodyId;
    v.situation = 'rails';
    v.pos = { x: r * Math.cos(theta), y: r * Math.sin(theta) };
    v.vel = { x: -speed * Math.sin(theta), y: speed * Math.cos(theta) };
    v.angle = theta; // nose along the velocity (prograde)
    v.sasMode = 'prograde';
    v.parts.find((p) => p.id === 'tank-u')!.resources.liquid = 1000;
    v.orbit = { a: r, e: 0, argPe: 0, meanAnomalyAtEpoch: theta, epoch: ut, dir: 1 };
    return worldWith(v, ut);
  };
}

/** The second stage standing on `bodyId`, with the parent body (or the star) in its sky. */
function landed(bodyId: BodyId): FixtureFn {
  return (system, catalogue) => {
    const ut = 600;
    const body = system.bodies[bodyId];
    const v = upperStage(catalogue);
    v.parts.find((p) => p.id === 'tank-u')!.resources.liquid = 1000;
    v.throttle = 0;
    const surfaceAngle = skyFacingAngle(system, bodyId, ut) - bodyRotationAngle(body, ut);
    placeOnSurface(v, system, catalogue, bodyId, surfaceAngle, ut);
    return worldWith(v, ut);
  };
}

const FIXTURES: Record<FixtureName, FixtureFn> = {
  pad,
  orbit,
  transfer,
  ...(Object.fromEntries(
    (Object.entries(LOW_ORBITS) as [LowOrbitBody, number][]).map(([b, alt]) => [`${b}-orbit`, lowOrbit(b, alt)]),
  ) as Record<`${LowOrbitBody}-orbit`, FixtureFn>),
  ...(Object.fromEntries(LANDED.map((b) => [`${b}-landed`, landed(b)])) as Record<`${LandedBody}-landed`, FixtureFn>),
};

export function loadFixture(
  name: FixtureName,
  system: StarSystem,
  catalogue: PartCatalogue,
): WorldState {
  const fn = FIXTURES[name];
  if (!fn) throw new Error(`Unknown fixture "${name}". Known: ${FIXTURE_NAMES.join(', ')}`);
  return fn(system, catalogue);
}
