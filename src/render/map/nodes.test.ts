import { describe, expect, it } from 'vitest';
import type { ManeuverNode, StateVector } from '../../core/types';
import { orbitPeriod, predictWithNodes, stateToElements } from '../../core/orbit';
import { HALDEN_SYSTEM } from '../../data/system';
import { dashRuns } from './geometry';
import { fitPpm, toScreen } from './mapCamera';
import {
  adjustNode,
  clampNodeUt,
  closestApproachMarker,
  HANDLE_DISTANCE,
  HANDLE_MAX_PULL,
  handleDirection,
  handlePosition,
  layoutPlan,
  nearestOnLayout,
  nextNodeId,
  planClosestApproach,
  pullFor,
  pullRate,
  unwrapDragUt,
  wheelDeltaV,
} from './nodes';
import { patchPointAt } from './trajectory';

const sys = HALDEN_SYSTEM;
const brindle = sys.bodies.brindle;

function circularState(alt: number): StateVector {
  const r = brindle.radius + alt;
  const v = Math.sqrt(brindle.mu / r);
  return { pos: { x: 0, y: r }, vel: { x: -v, y: 0 } };
}
const node = (id: string, ut: number, prograde = 0, radial = 0): ManeuverNode => ({ id, ut, prograde, radial });

describe('dashRuns', () => {
  it('cuts a straight run into dash/gap pieces that carry on across vertices', () => {
    const run = [
      { x: 0, y: 0 },
      { x: 15, y: 0 },
      { x: 40, y: 0 },
    ];
    const dashes = dashRuns([run], 10, 5);
    expect(dashes.map((d) => [d[0].x, d[d.length - 1].x])).toEqual([
      [0, 10],
      [15, 25],
      [30, 40],
    ]);
    // The middle dash spans the vertex at x = 15 exactly from its start.
    expect(dashes[1][0]).toEqual({ x: 15, y: 0 });
  });
});

describe('handles', () => {
  it('sit along the node frame, flipped into screen space (y down)', () => {
    const n = { prograde: { x: 1, y: 0 }, radial: { x: 0, y: 1 } };
    expect(handleDirection(n, 'prograde')).toEqual({ x: 1, y: -0 });
    expect(handleDirection(n, 'retrograde')).toEqual({ x: -1, y: 0 });
    expect(handleDirection(n, 'radialOut')).toEqual({ x: 0, y: -1 });
    expect(handleDirection(n, 'radialIn')).toEqual({ x: -0, y: 1 });
    const s = { x: 100, y: 100 };
    const dir = handleDirection(n, 'radialOut');
    expect(handlePosition(s, dir)).toEqual({ x: 100, y: 100 - HANDLE_DISTANCE });
    expect(pullFor(s, dir, { x: 103, y: 100 - HANDLE_DISTANCE - 20 })).toBe(20);
    expect(pullFor(s, dir, { x: 100, y: -1000 })).toBe(HANDLE_MAX_PULL);
  });

  it('pull rate is odd, small near rest and fast far out; the wheel gives fine steps', () => {
    expect(pullRate(0)).toBe(0);
    expect(pullRate(-30)).toBe(-pullRate(30));
    expect(pullRate(14)).toBeCloseTo(2, 9);
    expect(pullRate(70)).toBeGreaterThan(200);
    expect(pullRate(500)).toBe(pullRate(HANDLE_MAX_PULL));
    expect(wheelDeltaV(-100)).toBeCloseTo(0.2, 12);
    expect(wheelDeltaV(300)).toBeCloseTo(-0.6, 12);
  });
});

describe('node list helpers', () => {
  it('mint unused ids, adjust one node, and keep times in order and in the future', () => {
    const nodes = [node('node-1', 100), node('node-3', 200)];
    expect(nextNodeId(nodes)).toBe('node-2');
    expect(nextNodeId([])).toBe('node-1');
    const changed = adjustNode(nodes, 'node-3', { prograde: 5, radial: -2, ut: 10 });
    expect(changed[1]).toEqual({ id: 'node-3', ut: 210, prograde: 5, radial: -2 });
    expect(nodes[1].ut).toBe(200);
    expect(clampNodeUt(500, nodes, 0, 50)).toBe(199);
    expect(clampNodeUt(10, nodes, 0, 50)).toBe(51);
    expect(clampNodeUt(150, nodes, 1, 0)).toBe(150);
    expect(clampNodeUt(90, nodes, 1, 0)).toBe(101);
  });
});

