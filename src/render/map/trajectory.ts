import type { BodyId, OrbitElements, StarSystem, TrajectoryPatch, Vec2 } from '../../core/types';
import {
  bodyStateAt,
  elementsToState,
  isHyperbolic,
  orbitPeriod,
  periapsisRadius,
  soiExitTime,
  timeToApoapsis,
  timeToPeriapsis,
} from '../../core/orbit';
import { clipPolyline, type Rect, sampleCurve } from './geometry';
import { bodyOffset, type MapView, toScreen } from './mapCamera';

/**
 * Turning a predicted trajectory (a list of conic patches) into things to draw. Pure, no Pixi.
 *
 * Where each patch is drawn (the patched-conic display convention used here):
 * - The first patch, around the body the vessel is in now, is drawn around that body's
 *   **current** position.
 * - A patch entered by an SOI **entry** (into a moon, say) is drawn around where that body
 *   **will be at the moment of entry**, relative to where the previous patch's body is drawn.
 *   The renderer puts a faint "ghost" of the body there. This keeps the line continuous: the
 *   ellipse ends on the ghost's SOI circle and the fly-by carries on inside it.
 * - A patch entered by an SOI **exit** (back out to the parent) is drawn around the parent's
 *   current position, so its periapsis is shown against the real parent disc. (The join with the
 *   previous patch is then off by how far the child moves before the exit; that is inherent in
 *   drawing a moving frame on a still picture.)
 *
 * Patches are sampled in **time** through `elementsToState`, not in true anomaly, so radial
 * orbits (zero angular momentum, `e === 1` exactly) need no special case.
 */

export interface PatchLayout {
  index: number;
  patch: TrajectoryPatch;
  bodyId: BodyId;
  mu: number;
  /** Where the patch's body centre is drawn, in the camera frame body's frame (m). */
  centre: Vec2;
  /** The body is drawn at its encounter-time position, not where it is now. */
  ghost: boolean;
  /** Time span to draw: from max(now, start) to the end (or one period / out to the SOI). */
  t0: number;
  t1: number;
}

/** 'closest': closest approach to a target body (S7); its `nextBodyId` is the target. */
export type MarkerKind = 'ap' | 'pe' | 'soiEnter' | 'soiExit' | 'impact' | 'atmosphere' | 'closest';

export interface MapMarker {
  kind: MarkerKind;
  patchIndex: number;
  /** Body the patch is around. */
  bodyId: BodyId;
  /** For SOI changes: the body entered or returned to. */
  nextBodyId: BodyId | null;
  ut: number;
  /** Position in the camera frame body's frame (m). */
  pos: Vec2;
  /** Distance from the patch body's centre (m). */
  radius: number;
  /** Altitude above the patch body's datum (m). */
  altitude: number;
  /** Orbital speed there (m/s), relative to the patch body. */
  speed: number;
  /** For 'closest': where the target body is then, in the camera frame body's frame (m). */
  targetPos?: Vec2;
}

export interface TrajectoryLayout {
  patches: PatchLayout[];
  markers: MapMarker[];
}

/** Eccentricity below which Ap/Pe markers are hidden (their positions would be arbitrary). */
export const MARKER_MIN_E = 1e-4;

/** How far out an open-ended hyperbola is drawn when the body's SOI is infinite (the star). */
function openRadius(el: OrbitElements, soi: number): number {
  if (Number.isFinite(soi)) return soi;
  return Math.max(10 * periapsisRadius(el), 4 * Math.abs(el.a));
}

/** End of the drawn span for a patch starting (on screen) at t0. */
export function drawEnd(system: StarSystem, patch: TrajectoryPatch, t0: number): number {
  if (Number.isFinite(patch.endUt)) return patch.endUt;
  const body = system.bodies[patch.bodyId];
  const el = patch.elements;
  if (!isHyperbolic(el)) {
    const period = orbitPeriod(el, body.mu);
    return Number.isFinite(period) ? t0 + period : t0;
  }
  const t = soiExitTime(el, body.mu, openRadius(el, body.soiRadius), t0);
  return Number.isFinite(t) ? t : t0;
}

/**
 * Lay out a predicted trajectory for drawing in `frameBodyId`'s frame at time `now`.
 * Patches that are already over (a stale prediction) are skipped.
 *
 * `start` places the first patch somewhere other than its body's current position: a trajectory
 * after a manoeuvre node continues the patch the node sits on, which may itself be drawn around
 * a ghost (S7).
 */
export function layoutTrajectory(
  system: StarSystem,
  patches: TrajectoryPatch[],
  now: number,
  frameBodyId: BodyId,
  start?: { centre: Vec2; ghost: boolean },
): TrajectoryLayout {
  const out: PatchLayout[] = [];
  const markers: MapMarker[] = [];
  let prevCentre: Vec2 | null = null;
  let prevEnd: TrajectoryPatch['end'] | null = null;

  patches.forEach((patch, index) => {
    const body = system.bodies[patch.bodyId];
    if (!body) return;
    let centre: Vec2;
    let ghost = false;
    if (index === 0 && start) {
      centre = start.centre;
      ghost = start.ghost;
    } else if (prevEnd === 'soiEnter' && prevCentre) {
      const rel = bodyStateAt(system, patch.bodyId, patch.startUt).pos;
      centre = { x: prevCentre.x + rel.x, y: prevCentre.y + rel.y };
      ghost = true;
    } else {
      centre = bodyOffset(system, patch.bodyId, frameBodyId, now);
    }
    prevCentre = centre;
    prevEnd = patch.end;

    if (patch.endUt < now) return; // already behind us
    const t0 = Math.max(now, patch.startUt);
    const t1 = Math.max(t0, drawEnd(system, patch, t0));
    const layout: PatchLayout = { index, patch, bodyId: patch.bodyId, mu: body.mu, centre, ghost, t0, t1 };
    out.push(layout);
    markers.push(...patchMarkers(system, layout));
  });
  return { patches: out, markers };
}

