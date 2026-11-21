import { Container, Graphics } from 'pixi.js';
import { bodyRotationAngle, terrainHeight } from '../../core/bodies/surface';
import { bodyAbsoluteState } from '../../core/orbit';
import type { BodyDef, LaunchSite, StarSystem, Vec2 } from '../../core/types';
import { offsetToScreen, pixiRotationFor, screenRotation, type View, viewRadius } from '../camera';
import { bandHalfAngle, gridRange, lodLevel, lodStep, skyProjection, skyVisibility } from './arc';
import { mixColour } from './sky';
import { gradientTexture, StripMesh } from './strip';

/**
 * The parent body under the vessel (atmosphere rim, terrain limb with depth shading, gas-giant
 * cloud bands, rings, the launch pad) and, behind it, every other body large enough to see.
 *
 * Floating origin: every vertex is computed in doubles relative to the camera and converted to
 * screen pixels before Pixi sees it. Only the arc of the body that can be on screen is drawn,
 * closed by an inner arc well below the bottom of the screen, so no vertex is ever further than
 * a few screen-widths away. When the camera is close enough to the body's centre that the
 * whole body is near the view, the full outline is drawn instead (all vertices are then within
 * a few screen-widths anyway).
 *
 * Terrain samples sit on a fixed body-fixed grid (power-of-two levels, see arc.ts) so they do
 * not slide over the ground as the camera moves: no shimmer.
 *
 * Other bodies (the star, the parent planet seen from a moon, moons seen from their planet) are
 * drawn as lit discs by central projection onto a sky circle (`skyProjection` in arc.ts): right
 * direction and angular size, hidden behind the parent body's limb.
 */

const lighten = (c: number, f: number): number => mixColour(c, 0xffffff, f);
const darken = (c: number, f: number): number => mixColour(c, 0x000000, f);

interface Sector {
  /** Screen-space points along the outer edge (surface / top of the band). */
  outer: number[];
  /** Matching points on the inner edge (same count). */
  inner: number[];
  full: boolean;
}

/** Rim glow across the atmosphere: v = 0 at the ground, 1 at the top. */
const rimProfile = (v: number): number => 0.85 * Math.pow(1 - v, 2.4);
/** Ground depth shading: full surface colour at the top (v = 0), fading out with depth. */
const crustProfile = (v: number): number => 1 - Math.pow(v, 1.6);
/** Ring opacity across the ring system: v = 0 at the outer edge, 1 at the inner. */
function ringProfile(v: number): number {
  const ringlets: [number, number, number][] = [
    [0.0, 0.12, 0.25],
    [0.13, 0.4, 0.6],
    [0.46, 0.78, 0.8], // after the main gap
    [0.8, 0.9, 0.45],
    [0.9, 1.0, 0.18],
  ];
  for (const [a, b, alpha] of ringlets) {
    if (v >= a && v <= b) {
      const edge = Math.min(v - a, b - v) / 0.01;
      return alpha * Math.min(1, edge) * (0.85 + 0.15 * Math.sin(v * 173));
    }
  }
  return 0;
}

/** Created once and shared: scene exit destroys display objects, not textures. */
let rimTexture: ReturnType<typeof gradientTexture> | null = null;
let crustTexture: ReturnType<typeof gradientTexture> | null = null;
let ringTexture: ReturnType<typeof gradientTexture> | null = null;

/** Gas-giant cloud bands: depth of each band's top below the cloud tops (fraction of radius). */
const BAND_DEPTHS = [0.004, 0.011, 0.022, 0.04, 0.065, 0.1, 0.15, 0.22, 0.32, 0.46, 0.62];

/** Band colours derived from the body's colour, cloud tops first. */
export function bandPalette(c: number): number[] {
  return [
    lighten(c, 0.18),
    darken(c, 0.12),
    lighten(c, 0.34),
    mixColour(c, 0xa4502c, 0.45),
    lighten(c, 0.08),
    darken(c, 0.24),
    lighten(c, 0.26),
    mixColour(c, 0xf1e3c4, 0.45),
    darken(c, 0.16),
    lighten(c, 0.12),
    mixColour(c, 0x8a4a2a, 0.35),
    lighten(c, 0.2),
  ];
}

/**
 * Wavy band edge in [-1, 1] at a body-fixed angle for band `i`; periodic (integer lobes).
 * Each band drifts at its own rate (differential rotation), so the bands shear past each other.
 */
