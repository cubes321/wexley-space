import { Container, Graphics } from 'pixi.js';
import type { PartCatalogue, PartDef, Vec2 } from '../core/types';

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
}

/** Draw one part centred on the Graphics origin, in metres. */
export function drawPart(def: PartDef, opts: DrawPartOptions = {}): Graphics {
  const g = new Graphics();
  const sx = opts.flip ? -1 : 1;
  const outline = opts.outline ?? 0.04;
  for (const poly of def.shape.polys) {
    const pts: number[] = [];
    for (let i = 0; i < poly.points.length; i += 2) {
      pts.push(poly.points[i] * sx, -poly.points[i + 1]);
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
    const g = drawPart(def, { ...opts, flip: p.flip });
    g.label = p.id;
    g.position.set(p.pos.x - origin.x, -(p.pos.y - origin.y));
    root.addChild(g);
  }
  return root;
}
