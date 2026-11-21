import { Container, Graphics } from 'pixi.js';
import type { PartCatalogue, PartDef, Vec2 } from '../core/types';
import { deployFraction, footCentre, strutAngle } from '../core/vessel/legs';

/**
 * Part pictures. Session 0 wrote the basic version; S4 owns this file from Wave 1 and may
 * make the pictures richer, keeping these two function signatures.
 *
 * Everything here is drawn in METRES with the origin at the part (or vessel) origin, and with
 * y already flipped for Pixi (Pixi's +y is down the screen; the sim's +y is towards the nose).
 * Callers set `container.scale` to pixels-per-metre and position/rotate the container.
 */

const OUTLINE = 0x15181f;

export interface DrawPartOptions {
  /** Mirror left-right (BlueprintPart.flip / PartState.flip). */
  flip?: boolean;
  /** Outline width in metres. Default 0.04. */
  outline?: number;
  /** Multiply fill alpha (e.g. ghost parts in the builder). Default 1. */
  alpha?: number;
  /**
   * Landing legs: how far deployed (0..1). Default 0 (stowed). The strut polygons swing about
   * the leg's hinge and the foot pad rides on its end, exactly where contact physics puts it.
   */
  deploy?: number;
}

/** A leg's polygons moved to a deployment fraction (left-side picture, before any flip). */
function legPolys(def: PartDef, deploy: number): number[][] {
  const polys = def.shape.polys.map((p) => p.points);
  const leg = def.landingLeg;
  if (!leg || deploy <= 0) return polys;
  const n = polys.length;
  const first = n - leg.strutPolys;
  const a = strutAngle(leg, deploy);
  const c = Math.cos(a);
  const sn = Math.sin(a);
  const foot = footCentre(leg, deploy);
  return polys.map((pts, i) => {
    if (i < first) return pts;
    const out: number[] = [];
    for (let k = 0; k < pts.length; k += 2) {
      if (i === n - 1) {
        // The foot pad: carried to the foot, kept level.
        out.push(pts[k] + foot.x - leg.foot.x, pts[k + 1] + foot.y - leg.foot.y);
      } else {
        const dx = pts[k] - leg.hinge.x;
        const dy = pts[k + 1] - leg.hinge.y;
        out.push(leg.hinge.x + dx * c - dy * sn, leg.hinge.y + dx * sn + dy * c);
      }
    }
    return out;
  });
}

/** Draw one part centred on the Graphics origin, in metres. */
export function drawPart(def: PartDef, opts: DrawPartOptions = {}): Graphics {
  const g = new Graphics();
  const sx = opts.flip ? -1 : 1;
  const outline = opts.outline ?? 0.04;
  const shapes = legPolys(def, opts.deploy ?? 0);
  for (const [j, poly] of def.shape.polys.entries()) {
    const src = shapes[j];
    const pts: number[] = [];
    for (let i = 0; i < src.length; i += 2) {
      pts.push(src[i] * sx, -src[i + 1]);
    }
    g.poly(pts, true).fill({ color: poly.fill, alpha: opts.alpha ?? 1 });
    if (outline > 0) g.stroke({ width: outline, color: OUTLINE, alignment: 0.5, join: 'round' });
  }
  return g;
}

export interface VesselPartLike {
  id: string;
  defId: string;
  pos: Vec2;
  flip: boolean;
  /** Live parts only: deployed legs are drawn deployed. */
  active?: boolean;
  deploy?: number;
}

/**
 * A key that changes whenever a vessel's picture would (parts added or lost, a leg moving).
 * Renderers that cache `buildVesselContainer` per vessel can rebuild when it changes. (S9)
 */
export function vesselDrawKey(parts: readonly VesselPartLike[], catalogue: PartCatalogue): string {
  return parts
    .map((p) => {
      const leg = catalogue[p.defId]?.landingLeg;
      return leg ? `${p.id}@${Math.round(deployFraction({ active: !!p.active, deploy: p.deploy }) * 50)}` : p.id;
    })
    .join(',');
}

/**
 * Build a container holding every part of a vessel or blueprint, in metres, in the
 * vessel-local frame shifted so that `origin` (default: the local origin, i.e. the root part's
 * centre) is at the container origin. Each child is labelled with its part id.
 *
 * For a live vessel pass `origin = centre of mass`, then set
 *   container.rotation = -vessel.angle   (Pixi rotation is clockwise-positive)
 * and position the container at the vessel's on-screen centre of mass.
 */
export function buildVesselContainer(
  parts: readonly VesselPartLike[],
  catalogue: PartCatalogue,
  origin: Vec2 = { x: 0, y: 0 },
  opts: DrawPartOptions = {},
): Container {
  const root = new Container();
  for (const p of parts) {
    const def = catalogue[p.defId];
    if (!def) continue;
    const deploy = def.landingLeg ? deployFraction({ active: !!p.active, deploy: p.deploy }) : 0;
    const g = drawPart(def, { ...opts, flip: p.flip, deploy });
    g.label = p.id;
    g.position.set(p.pos.x - origin.x, -(p.pos.y - origin.y));
    root.addChild(g);
  }
  return root;
}