function bandWave(i: number, a: number, ut: number, rotationPeriod: number): number {
  const drift = rotationPeriod ? ((2 * Math.PI) / rotationPeriod) * 0.04 * Math.sin(i * 2.3 + 0.5) * ut : 0;
  const n1 = 9 + ((i * 7) % 13);
  const n2 = 31 + ((i * 17) % 37);
  const n3 = 97 + ((i * 29) % 61);
  const x = a + drift;
  return 0.55 * Math.sin(n1 * x + i * 1.9) + 0.3 * Math.sin(n2 * x + i * 0.7) + 0.15 * Math.sin(n3 * x + i * 2.3);
}

const isStar = (b: BodyDef): boolean => b.kind === 'star' || b.parent === null;

export class PlanetRenderer {
  readonly container = new Container();
  /** Other bodies in the sky, behind everything else here. */
  private others = new Graphics();
  private rings: StripMesh;
  private rim: StripMesh;
  private ground = new StripMesh();
  private crust: StripMesh;
  private bands: StripMesh[] = [];
  private bandLayer = new Container();
  private edge = new Graphics();
  private pad: Container;
  private system: StarSystem | null;
  /** Last terrain sample count (debug / performance notes). */
  samples = 0;
  /** Other bodies drawn last frame (debug). */
  skyBodies: string[] = [];

  constructor(system?: StarSystem) {
    this.system = system ?? null;
    rimTexture ??= gradientTexture(rimProfile);
    crustTexture ??= gradientTexture(crustProfile);
    ringTexture ??= gradientTexture(ringProfile, 512);
    this.rim = new StripMesh(rimTexture);
    this.crust = new StripMesh(crustTexture);
    this.rings = new StripMesh(ringTexture);
    this.pad = buildPad();
    this.container.addChild(
      this.others,
      this.rings.mesh,
      this.rim.mesh,
      this.ground.mesh,
      this.crust.mesh,
      this.bandLayer,
      this.edge,
      this.pad,
    );
  }

