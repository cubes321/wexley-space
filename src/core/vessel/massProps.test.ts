import { describe, expect, it } from 'vitest';
import type { Blueprint, BlueprintPart } from '../types';
import { G0 } from '../types';
import { PART_CATALOGUE } from '../../data/parts';
import { STARTER_ROCKET } from '../../data/starterRocket';
import { engineMassFlow, stageStats, totalDeltaVVac } from './massProps';

/**
 * A core of pod + three S-2000 tanks + Synergy 200, lit at stage 0 together with two Quick Win
 * solid boosters on Spin-off Brackets; the brackets fire at stage 1. Positions do not matter to
 * the estimate, so they are left at the origin.
 */
function boosterRocket(): Blueprint {
  const part = (id: string, defId: string, parentId: string | null, stage: number): BlueprintPart => ({
    id,
    defId,
    parentId,
    attach: parentId === null ? null : { kind: 'stack', parentNode: 'bottom', childNode: 'top' },
    pos: { x: 0, y: 0 },
    flip: false,
    stage,
  });
  const radial = (id: string, defId: string, parentId: string, side: 'left' | 'right', stage: number): BlueprintPart => ({
    ...part(id, defId, parentId, stage),
    attach: { kind: 'radial', side, offsetY: 0 },
    flip: side === 'right',
  });
  return {
    version: 1,
    name: 'Booster test',
    rootId: 'pod',
    parts: [
      part('pod', 'pod-s', null, -1),
      part('t1', 'tank-s-2000', 'pod', -1),
      part('t2', 'tank-s-2000', 't1', -1),
      part('t3', 'tank-s-2000', 't2', -1),
      part('eng', 'engine-s-liquid', 't3', 0),
      radial('dl', 'decoupler-radial', 't2', 'left', 1),
      radial('dr', 'decoupler-radial', 't2', 'right', 1),
      radial('bl', 'booster-s-solid', 'dl', 'left', 0),
      radial('br', 'booster-s-solid', 'dr', 'right', 0),
    ],
  };
}

describe('stageStats with boosters (S9)', () => {
  it('splits a core-and-booster burn at booster burn-out, matching a hand calculation', () => {
    const c = PART_CATALOGUE;
    const liquid = c['engine-s-liquid'].engine!;
    const solid = c['booster-s-solid'].engine!;
    const fL = engineMassFlow(liquid); // 63.7 kg/s
    const fS = engineMassFlow(solid); // 106.4 kg/s each

    // Hand calculation. Stage 0: everything burns until the boosters are dry (t1 = 42.3 s).
    const m0 = 800 + 3 * (250 + 2000) + 600 + 2 * (60 + 700 + 4500);
    const t1 = 4500 / fS;
    const burnt0 = 2 * 4500 + fL * t1;
    const isp0 = (liquid.thrustVac + 2 * solid.thrustVac) / (fL + 2 * fS); // effective exhaust velocity
    const dv0 = isp0 * Math.log(m0 / (m0 - burnt0));
    // Stage 1: the brackets drop the empty boosters; the core burns the rest of its 6000 kg.
    const m1 = m0 - burnt0 - 2 * (60 + 700);
    const left = 6000 - fL * t1;
    const dv1 = liquid.ispVac * G0 * Math.log(m1 / (m1 - left));

    const stats = stageStats(boosterRocket(), c, { pressureAtm: 0 });
    expect(stats).toHaveLength(2);
    expect(stats[0].startMass).toBeCloseTo(m0, 6);
    expect(stats[0].propellant).toBeCloseTo(burnt0, 6);
    expect(stats[0].burnTime).toBeCloseTo(t1, 6);
    expect(stats[0].deltaVVac).toBeCloseTo(dv0, 6);
    expect(stats[0].thrustVac).toBe(liquid.thrustVac + 2 * solid.thrustVac);
    expect(stats[1].startMass).toBeCloseTo(m1, 6);
    expect(stats[1].propellant).toBeCloseTo(left, 6);
    expect(stats[1].deltaVVac).toBeCloseTo(dv1, 6);
    expect(stats[1].thrustVac).toBe(liquid.thrustVac);
    expect(stats[1].burnTime).toBeCloseTo(left / fL, 6);
    // Sanity: about 1.2 km/s off the pad with boosters, 1.6 km/s more on the core.
    expect(dv0).toBeGreaterThan(1000);
    expect(dv1).toBeGreaterThan(1400);
  });

  it('carries the core on when it is the boosters that outlast it', () => {
    // Only one core tank: the core runs dry at 31 s, the boosters keep going to 42 s, all in stage 0.
    const bp = boosterRocket();
    bp.parts = bp.parts.filter((p) => p.id !== 't3' && p.id !== 't1');
    bp.parts.find((p) => p.id === 't2')!.parentId = 'pod';
    bp.parts.find((p) => p.id === 'eng')!.parentId = 't2';
    const stats = stageStats(bp, PART_CATALOGUE, { pressureAtm: 0 });
    expect(stats[0].burnTime).toBeCloseTo(4500 / engineMassFlow(PART_CATALOGUE['booster-s-solid'].engine!), 6);
    expect(stats[0].propellant).toBeCloseTo(2000 + 9000, 6);
    expect(stats[1].deltaVVac).toBe(0);
  });

  it('gives Intern One the same figures as burning each stage to exhaustion', () => {
    const stats = stageStats(STARTER_ROCKET, PART_CATALOGUE, { pressureAtm: 0 });
    expect(stats.map((s) => Math.round(s.propellant))).toEqual([6000, 2000, 0]);
    expect(totalDeltaVVac(stats)).toBeGreaterThan(4700);
  });
});
