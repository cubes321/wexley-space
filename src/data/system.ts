import type { BodyDef, OrbitElements, StarSystem } from '../core/types';

/**
 * The Halden system. All names and worlds are original to Wexley Space Corporation.
 *
 * Milestone 1 ships the star, the home world and its inner moon. The full roster (Cinder, Veil,
 * Morrow, Ochre, Bombast, Hush) is specified in docs/DESIGN.md and added in Wave 3.
 *
 * Bodies are authored from radius + surface gravity; mu and SOI radius are derived.
 */

const circular = (a: number, phase: number): OrbitElements => ({
  a,
  e: 0,
  argPe: 0,
  meanAnomalyAtEpoch: phase,
  epoch: 0,
  dir: 1,
});

const muFromSurfaceGravity = (g: number, radius: number): number => g * radius * radius;
const soiRadius = (a: number, mu: number, parentMu: number): number => a * Math.pow(mu / parentMu, 0.4);
const circularPeriod = (a: number, parentMu: number): number =>
  2 * Math.PI * Math.sqrt((a * a * a) / parentMu);

const HALDEN_MU = 1.2e18;

const halden: BodyDef = {
  id: 'halden',
  name: 'Halden',
  parent: null,
  mu: HALDEN_MU,
  radius: 2.5e8,
  soiRadius: Infinity,
  orbit: null,
  rotationPeriod: 0,
  rotationAtEpoch: 0,
  atmosphere: null,
  terrain: null,
  colour: 0xffd27a,
};

const BRINDLE_RADIUS = 640_000;
const BRINDLE_MU = muFromSurfaceGravity(9.81, BRINDLE_RADIUS);
const BRINDLE_SMA = 14e9;

/** Body-fixed surface angle of the Wexley launch complex on Brindle. */
export const LAUNCH_SITE_ANGLE = Math.PI / 2;

const brindle: BodyDef = {
  id: 'brindle',
  name: 'Brindle',
  parent: 'halden',
  mu: BRINDLE_MU,
  radius: BRINDLE_RADIUS,
  soiRadius: soiRadius(BRINDLE_SMA, BRINDLE_MU, HALDEN_MU),
  orbit: circular(BRINDLE_SMA, 0),
  rotationPeriod: 21_600,
  rotationAtEpoch: 0,
  atmosphere: {
    height: 64_000,
    scaleHeight: 5_600,
    seaLevelDensity: 1.225,
    seaLevelPressure: 1,
    colour: 0x6fb4e8,
  },
  terrain: {
    seed: 1977,
    maxHeight: 4_000,
    flatSites: [{ surfaceAngle: LAUNCH_SITE_ANGLE, halfWidth: 2_000 / BRINDLE_RADIUS }],
    colour: 0x4f7d4a,
  },
  colour: 0x3f7fb8,
};

const PIP_RADIUS = 190_000;
const PIP_MU = muFromSurfaceGravity(1.5, PIP_RADIUS);
const PIP_SMA = 11_000_000;

const pip: BodyDef = {
  id: 'pip',
  name: 'Pip',
  parent: 'brindle',
  mu: PIP_MU,
  radius: PIP_RADIUS,
  soiRadius: soiRadius(PIP_SMA, PIP_MU, BRINDLE_MU),
  orbit: circular(PIP_SMA, 0),
  // Tidally locked: one rotation per orbit.
  rotationPeriod: circularPeriod(PIP_SMA, BRINDLE_MU),
  rotationAtEpoch: 0,
  atmosphere: null,
  terrain: { seed: 4242, maxHeight: 3_000, flatSites: [], colour: 0x9a968f },
  colour: 0xb5b0a6,
};

export const HALDEN_SYSTEM: StarSystem = {
  rootId: 'halden',
  bodies: { halden, brindle, pip },
  launchSite: { bodyId: 'brindle', surfaceAngle: LAUNCH_SITE_ANGLE, name: 'Wexley Launch Complex' },
};
