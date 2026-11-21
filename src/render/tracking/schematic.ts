import type { BodyDef, OrbitElements, VesselState } from '../../core/types';
import { apoapsisRadius, periapsisRadius, positionAtTrueAnomaly, radiusAtTrueAnomaly, stateToElements } from '../../core/orbit';
import { asymptoteTrueAnomaly } from '../../core/orbit/kepler';
import { railsFloorRadius } from '../../core/flight/rails';

/**
 * The tracking station's schematic orbit picture (S11): the body as a disc, its atmosphere,
 * the vessel's conic, the apsides and the vessel, fitted into a square of `size` pixels.
 * Pure geometry in screen coordinates (y down); the UI draws it as SVG. Not to scale in any
 * sense a cartographer would accept: the orbit is fitted to the box.
 */

export interface SchematicPoint {
  x: number;
  y: number;
}

export interface OrbitSchematic {
  size: number;
  centre: SchematicPoint;
  /** Body radius on screen (px). */
  bodyR: number;
  /** Atmosphere top on screen (px), or null for an airless body. */
  atmosphereR: number | null;
  /** SVG path data of the orbit, or null (landed). */
  path: string | null;
  /** Is the path a closed ellipse? */
  closed: boolean;
  /** Does the orbit dip below the atmosphere or terrain clearance? */
  suborbital: boolean;
  vessel: SchematicPoint;
  /** Apoapsis and periapsis markers (null when not meaningful: circular, hyperbolic Ap, landed). */
  ap: SchematicPoint | null;
  pe: SchematicPoint | null;
  landed: boolean;
}

const SAMPLES = 160;

/** The vessel's orbit now: rails elements, or fitted to its state vector. */
function elementsOf(v: VesselState, body: BodyDef, ut: number): OrbitElements {
  return v.situation === 'rails' && v.orbit ? v.orbit : stateToElements({ pos: v.pos, vel: v.vel }, body.mu, ut);
}

export function orbitSchematic(v: VesselState, body: BodyDef, ut: number, size: number): OrbitSchematic {
  const half = size / 2;
  const centre = { x: half, y: half };
  const landed = v.situation === 'landed';
  const el = landed ? null : elementsOf(v, body, ut);
  const vesselR = Math.hypot(v.pos.x, v.pos.y);

  // The radius the picture must hold.
  let extent = body.radius * 1.25;
  if (el) {
    const ap = el.a > 0 && el.e < 1 ? apoapsisRadius(el) : Infinity;
    const outer = Math.min(ap, body.soiRadius, Math.max(vesselR * 3, body.radius * 3));
    extent = Math.max(extent, outer * 1.06, vesselR * 1.06);
  }
  const scale = (half * 0.92) / extent;
  const toScreen = (p: { x: number; y: number }): SchematicPoint => ({ x: centre.x + p.x * scale, y: centre.y - p.y * scale });

  const atmosphereR = body.atmosphere ? (body.radius + body.atmosphere.height) * scale : null;
  const base = { size, centre, bodyR: body.radius * scale, atmosphereR, vessel: toScreen(v.pos), landed };
  if (!el) return { ...base, path: null, closed: false, suborbital: false, ap: null, pe: null };

  const elliptic = el.a > 0 && el.e < 1;
  let lo = -Math.PI;
  let hi = Math.PI;
  if (!elliptic) {
    // Between the asymptotes, out to the edge of the picture.
    const lim = el.e > 1 ? asymptoteTrueAnomaly(el.e) - 1e-3 : Math.PI - 1e-3;
    lo = -lim;
    hi = lim;
  }
  const pts: SchematicPoint[] = [];
  for (let i = 0; i <= SAMPLES; i++) {
    const nu = lo + ((hi - lo) * i) / SAMPLES;
    if (!elliptic && radiusAtTrueAnomaly(el, nu) > extent * 1.05) continue;
    pts.push(toScreen(positionAtTrueAnomaly(el, nu)));
  }
  const path = pts.length > 1 ? pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ') + (elliptic ? ' Z' : '') : null;
  const circular = el.e < 1e-3;
  return {
    ...base,
    path,
    closed: elliptic,
    suborbital: periapsisRadius(el) <= railsFloorRadius(body),
    ap: elliptic && !circular && apoapsisRadius(el) <= extent ? toScreen(positionAtTrueAnomaly(el, Math.PI)) : null,
    pe: circular ? null : toScreen(positionAtTrueAnomaly(el, 0)),
  };
}

/** 0xRRGGBB -> '#rrggbb'. */
export function cssColour(c: number): string {
  return `#${c.toString(16).padStart(6, '0')}`;
}