  /**
   * Draw `body` as seen through `view`. `view.centre` must be in this body's frame.
   * `rimStrength` (0..1) scales the atmosphere rim (fade it in as the sky goes dark); it is
   * 1 - sky brightness, so it also dims other bodies seen through daylight.
   */
  draw(view: View, body: BodyDef, ut: number, launchSite: LaunchSite | null, rimStrength: number): void {
    const rotation = bodyRotationAngle(body, ut);
    const cx = view.centre.x;
    const cy = view.centre.y;
    const distance = Math.hypot(cx, cy);
    // Pad the view a little so edges never show.
    const viewR = viewRadius(view) * 1.05;
    const centreSurface = Math.atan2(cy, cx) - rotation;
    const maxH = body.terrain?.maxHeight ?? 0;
    const gas = body.kind === 'gas' || (!body.terrain && body.parent !== null);
    // In the star's own sphere of influence (interplanetary cruise) the star is not ground: it
    // is drawn as a sky disc like any other body, and there is no limb, rim or pad.
    const star = isStar(body);
    const centre = offsetToScreen(view, -cx, -cy);

    const push = (r: number, worldAngle: number, out: number[]) => {
      const s = offsetToScreen(view, r * Math.cos(worldAngle) - cx, r * Math.sin(worldAngle) - cy);
      out.push(s.x, s.y);
    };

    /** Closing radius far below the screen; 0 means "draw the whole disc". */
    const closingRadius = distance - 2 * viewR > 0 ? distance - 2 * viewR : 0;

    /**
     * Sample the band between `inner` and `outerR(surfaceAngle)` over the visible arc, on the
     * fixed body-fixed grid. `inner`: a fixed radius, a function of the surface angle, or null
     * to close with an arc far below the screen (or the body's centre when the camera is close
     * enough that the whole body must be drawn).
     */
    const sector = (
      rBandMin: number,
      rBandMax: number,
      outerR: (surfaceAngle: number) => number,
      inner: number | ((surfaceAngle: number) => number) | null,
      ppmForLod: number,
    ): Sector | null => {
      const rIn = inner === null ? closingRadius : typeof inner === 'number' ? inner : -1;
      const half =
        inner === null && rIn === 0
          ? Math.PI
          : bandHalfAngle(distance, viewR, rIn >= 0 ? Math.min(rIn, rBandMin) : rBandMin, rBandMax);
      if (half <= 0) return null;
      const step = lodStep(lodLevel(body.radius, ppmForLod));
      const range = gridRange(centreSurface, half, step);
      const { full } = range;
      // A whole circle starts and ends on the far side of the body, where its closing seam
      // cannot be seen.
      const shift = full ? Math.round(Math.PI / step) : 0;
      const k0 = range.k0 + shift;
      const last = full ? range.k1 + 1 + shift : range.k1; // close the loop for a whole circle
      const outer: number[] = [];
      const innerPts: number[] = [];
      for (let k = k0; k <= last; k++) {
        const a = k * step;
        push(outerR(a), a + rotation, outer);
        if (typeof inner === 'function') push(inner(a), a + rotation, innerPts);
        else if (rIn > 0) push(rIn, a + rotation, innerPts);
        else innerPts.push(centre.x, centre.y);
      }
      return { outer, inner: innerPts, full };
    };

    // --- Other bodies in the sky -------------------------------------------------------------
    this.drawOthers(view, body, ut, rimStrength);

    // --- Rings: a translucent annulus in the orbital plane ------------------------------------
    const rings = body.rings;
    // Only the part of the annulus within two view-radii of the camera, with the texture
    // coordinate remapped to match, so no vertex lands far off-screen when flying through it.
    const ringOut = rings ? Math.min(rings.outer, distance + 2 * viewR) : 0;
    const ringIn = rings ? Math.max(rings.inner, distance - 2 * viewR) : 0;
    const ringBand =
      rings && ringOut > ringIn
        ? sector(ringIn, ringOut, () => ringOut, ringIn, Math.min(view.ppm, 0.05))
        : null;
    if (rings && ringBand) {
      const span = rings.outer - rings.inner;
      this.rings.set(ringBand.outer, ringBand.inner, (rings.outer - ringOut) / span, (rings.outer - ringIn) / span);
      this.rings.mesh.tint = rings.colour;
      this.rings.mesh.alpha = 0.9;
    } else {
      this.rings.hide();
    }

    // --- Atmosphere rim: one gradient band from the ground to the top of the atmosphere. ------
    const atm = body.atmosphere;
    const rim = atm && rimStrength > 0.002
      ? sector(body.radius, body.radius + atm.height, () => body.radius + atm.height, body.radius, Math.min(view.ppm, 0.05))
      : null;
    if (rim && atm) {
      this.rim.set(rim.outer, rim.inner, 1, 0);
      this.rim.mesh.tint = atm.colour;
      this.rim.mesh.alpha = rimStrength;
    } else {
      this.rim.hide();
    }

    // --- Ground --------------------------------------------------------------------------------
    const palette = gas ? bandPalette(body.colour) : null;
    const colour = palette ? palette[0] : body.terrain?.colour ?? body.colour;
    // Gas giants: cloud tops dip a little below the datum (never above: altitude 0 is the floor).
    const cloudDip = body.radius * 0.0002;
    const surfaceR = palette
      ? (a: number) => body.radius - cloudDip * (0.5 + 0.5 * bandWave(0, a, ut, body.rotationPeriod))
      : (a: number) => body.radius + terrainHeight(body, a);
    const ground = star
      ? null
      : sector(body.radius - (palette ? cloudDip : 0), body.radius + maxH, surfaceR, null, view.ppm);
    this.samples = ground ? ground.outer.length / 2 : 0;
    this.edge.clear();
    if (ground) {
      this.ground.set(ground.outer, ground.inner);
      // Rocky ground: a darker body with the surface colour fading in near the top.
      this.ground.mesh.tint = palette ? colour : darken(colour, 0.42);
      this.edge.poly(ground.outer, false).stroke({ width: 1.5, color: lighten(colour, 0.25), alpha: 0.9 });
    } else {
      this.ground.hide();
    }

    // --- Depth shading under rocky ground ----------------------------------------------------
    const crustDepth = Math.max(0.05 * body.radius, 3 * maxH);
    if (ground && !palette && !star) {
      // Stop the shading band at the closing arc when it would reach far below the screen, and
      // shorten the gradient to match, so no vertex goes far off-screen.
      const shallow = closingRadius > 0 && 3 * viewR < crustDepth;
      const crust = shallow
        ? sector(body.radius, body.radius + maxH, surfaceR, closingRadius, view.ppm)
        : sector(body.radius - crustDepth, body.radius + maxH, surfaceR, (a) => surfaceR(a) - crustDepth, view.ppm);
      if (crust) {
        const vInner = shallow
          ? Math.min(1, Math.max(0, (body.radius + maxH / 2 - closingRadius) / crustDepth))
          : 1;
        this.crust.set(crust.outer, crust.inner, 0, vInner);
        this.crust.mesh.tint = colour;
      } else {
        this.crust.hide();
      }
    } else {
      this.crust.hide();
    }

    // --- Gas giant cloud bands -----------------------------------------------------------------
    let used = 0;
    if (palette && ground) {
      for (let i = 0; i < BAND_DEPTHS.length; i++) {
        const top = body.radius * (1 - BAND_DEPTHS[i]);
        const below = i + 1 < BAND_DEPTHS.length ? body.radius * (1 - BAND_DEPTHS[i + 1]) : 0;
        const amp = 0.14 * (top - below) * (i + 1 < BAND_DEPTHS.length ? 1 : 0.2);
        const band = sector(
          top - amp,
          top + amp,
          (a) => top + amp * bandWave(i + 1, a, ut, body.rotationPeriod),
          null,
          Math.min(view.ppm, 0.02),
        );
        if (!band) continue;
        const mesh = this.bandMesh(used++);
        mesh.set(band.outer, band.inner);
        mesh.mesh.tint = palette[(i + 1) % palette.length];
      }
    }
    for (let i = used; i < this.bands.length; i++) this.bands[i].hide();

    // --- Launch pad ------------------------------------------------------------------------------
    const showPad = !!launchSite && launchSite.bodyId === body.id && view.ppm > 0.08;
    this.pad.visible = showPad;
    if (showPad && launchSite) {
      const h = terrainHeight(body, launchSite.surfaceAngle);
      const w = launchSite.surfaceAngle + rotation;
      const r = body.radius + h;
      const dx = r * Math.cos(w) - cx;
      const dy = r * Math.sin(w) - cy;
      if (Math.hypot(dx, dy) > viewR + 100) {
        this.pad.visible = false;
      } else {
        const s = offsetToScreen(view, dx, dy);
        this.pad.position.set(s.x, s.y);
        this.pad.rotation = pixiRotationFor(view, w - Math.PI / 2);
        this.pad.scale.set(view.ppm);
      }
    }
  }

