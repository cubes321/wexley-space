import { Container, Graphics } from 'pixi.js';
import { bodyRotationAngle, terrainHeight } from '../../core/bodies/surface';
import type { BodyDef, LaunchSite, StarSystem } from '../../core/types';
import { offsetToScreen, pixiRotationFor, type View, viewRadius } from '../camera';
import { bandHalfAngle, gridRange, lodLevel, lodStep } from './arc';
import { gradientTexture, StripMesh } from './strip';

/**
 * The parent body under the vessel: atmosphere rim, terrain limb and the launch pad.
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
 */

const lighten = (c: number, f: number): number => {
  const r = (c >> 16) & 255;
  const g = (c >> 8) & 255;
  const b = c & 255;
  const l = (x: number) => Math.round(x + (255 - x) * f);
  return (l(r) << 16) | (l(g) << 8) | l(b);
};

interface Sector {
  /** Screen-space points along the outer edge (surface / top of the band). */
  outer: number[];
  /** Matching points on the inner edge (same count): an arc far below the screen, or the
   *  body's centre repeated when the whole body is drawn. */
  inner: number[];
  full: boolean;
}

/** Rim glow across the atmosphere: v = 0 at the ground, 1 at the top. */
const rimProfile = (v: number): number => 0.85 * Math.pow(1 - v, 2.4);

/** Created once and shared: scene exit destroys display objects, not textures. */
let rimTexture: ReturnType<typeof gradientTexture> | null = null;

export class PlanetRenderer {
  readonly container = new Container();
  private rim: StripMesh;
  private ground = new StripMesh();
  private edge = new Graphics();
  private pad: Container;
  /** Last terrain sample count (debug / performance notes). */
  samples = 0;

  /** `_system` is for drawing other bodies (Wave 3, S8); unused so far. */
  constructor(_system?: StarSystem) {
    rimTexture ??= gradientTexture(rimProfile);
    this.rim = new StripMesh(rimTexture);
    this.pad = buildPad();
    this.container.addChild(this.rim.mesh, this.ground.mesh, this.edge, this.pad);
  }

  /**
   * Draw `body` as seen through `view`. `view.centre` must be in this body's frame.
   * `rimStrength` (0..1) scales the atmosphere rim (fade it in as the sky goes dark).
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

    const push = (r: number, worldAngle: number, out: number[]) => {
      const s = offsetToScreen(view, r * Math.cos(worldAngle) - cx, r * Math.sin(worldAngle) - cy);
      out.push(s.x, s.y);
    };

    /**
     * Sample the band between `inner` and `outerR(surfaceAngle)` over the visible arc, on the
     * fixed body-fixed grid. `rInner` null = close with an arc far below the screen (or the
     * body's centre when the camera is close enough that the whole body must be drawn).
     */
    const sector = (
      rBandMin: number,
      rBandMax: number,
      outerR: (surfaceAngle: number) => number,
      rInner: number | null,
      ppmForLod: number,
    ): Sector | null => {
      // Closing radius far below the screen; 0 means "draw the whole disc".
      const rIn = rInner ?? (distance - 2 * viewR > 0 ? distance - 2 * viewR : 0);
      const half =
        rInner === null && rIn === 0 ? Math.PI : bandHalfAngle(distance, viewR, Math.min(rIn, rBandMin), rBandMax);
      if (half <= 0) return null;
      const step = lodStep(lodLevel(body.radius, ppmForLod));
      const { k0, k1, full } = gridRange(centreSurface, half, step);
      const last = full ? k1 + 1 : k1; // close the loop when drawing the whole circle
      const outer: number[] = [];
      const inner: number[] = [];
      const centre = offsetToScreen(view, -cx, -cy);
      for (let k = k0; k <= last; k++) {
        const a = k * step;
        push(outerR(a), a + rotation, outer);
        if (rIn > 0) push(rIn, a + rotation, inner);
        else inner.push(centre.x, centre.y);
      }
      return { outer, inner, full };
    };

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

    // --- Terrain ---------------------------------------------------------------------------------
    const colour = body.terrain?.colour ?? body.colour;
    const ground = sector(body.radius, body.radius + maxH, (a) => body.radius + terrainHeight(body, a), null, view.ppm);
    this.samples = ground ? ground.outer.length / 2 : 0;
    this.edge.clear();
    if (ground) {
      this.ground.set(ground.outer, ground.inner);
      this.ground.mesh.tint = colour;
      // A lighter edge along the surface itself, constant in pixels.
      this.edge.poly(ground.outer, false).stroke({ width: 1.5, color: lighten(colour, 0.25), alpha: 0.9 });
    } else {
      this.ground.hide();
    }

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
