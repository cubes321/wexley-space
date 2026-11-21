import { describe, expect, it } from 'vitest';
import type { StateVector } from '../../core/types';
import { apoapsisRadius, orbitPeriod, periapsisRadius, predictPatches, stateToElements } from '../../core/orbit';
import { HALDEN_SYSTEM } from '../../data/system';
import { viewRect } from './geometry';
import { bodyOffset, fitPpm } from './mapCamera';
import { layoutTrajectory, patchPolyline } from './trajectory';

/**
 * States are built here from textbook formulas (like the app fixtures, which tests must not
 * import while S5 is editing src/app).
 */
const sys = HALDEN_SYSTEM;
const brindle = sys.bodies.brindle;
const pip = sys.bodies.pip;

function circularState(alt: number): StateVector {
  const r = brindle.radius + alt;
  const v = Math.sqrt(brindle.mu / r);
  return { pos: { x: 0, y: r }, vel: { x: -v, y: 0 } };
}

/** The transfer fixture: periapsis of an 80 km x Pip-orbit ellipse, timed to meet Pip. */
function transferState(ut: number): StateVector {
  const rPe = brindle.radius + 80_000;
  const rAp = pip.orbit!.a;
  const a = (rPe + rAp) / 2;
  const transferTime = Math.PI * Math.sqrt((a * a * a) / brindle.mu);
  const pipRate = Math.sqrt(brindle.mu / (rAp * rAp * rAp));
  const pipAngleAtArrival = pip.orbit!.meanAnomalyAtEpoch + pipRate * (ut + transferTime - pip.orbit!.epoch);
  const argPe = pipAngleAtArrival - Math.PI;
  const speedPe = Math.sqrt(brindle.mu * (2 / rPe - 1 / a));
  return {
    pos: { x: rPe * Math.cos(argPe), y: rPe * Math.sin(argPe) },
    vel: { x: -speedPe * Math.sin(argPe), y: speedPe * Math.cos(argPe) },
  };
}

const VIEW = { width: 800, height: 600 };