  private bandMesh(i: number): StripMesh {
    while (this.bands.length <= i) {
      const m = new StripMesh();
      this.bands.push(m);
      this.bandLayer.addChild(m.mesh);
    }
    return this.bands[i];
  }

  /**
   * Every other body that is big enough on screen, as a lit disc in its true direction with
   * its true angular size. Positions are relative to the camera, in doubles.
   */
  private drawOthers(view: View, body: BodyDef, ut: number, rimStrength: number): void {
    const g = this.others;
    g.clear();
    this.skyBodies = [];
    const system = this.system;
    if (!system || !system.bodies[body.id]) return;
    const here = bodyAbsoluteState(system, body.id, ut).pos;
    const camX = here.x + view.centre.x;
    const camY = here.y + view.centre.y;
    const skyPx = 0.4 * Math.min(view.width, view.height);
    const rot = screenRotation(view);
    const cr = Math.cos(rot);
    const sr = Math.sin(rot);
    // The parent body hides what is behind it, except the star (drawn as a disc here instead).
    const occR = isStar(body) ? 0 : body.radius + 0.5 * (body.terrain?.maxHeight ?? 0);
    const root = system.bodies[system.rootId];
    const rootPos: Vec2 = bodyAbsoluteState(system, root.id, ut).pos;

    for (const other of Object.values(system.bodies)) {
      if (other.id === body.id && !isStar(other)) continue;
      const p = bodyAbsoluteState(system, other.id, ut).pos;
      const dx = p.x - camX;
      const dy = p.y - camY;
      const dist = Math.hypot(dx, dy);
      if (dist <= other.radius * 1.001) continue;
      const proj = skyProjection(dist, other.radius, view.ppm, skyPx);
      const star = isStar(other);
      const extent = proj.radiusPx * (other.rings ? other.rings.outer / other.radius : 1);
      if (!star && extent < 1.2) continue;
      const ux = dx / dist;
      const uy = dy / dist;
      const vis = occR > 0 ? skyVisibility(view.centre.x, view.centre.y, ux, uy, dist, other.radius, occR) : 1;
      if (vis <= 0.01) continue;
      // Direction on screen (Pixi: y down).
      const sx = view.width / 2 + (ux * cr - uy * sr) * proj.distPx;
      const sy = view.height / 2 - (ux * sr + uy * cr) * proj.distPx;
      const r = proj.radiusPx;
      this.skyBodies.push(other.id);

      if (star) {
        const core = Math.max(2.2, r);
        g.circle(sx, sy, core * 3.2).fill({ color: other.colour, alpha: 0.06 * vis });
        g.circle(sx, sy, core * 1.8).fill({ color: other.colour, alpha: 0.14 * vis });
        g.circle(sx, sy, core).fill({ color: lighten(other.colour, 0.6), alpha: vis });
        continue;
      }

      // Daylight washes out planets and moons, though never entirely.
      const alpha = vis * (0.35 + 0.65 * rimStrength);
      const k = r / other.radius; // pixels per metre at the body

      if (other.rings) {
        const mid = ((other.rings.inner + other.rings.outer) / 2) * k;
        const width = (other.rings.outer - other.rings.inner) * k;
        g.circle(sx, sy, mid).stroke({ width, color: other.rings.colour, alpha: 0.4 * alpha });
      }
      if (other.atmosphere && r > 2) {
        const halo = Math.max(1, other.atmosphere.height * k * 1.5);
        g.circle(sx, sy, r + halo).fill({ color: other.atmosphere.colour, alpha: 0.35 * alpha });
      }
      const gasOther = other.kind === 'gas';
      const base = gasOther ? bandPalette(other.colour)[0] : other.colour;
      g.circle(sx, sy, r).fill({ color: base, alpha });
      if (gasOther && r > 6) {
        const pal = bandPalette(other.colour);
        for (let i = 0; i < BAND_DEPTHS.length; i++) {
          g.circle(sx, sy, r * (1 - BAND_DEPTHS[i])).fill({ color: pal[(i + 1) % pal.length], alpha });
        }
      }
      // Night side: the half facing away from the star.
      const sunWorld = Math.atan2(rootPos.y - p.y, rootPos.x - p.x);
      const sunScreen = -(sunWorld + rot);
      const a0 = sunScreen + Math.PI / 2;
      g.moveTo(sx + r * Math.cos(a0), sy + r * Math.sin(a0));
      g.arc(sx, sy, r, a0, a0 + Math.PI).closePath().fill({
        color: 0x000000,
        alpha: 0.62 * alpha,
      });
    }
  }
}