describe('layoutPlan', () => {
  const ut = 600;
  const sv = circularState(80_000);
  const period = orbitPeriod(stateToElements(sv, brindle.mu, ut), brindle.mu);

  it('with no nodes the current trajectory is laid out unchanged', () => {
    const plan = predictWithNodes(sys, 'brindle', sv, ut, [], 4);
    const lay = layoutPlan(sys, plan, ut, 'brindle');
    expect(lay.nodes).toEqual([]);
    expect(lay.before.patches).toHaveLength(1);
    expect(lay.before.patches[0].t1).toBeCloseTo(ut + period, 6);
  });

  it('places nodes on the trajectory, cuts each piece at the next node, and continues from the node', () => {
    const nodes = [node('a', ut + period / 4, 100), node('b', ut + period / 2, 0, 50)];
    const plan = predictWithNodes(sys, 'brindle', sv, ut, nodes, 4);
    const lay = layoutPlan(sys, plan, ut, 'brindle');
    expect(lay.before.patches[0].t1).toBe(ut + period / 4);
    expect(lay.nodes.map((n) => n.node.id)).toEqual(['a', 'b']);
    // Node a sits where the current orbit is a quarter turn on: world (-r, 0).
    const r = Math.hypot(sv.pos.x, sv.pos.y);
    expect(lay.nodes[0].pos.x).toBeCloseTo(-r, 0);
    expect(lay.nodes[0].pos.y).toBeCloseTo(0, 0);
    // There prograde is straight down and radial out is -x.
    expect(lay.nodes[0].prograde.y).toBeCloseTo(-1, 9);
    expect(lay.nodes[0].radial.x).toBeCloseTo(-1, 9);
    // The dashed piece after a runs from a to b and starts exactly at a.
    const first = lay.nodes[0].layout.patches[0];
    expect(first.t0).toBe(ut + period / 4);
    expect(first.t1).toBe(ut + period / 2);
    const start = patchPointAt(first, first.t0);
    expect(start.x).toBeCloseTo(lay.nodes[0].pos.x, 3);
    // b continues to the end of its own orbit.
    expect(lay.nodes[1].layout.patches[0].t1).toBeGreaterThan(ut + period);
  });
});

describe('nearestOnLayout', () => {
  it('finds the time of the trajectory point under the pointer', () => {
    const ut = 600;
    const sv = circularState(80_000);
    const period = orbitPeriod(stateToElements(sv, brindle.mu, ut), brindle.mu);
    const plan = predictWithNodes(sys, 'brindle', sv, ut, [], 4);
    const lay = layoutPlan(sys, plan, ut, 'brindle');
    const view = { ppm: fitPpm(800, 600, 1.2e6), width: 800, height: 600 };
    const centre = { x: 0, y: 0 };
    // A third of an orbit on.
    const target = patchPointAt(lay.before.patches[0], ut + period / 3);
    const s = toScreen(view, target.x, target.y);
    const hit = nearestOnLayout(lay.before, view, centre, s.x + 2, s.y - 1)!;
    expect(Math.abs(hit.ut - (ut + period / 3))).toBeLessThan(period / 200);
    expect(hit.dist).toBeLessThan(3);
  });
});

describe('closest approach on the map', () => {
  it('is null without nodes or with a body the vessel orbits, and a marker with a target ghost otherwise', () => {
    const ut = 0;
    const sv = circularState(80_000);
    const none = predictWithNodes(sys, 'brindle', sv, ut, [], 4);
    expect(planClosestApproach(sys, none, 'pip', ut)).toBeNull();
    // A burn that raises apoapsis most of the way to Pip (but stays well inside Pip's orbit minus
    // its sphere of influence), so there can be no encounter.
    const plan = predictWithNodes(sys, 'brindle', sv, ut, [node('a', 100, 700)], 4);
    expect(plan.after[0].patches.some((p) => p.end === 'soiEnter')).toBe(false);
    expect(planClosestApproach(sys, plan, 'brindle', ut)).toBeNull();
    const ca = planClosestApproach(sys, plan, 'pip', ut);
    expect(ca).not.toBeNull();
    const lay = layoutPlan(sys, plan, ut, 'brindle');
    const m = closestApproachMarker(sys, lay, 'pip', ca)!;
    expect(m.kind).toBe('closest');
    expect(m.nextBodyId).toBe('pip');
    expect(m.radius).toBeCloseTo(ca!.distance, 6);
    expect(Math.hypot(m.pos.x - m.targetPos!.x, m.pos.y - m.targetPos!.y)).toBeCloseTo(ca!.distance, 0);
  });
});

describe('dragging a node more than one orbit ahead (Wave 4, S13 item 16)', () => {
  const el = stateToElements(circularState(80_000), brindle.mu, 0);
  const P = orbitPeriod(el, brindle.mu);
  const closed = { patch: { bodyId: 'brindle', elements: el, startUt: 0, endUt: Infinity, end: 'none' as const, nextBodyId: null }, mu: brindle.mu };

  it('keeps the drag continuous across the seam, into the next orbit and beyond', () => {
    // The pointer only ever picks a time in the drawn revolution [0, P).
    expect(unwrapDragUt(0.9 * P, 0.85 * P, closed)).toBeCloseTo(0.9 * P, 6);
    // Past the starting point: the picked time wraps to 0.05 P, the node goes on to 1.05 P.
    expect(unwrapDragUt(0.05 * P, 0.95 * P, closed)).toBeCloseTo(1.05 * P, 6);
    // Round again.
    expect(unwrapDragUt(0.1 * P, 1.98 * P, closed)).toBeCloseTo(2.1 * P, 6);
    // And back the other way.
    expect(unwrapDragUt(0.95 * P, 1.02 * P, closed)).toBeCloseTo(0.95 * P, 6);
  });

  it('leaves a patch that ends (SOI change, impact) alone', () => {
    const ending = { ...closed, patch: { ...closed.patch, end: 'soiEnter' as const, endUt: 0.7 * P, nextBodyId: 'pip' } };
    expect(unwrapDragUt(0.05 * P, 0.95 * P, ending)).toBe(0.05 * P);
  });
});