describe('layoutTrajectory', () => {
  it('80 km circular orbit: one closed patch, one period long, no Ap/Pe markers', () => {
    const ut = 600;
    const patches = predictPatches(sys, 'brindle', circularState(80_000), ut, 4);
    const lay = layoutTrajectory(sys, patches, ut, 'brindle');
    expect(lay.patches).toHaveLength(1);
    const p = lay.patches[0];
    expect(p.patch.end).toBe('none');
    expect(p.t1 - p.t0).toBeCloseTo(1915, 0);
    expect(orbitPeriod(p.patch.elements, brindle.mu)).toBeCloseTo(2 * Math.PI * Math.sqrt(720_000 ** 3 / brindle.mu), 6);
    expect(lay.markers).toEqual([]);
  });

  it('transfer: ellipse ends at a Pip SOI entry, then a patch around a ghost Pip that joins up', () => {
    const ut = 0;
    const patches = predictPatches(sys, 'brindle', transferState(ut), ut, 4);
    const lay = layoutTrajectory(sys, patches, ut, 'brindle');
    expect(lay.patches.length).toBeGreaterThanOrEqual(2);
    const [first, second] = lay.patches;
    expect(first.patch.end).toBe('soiEnter');
    expect(first.patch.nextBodyId).toBe('pip');
    expect(first.ghost).toBe(false);
    expect(first.centre).toEqual({ x: 0, y: 0 });
    expect(second.bodyId).toBe('pip');
    expect(second.ghost).toBe(true);

    // The ghost Pip is where Pip will be at the encounter.
    const pipThen = bodyOffset(sys, 'pip', 'brindle', second.patch.startUt);
    expect(second.centre.x).toBeCloseTo(pipThen.x, 3);
    expect(second.centre.y).toBeCloseTo(pipThen.y, 3);

    // Pe marker: 80 km, matching the S1 helpers.
    const pe = lay.markers.find((m) => m.kind === 'pe' && m.patchIndex === 0)!;
    expect(pe).toBeDefined();
    expect(pe.altitude).toBeCloseTo(periapsisRadius(first.patch.elements) - brindle.radius, 3);
    expect(pe.altitude).toBeCloseTo(80_000, 0);
    // No Ap marker on the first patch: Pip's SOI is reached before apoapsis.
    const ap = lay.markers.find((m) => m.kind === 'ap' && m.patchIndex === 0);
    if (ap) expect(ap.radius).toBeCloseTo(apoapsisRadius(first.patch.elements), 0);

    // The SOI entry marker sits on the ghost's SOI circle, and the second patch starts there.
    const entry = lay.markers.find((m) => m.kind === 'soiEnter')!;
    expect(entry.nextBodyId).toBe('pip');
    const d = Math.hypot(entry.pos.x - second.centre.x, entry.pos.y - second.centre.y);
    expect(d / pip.soiRadius).toBeCloseTo(1, 4);

    // Draw both at a zoom showing Pip's orbit: the second line starts where the first ends.
    const ppm = fitPpm(VIEW.width, VIEW.height, 13e6);
    const view = { ppm, ...VIEW };
    const rect = viewRect(VIEW.width, VIEW.height, 4000);
    const a = patchPolyline(first, view, { x: 0, y: 0 }, rect).flat();
    const b = patchPolyline(second, view, { x: 0, y: 0 }, rect).flat();
    expect(a.length).toBeGreaterThan(10);
    expect(b.length).toBeGreaterThan(2);
    const end = a[a.length - 1];
    const start = b[0];
    expect(Math.hypot(end.x - start.x, end.y - start.y)).toBeLessThan(0.05);
  });

  it('suborbital: the patch ends at atmosphere entry with a marker at the top of the air', () => {
    const ut = 10;
    const s: StateVector = { pos: { x: 0, y: brindle.radius + 120_000 }, vel: { x: -800, y: 300 } };
    const patches = predictPatches(sys, 'brindle', s, ut, 4);
    const lay = layoutTrajectory(sys, patches, ut, 'brindle');
    const last = lay.markers[lay.markers.length - 1];
    expect(last.kind).toBe('atmosphere');
    expect(last.altitude).toBeCloseTo(brindle.atmosphere!.height, -1);
    // The apoapsis comes first, then the atmosphere.
    expect(lay.markers.map((m) => m.kind)).toContain('ap');
  });

  it('radial drop (zero speed, e === 1): a straight line down to the atmosphere', () => {
    const ut = 0;
    const s: StateVector = { pos: { x: 0, y: brindle.radius + 200_000 }, vel: { x: 0, y: 0 } };
    const patches = predictPatches(sys, 'brindle', s, ut, 4);
    expect(stateToElements(s, brindle.mu, ut).e).toBe(1);
    const lay = layoutTrajectory(sys, patches, ut, 'brindle');
    // Dropped from rest it starts at its apoapsis; no periapsis (it is the body's centre).
    const kinds = lay.markers.map((m) => m.kind);
    expect(kinds[kinds.length - 1]).toBe('atmosphere');
    expect(kinds).not.toContain('pe');
    const ppm = fitPpm(VIEW.width, VIEW.height, 1e6);
    const runs = patchPolyline(lay.patches[0], { ppm, ...VIEW }, { x: 0, y: 0 }, viewRect(800, 600, 200));
    const pts = runs.flat();
    expect(pts.length).toBeGreaterThan(1);
    for (const p of pts) {
      expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true);
      expect(p.x).toBeCloseTo(400, 3); // straight down the screen's vertical through the centre
    }
    const ys = pts.map((p) => p.y);
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo((200_000 - 64_000) * ppm, 0);
  });

  it('escape: patch ends with an SOI exit and continues around Halden, drawn at its true place', () => {
    const ut = 0;
    const r = brindle.radius + 100_000;
    const vEsc = Math.sqrt((2 * brindle.mu) / r);
    const s: StateVector = { pos: { x: r, y: 0 }, vel: { x: 0, y: vEsc * 1.4 } };
    const patches = predictPatches(sys, 'brindle', s, ut, 4);
    const lay = layoutTrajectory(sys, patches, ut, 'brindle');
    expect(lay.patches[0].patch.end).toBe('soiExit');
    const exit = lay.markers.find((m) => m.kind === 'soiExit')!;
    expect(exit.nextBodyId).toBe('halden');
    expect(exit.radius / brindle.soiRadius).toBeCloseTo(1, 4);
    const sun = lay.patches[1];
    expect(sun.bodyId).toBe('halden');
    expect(sun.ghost).toBe(false);
    const h = bodyOffset(sys, 'halden', 'brindle', ut);
    expect(sun.centre).toEqual(h);
  });

  it('skips a stale patch that has already ended', () => {
    const patches = predictPatches(sys, 'brindle', transferState(0), 0, 4);
    const after = patches[0].endUt + 10;
    const lay = layoutTrajectory(sys, patches, after, 'brindle');
    expect(lay.patches.every((p) => p.index > 0)).toBe(true);
  });
});
