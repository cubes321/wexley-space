import type { LandingLegSpec, PartCatalogue, PartDef, PartState, Vec2 } from '../types';
import { getPartDef } from './massProps';

/**
 * Landing-leg and contact geometry (S9). Shared by terrain contact (src/core/flight/contact.ts),
 * surface placement and the part renderer, so the feet are where they are drawn.
 *
 * A leg's strut swings about `hinge` by `deployAngle * deploy`; the foot pad rides on its end and
 * stays level in the vessel frame. Everything is given for the left-side picture; a part with
 * `flip` is mirrored about its own centre (x -> -x).
 */

/** How far a part has deployed (0..1): parachutes and legs. Absent `deploy` = fully, when active. */
export function deployFraction(part: Pick<PartState, 'active' | 'deploy'>): number {
  if (!part.active) return 0;
  return part.deploy === undefined ? 1 : Math.min(Math.max(part.deploy, 0), 1);
}

function rotateAbout(p: Vec2, pivot: Vec2, angle: number): Vec2 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const dx = p.x - pivot.x;
  const dy = p.y - pivot.y;
  return { x: pivot.x + dx * c - dy * s, y: pivot.y + dx * s + dy * c };
}

/** Strut swing (rad, left-side picture) at a deployment fraction. */
export function strutAngle(leg: LandingLegSpec, deploy: number): number {
  return leg.deployAngle * deploy;
}

/** Centre of the foot pad in part-local metres for the LEFT-side picture (no flip applied). */
export function footCentre(leg: LandingLegSpec, deploy: number): Vec2 {
  return rotateAbout(leg.foot, leg.hinge, strutAngle(leg, deploy));
}

type ContactPart = Pick<PartState, 'defId' | 'pos' | 'flip' | 'active' | 'deploy'>;

/**
 * The points of a part that can touch the ground, in the vessel-local frame: its box corners,
 * and for a leg the two ends of its foot pad.
 */
export function partContactPoints(part: ContactPart, def: PartDef): Vec2[] {
  const { w, h } = def.size;
  const out: Vec2[] = [
    { x: part.pos.x - w / 2, y: part.pos.y - h / 2 },
    { x: part.pos.x + w / 2, y: part.pos.y - h / 2 },
    { x: part.pos.x - w / 2, y: part.pos.y + h / 2 },
    { x: part.pos.x + w / 2, y: part.pos.y + h / 2 },
  ];
  const leg = def.landingLeg;
  if (leg) {
    const f = footCentre(leg, deployFraction(part));
    const sx = part.flip ? -1 : 1;
    for (const dx of [-leg.footHalfWidth, leg.footHalfWidth]) {
      out.push({ x: part.pos.x + sx * (f.x + dx), y: part.pos.y + f.y });
    }
  }
  return out;
}

/** Is this contact point (an index into partContactPoints) one of a leg's feet? */
export function isFootPoint(def: PartDef, index: number): boolean {
  return !!def.landingLeg && index >= 4;
}

/** Lowest vessel-local y of any contact point (the bottom of the vessel as it stands). */
export function contactMinY(parts: readonly ContactPart[], catalogue: PartCatalogue): number {
  let minY = Infinity;
  for (const p of parts) {
    for (const q of partContactPoints(p, getPartDef(catalogue, p.defId))) minY = Math.min(minY, q.y);
  }
  return minY;
}

/**
 * Advance parachute and leg deployment by `dt` seconds. A deploying part starts at `deploy = 0`
 * (set by staging); parts without the field are treated as fully deployed and left alone.
 * Parachutes take `chuteTime` seconds; legs their own `deployTime`.
 */
export function advanceDeployment(parts: PartState[], catalogue: PartCatalogue, dt: number, chuteTime: number): void {
  for (const p of parts) {
    if (!p.active || p.deploy === undefined || p.deploy >= 1) continue;
    const def = getPartDef(catalogue, p.defId);
    const time = def.landingLeg ? def.landingLeg.deployTime : def.parachute ? chuteTime : 0;
    p.deploy = time > 0 ? Math.min(1, p.deploy + dt / time) : 1;
  }
}