/** The Wexley Launch Complex pad, drawn in metres with the pad's top surface at y = 0. */
function buildPad(): Container {
  const c = new Container();
  const g = new Graphics();
  const OUT = 0x15181f;
  const CONCRETE = 0x9aa0a8;
  const CHARCOAL = 0x3a3f4b;
  const ORANGE = 0xf28c28;
  const ow = 0.08;

  // Slab: top flush with the ground, rocket stands at x = 0.
  g.rect(-18, 0, 36, 2.6).fill(CONCRETE).stroke({ width: ow, color: OUT });
  g.rect(-18, 0, 36, 0.25).fill(0xb7bcc3);
  // Hazard stripes either side of the flame trench.
  for (let x = -17; x < 17; x += 2) {
    if (Math.abs(x + 0.5) < 3) continue;
    g.rect(x, 0.32, 1, 0.22).fill(ORANGE);
  }
  // Flame trench.
  g.rect(-2.2, 0, 4.4, 2.0).fill(0x2a2e36).stroke({ width: ow, color: OUT });

  // Service tower to the right of the rocket.
  const tx = 5;
  const tw = 2.2;
  const th = 17;
  g.rect(tx, -th, tw, th).fill({ color: CHARCOAL, alpha: 0.15 }).stroke({ width: 0.12, color: CHARCOAL });
  g.moveTo(tx, -th).lineTo(tx, 0).moveTo(tx + tw, -th).lineTo(tx + tw, 0).stroke({ width: 0.28, color: CHARCOAL });
  for (let y = 0; y > -th; y -= 2) {
    g.moveTo(tx, y).lineTo(tx + tw, y - 2).moveTo(tx + tw, y).lineTo(tx, y - 2).stroke({ width: 0.1, color: CHARCOAL });
    g.moveTo(tx, y).lineTo(tx + tw, y).stroke({ width: 0.14, color: CHARCOAL });
  }
  // Roof and an orange access arm towards the pod.
  g.rect(tx - 0.3, -th - 0.5, tw + 0.6, 0.5).fill(ORANGE).stroke({ width: ow, color: OUT });
  g.rect(1.4, -12.6, tx - 1.4, 0.35).fill(ORANGE).stroke({ width: ow, color: OUT });
  // Beacon.
  g.circle(tx + tw / 2, -th - 0.9, 0.3).fill(0xff4a3d);

  // Small office block on the left: corporate presence is mandatory.
  g.rect(-15, -3.2, 6, 3.2).fill(0xe9e4d8).stroke({ width: ow, color: OUT });
  g.rect(-15, -3.2, 6, 0.5).fill(ORANGE);
  for (let i = 0; i < 3; i++) g.rect(-14.4 + i * 1.9, -2.2, 1.1, 0.9).fill(0x243447);

  c.addChild(g);
  return c;
}