function markerAt(system: StarSystem, layout: PatchLayout, kind: MarkerKind, ut: number): MapMarker {
  const body = system.bodies[layout.bodyId];
  const s = elementsToState(layout.patch.elements, layout.mu, ut);
  const radius = Math.hypot(s.pos.x, s.pos.y);
  return {
    kind,
    patchIndex: layout.index,
    bodyId: layout.bodyId,
    nextBodyId: layout.patch.nextBodyId,
    ut,
    pos: { x: layout.centre.x + s.pos.x, y: layout.centre.y + s.pos.y },
    radius,
    altitude: radius - body.radius,
    speed: Math.hypot(s.vel.x, s.vel.y),
  };
}

/** Ap / Pe markers that fall inside the drawn span, and the end-of-patch marker. */
export function patchMarkers(system: StarSystem, layout: PatchLayout): MapMarker[] {
  const { patch, t0, t1, mu } = layout;
  const el = patch.elements;
  const markers: MapMarker[] = [];
  const radial = el.e === 1;
  // Sitting exactly on an apsis, rounding can put it a whole period ahead: count that as now.
  const period = isHyperbolic(el) ? Infinity : orbitPeriod(el, mu);
  const snap = (dt: number): number => (Number.isFinite(period) && period - dt < period * 1e-9 ? 0 : dt);
  if (el.e >= MARKER_MIN_E && !radial) {
    const tPe = t0 + snap(timeToPeriapsis(el, mu, t0));
    if (tPe >= t0 && tPe <= t1) markers.push(markerAt(system, layout, 'pe', tPe));
  }
  if (el.e >= MARKER_MIN_E && !isHyperbolic(el)) {
    const tAp = t0 + snap(timeToApoapsis(el, mu, t0));
    if (Number.isFinite(tAp) && tAp >= t0 && tAp <= t1) markers.push(markerAt(system, layout, 'ap', tAp));
  }
  if (patch.end !== 'none' && Number.isFinite(patch.endUt)) {
    markers.push(markerAt(system, layout, patch.end, Math.max(t0, patch.endUt)));
  }
  return markers;
}

/** Position on a laid-out patch at time `ut`, in the camera frame body's frame. */
export function patchPointAt(layout: PatchLayout, ut: number): Vec2 {
  const s = elementsToState(layout.patch.elements, layout.mu, ut);
  return { x: layout.centre.x + s.pos.x, y: layout.centre.y + s.pos.y };
}

/** Initial time segments for a patch: more for eccentric orbits, whose speed varies a lot. */
function initialSegmentsFor(el: OrbitElements): number {
  return el.e > 0.9 ? 192 : el.e > 0.5 ? 128 : 64;
}

/**
 * The patch-to-polyline conversion: screen-space line runs for a laid-out patch, refined where
 * visible and clipped to `rect`. `centre` is the camera centre in the frame body's frame.
 */
export function patchPolyline(layout: PatchLayout, view: MapView, centre: Vec2, rect: Rect): Vec2[][] {
  if (!(layout.t1 > layout.t0)) return [];
  const f = (ut: number): Vec2 => {
    const p = patchPointAt(layout, ut);
    return toScreen(view, p.x - centre.x, p.y - centre.y);
  };
  const focus = toScreen(view, layout.centre.x - centre.x, layout.centre.y - centre.y);
  const pts = sampleCurve(f, layout.t0, layout.t1, {
    rect,
    initialSegments: initialSegmentsFor(layout.patch.elements),
    focus,
  });
  return clipPolyline(pts, rect);
}

/**
 * A body's own orbit line around its parent (one revolution from now), in screen runs. The
 * parent is drawn at its current position and the line starts exactly at the body's current
 * position, so it always passes through the body's disc.
 */
export function bodyOrbitPolyline(
  system: StarSystem,
  bodyId: BodyId,
  frameBodyId: BodyId,
  now: number,
  view: MapView,
  centre: Vec2,
  rect: Rect,
): Vec2[][] {
  const body = system.bodies[bodyId];
  if (!body || !body.orbit || body.parent === null) return [];
  const parent = system.bodies[body.parent];
  const period = orbitPeriod(body.orbit, parent.mu);
  if (!Number.isFinite(period) || period <= 0) return [];
  const po = bodyOffset(system, body.parent, frameBodyId, now);
  const f = (ut: number): Vec2 => {
    const p = bodyStateAt(system, bodyId, ut).pos;
    return toScreen(view, po.x + p.x - centre.x, po.y + p.y - centre.y);
  };
  const focus = toScreen(view, po.x - centre.x, po.y - centre.y);
  const pts = sampleCurve(f, now, now + period, {
    rect,
    initialSegments: initialSegmentsFor(body.orbit),
    focus,
  });
  return clipPolyline(pts, rect);
}
