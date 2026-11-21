import type { TerrainDetail } from '../core/bodies/surface';
import type { BodyDef, OrbitElements, StarSystem } from '../core/types';

/**
 * The Halden system. All names and worlds are original to Wexley Space Corporation.
 *
 * Halden (star); Cinder; Veil; Brindle (home) with moons Pip and Morrow; Ochre with its moon
 * Grist; the ringed gas giant Bombast with moons Tassel, Gavel and Bluster; far, eccentric Hush.
 * Brindle and Pip are exactly as in Milestone 1 (the flagship flight test depends on them).
 *
 * Bodies are authored from radius + surface gravity; mu and SOI radius are derived. Delta-v
 * budgets computed from these numbers are in docs/DELTAV.md.
 */

const circular = (a: number, phase: number): OrbitElements => ({
  a,
  e: 0,
  argPe: 0,
  meanAnomalyAtEpoch: phase,
  epoch: 0,
  dir: 1,
});

const ellipse = (a: number, e: number, argPe: number, phase: number): OrbitElements => ({
  a,
  e,
  argPe,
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
  kind: 'star',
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

interface SolidBody {
  id: string;
  name: string;
  parent: string;
  parentMu: number;
  radius: number;
  /** Surface gravity (m/s^2) at the datum radius. */
  g: number;
  orbit: OrbitElements;
  /** Sidereal rotation period (s, negative = clockwise); null = tidally locked. */
  rotationPeriod: number | null;
  rotationAtEpoch: number;
  atmosphere: BodyDef['atmosphere'];
  terrain: TerrainDetail;
  colour: number;
}

/**
 * A solid body from its authored numbers: derives mu, the SOI radius and, when tidally locked,
 * the rotation period (one turn per orbit; `rotationAtEpoch` = orbit angle at epoch + PI keeps
 * the surface angle 0 facing the parent).
 */
function solid(b: SolidBody): BodyDef {
  const mu = muFromSurfaceGravity(b.g, b.radius);
  return {
    id: b.id,
    name: b.name,
    parent: b.parent,
    mu,
    radius: b.radius,
    soiRadius: soiRadius(b.orbit.a, mu, b.parentMu),
    orbit: b.orbit,
    rotationPeriod: b.rotationPeriod ?? circularPeriod(b.orbit.a, b.parentMu),
    rotationAtEpoch: b.rotationAtEpoch,
    atmosphere: b.atmosphere,
    terrain: b.terrain,
    colour: b.colour,
    kind: 'rocky',
  };
}

// --- Inner worlds -------------------------------------------------------------------------------

/** Scorched, slow-turning and heavily cratered. Closest to Halden. */
const cinder = solid({
  id: 'cinder',
  name: 'Cinder',
  parent: 'halden',
  parentMu: HALDEN_MU,
  radius: 240_000,
  g: 2.6,
  orbit: ellipse(5.5e9, 0.09, 5.2, 2.4),
  rotationPeriod: 410_000,
  rotationAtEpoch: 0.3,
  atmosphere: null,
  terrain: {
    seed: 3141,
    maxHeight: 4_500,
    roughness: 1.1,
    flatSites: [],
    colour: 0x6b4a3a,
    craters: { count: 70, minRadius: 1_500, maxRadius: 18_000, depth: 0.06 },
  },
  colour: 0x8c5b45,
});

/** Heavy and smothered in a thick orange atmosphere; turns slowly backwards. */
const veil = solid({
  id: 'veil',
  name: 'Veil',
  parent: 'halden',
  parentMu: HALDEN_MU,
  radius: 680_000,
  g: 14,
  orbit: ellipse(9.8e9, 0.012, 1.1, 4.1),
  rotationPeriod: -540_000,
  rotationAtEpoch: 2.0,
  atmosphere: {
    height: 90_000,
    scaleHeight: 8_000,
    seaLevelDensity: 5.8,
    seaLevelPressure: 4.8,
    colour: 0xe0913f,
  },
  terrain: { seed: 2718, maxHeight: 5_000, roughness: 0.95, flatSites: [], colour: 0x9a6b3c },
  colour: 0xe3a857,
});

// --- Brindle's second moon ------------------------------------------------------------------------

/** Small, dark and cratered; far out in Brindle's sphere of influence. */
const morrow = solid({
  id: 'morrow',
  name: 'Morrow',
  parent: 'brindle',
  parentMu: BRINDLE_MU,
  radius: 70_000,
  g: 0.5,
  orbit: ellipse(42_000_000, 0.025, 0.4, 2.8),
  rotationPeriod: null,
  rotationAtEpoch: 0.4 + 2.8 + Math.PI,
  atmosphere: null,
  terrain: {
    seed: 5150,
    maxHeight: 1_500,
    roughness: 1.1,
    flatSites: [],
    colour: 0x6e6a72,
    craters: { count: 45, minRadius: 600, maxRadius: 7_000, depth: 0.06 },
  },
  colour: 0x8a8590,
});

// --- Ochre and Grist ------------------------------------------------------------------------------

const OCHRE_RADIUS = 330_000;
const OCHRE_G = 3.1;
const OCHRE_MU = muFromSurfaceGravity(OCHRE_G, OCHRE_RADIUS);

/** Dusty desert world with a thin atmosphere and stepped mesas. */
const ochre = solid({
  id: 'ochre',
  name: 'Ochre',
  parent: 'halden',
  parentMu: HALDEN_MU,
  radius: OCHRE_RADIUS,
  g: OCHRE_G,
  orbit: ellipse(21e9, 0.06, 0.8, 1.2),
  rotationPeriod: 32_400,
  rotationAtEpoch: 1.0,
  atmosphere: {
    height: 45_000,
    scaleHeight: 7_500,
    seaLevelDensity: 0.09,
    seaLevelPressure: 0.08,
    colour: 0xd9a77a,
  },
  terrain: {
    seed: 8080,
    maxHeight: 4_500,
    roughness: 1.25,
    flatSites: [],
    colour: 0xb0623a,
    terraces: 5,
    craters: { count: 12, minRadius: 2_000, maxRadius: 14_000, depth: 0.05 },
  },
  colour: 0xc8743f,
});

/** Ochre's lumpy little moon. */
const grist = solid({
  id: 'grist',
  name: 'Grist',
  parent: 'ochre',
  parentMu: OCHRE_MU,
  radius: 45_000,
  g: 0.2,
  orbit: ellipse(5_200_000, 0.04, 2.0, 0.6),
  rotationPeriod: null,
  rotationAtEpoch: 2.0 + 0.6 + Math.PI,
  atmosphere: null,
  terrain: {
    seed: 6061,
    maxHeight: 1_500,
    roughness: 1.15,
    flatSites: [],
    colour: 0x7d6a58,
    craters: { count: 18, minRadius: 500, maxRadius: 5_000, depth: 0.06 },
  },
  colour: 0x917c68,
});

// --- Bombast and its moons -----------------------------------------------------------------------

const BOMBAST_RADIUS = 5_800_000;
const BOMBAST_MU = muFromSurfaceGravity(8.5, BOMBAST_RADIUS);
const BOMBAST_SMA = 62e9;

/** The ringed gas giant. No solid surface: the datum radius is the cloud tops. */
const bombast: BodyDef = {
  id: 'bombast',
  name: 'Bombast',
  parent: 'halden',
  mu: BOMBAST_MU,
  radius: BOMBAST_RADIUS,
  soiRadius: soiRadius(BOMBAST_SMA, BOMBAST_MU, HALDEN_MU),
  orbit: ellipse(BOMBAST_SMA, 0.045, 4.0, 5.3),
  rotationPeriod: 14_400,
  rotationAtEpoch: 0,
  atmosphere: {
    height: 300_000,
    scaleHeight: 32_000,
    seaLevelDensity: 4.5,
    seaLevelPressure: 12,
    colour: 0xd8c08f,
  },
  terrain: null,
  colour: 0xc9a46b,
  kind: 'gas',
  rings: { inner: 1.35 * BOMBAST_RADIUS, outer: 2.25 * BOMBAST_RADIUS, colour: 0xd9c9a3 },
};

/** Small, pale moon just outside the rings. */
const tassel = solid({
  id: 'tassel',
  name: 'Tassel',
  parent: 'bombast',
  parentMu: BOMBAST_MU,
  radius: 90_000,
  g: 0.35,
  orbit: ellipse(28_000_000, 0, 0, 3.3),
  rotationPeriod: null,
  rotationAtEpoch: 3.3 + Math.PI,
  atmosphere: null,
  terrain: {
    seed: 7171,
    maxHeight: 1_800,
    roughness: 1.05,
    flatSites: [],
    colour: 0xa29c94,
    craters: { count: 30, minRadius: 400, maxRadius: 6_000, depth: 0.06 },
  },
  colour: 0xb3ada5,
});

/** Battered grey-brown moon, cratered all over. */
const gavel = solid({
  id: 'gavel',
  name: 'Gavel',
  parent: 'bombast',
  parentMu: BOMBAST_MU,
  radius: 260_000,
  g: 1.1,
  orbit: ellipse(70_000_000, 0.012, 1.7, 0.9),
  rotationPeriod: null,
  rotationAtEpoch: 1.7 + 0.9 + Math.PI,
  atmosphere: null,
  terrain: {
    seed: 9191,
    maxHeight: 4_500,
    roughness: 1.0,
    flatSites: [],
    colour: 0x6c625a,
    craters: { count: 90, minRadius: 800, maxRadius: 22_000, depth: 0.06 },
  },
  colour: 0x7f746a,
});

/** Big, icy and smooth: the outermost of Bombast's moons. */
const bluster = solid({
  id: 'bluster',
  name: 'Bluster',
  parent: 'bombast',
  parentMu: BOMBAST_MU,
  radius: 520_000,
  g: 1.9,
  orbit: ellipse(210_000_000, 0.02, 3.3, 4.6),
  rotationPeriod: null,
  rotationAtEpoch: 3.3 + 4.6 + Math.PI,
  atmosphere: null,
  terrain: {
    seed: 1313,
    maxHeight: 3_500,
    roughness: 1.0,
    flatSites: [],
    colour: 0xc6d4dc,
    craters: { count: 10, minRadius: 3_000, maxRadius: 25_000, depth: 0.05 },
  },
  colour: 0xd5e1e8,
});

// --- Hush -----------------------------------------------------------------------------------------

/** Dim, cold and far out on an eccentric orbit. */
const hush = solid({
  id: 'hush',
  name: 'Hush',
  parent: 'halden',
  parentMu: HALDEN_MU,
  radius: 200_000,
  g: 1.6,
  orbit: ellipse(95e9, 0.22, 2.1, 3.9),
  rotationPeriod: 61_200,
  rotationAtEpoch: 0.7,
  atmosphere: null,
  terrain: {
    seed: 4040,
    maxHeight: 4_000,
    roughness: 1.0,
    flatSites: [],
    colour: 0x55607a,
    craters: { count: 35, minRadius: 1_000, maxRadius: 15_000, depth: 0.06 },
  },
  colour: 0x7886a3,
});

export const HALDEN_SYSTEM: StarSystem = {
  rootId: 'halden',
  bodies: {
    halden,
    cinder,
    veil,
    brindle,
    pip,
    morrow,
    ochre,
    grist,
    bombast,
    tassel,
    gavel,
    bluster,
    hush,
  },
  launchSite: { bodyId: 'brindle', surfaceAngle: LAUNCH_SITE_ANGLE, name: 'Wexley Launch Complex' },
};
