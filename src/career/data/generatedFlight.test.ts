import { describe, expect, it } from 'vitest';
import { loadFixture } from '../../app/fixtures';
import { elementsToState } from '../../core/orbit/conic';
import { NEUTRAL_INPUT, type SimEvent, type VesselState, type World } from '../../core/types';
import { createWorld } from '../../core/world';
import { PART_CATALOGUE } from '../../data/parts';
import { HALDEN_SYSTEM } from '../../data/system';
import { acceptContract, declineContract, meets, refreshGenerated, type ContractCondition, type ContractEntry } from '../contracts';
import { findContract, newCareer, observe } from '../index';
import type { CareerState } from '../types';

/**
 * A scripted career (S16): a programme that has reached orbit is offered an orbit-to-order
 * contract. A vessel moved into the ordered orbit after signing completes it and is paid; one
 * already sitting in that orbit when the contract is signed does not. The world is stepped for
 * real and the career sees it only through `observe`, as the app does.
 */

const ctx = { system: HALDEN_SYSTEM, catalogue: PART_CATALOGUE };
const DAY = 86_400;
type Window = Extract<ContractCondition, { kind: 'orbitWindow' }>;

function orbitWorld(): World {
  const world = createWorld(HALDEN_SYSTEM, PART_CATALOGUE);
  world.state = loadFixture('orbit', HALDEN_SYSTEM, PART_CATALOGUE);
  return world;
}
const vessel = (w: World): VesselState => w.state.vessels.find((v) => v.id === w.state.activeVesselId)!;

/** Step the world n ticks, the career watching every one. */
function run(world: World, career: CareerState, n: number): void {
  for (let i = 0; i < n; i++) {
    const events: SimEvent[] = world.step(1 / 60, NEUTRAL_INPUT);
    observe(career, world.state, events, HALDEN_SYSTEM, PART_CATALOGUE);
  }
}

/**
 * The orbit the contract orders, in place of the two burns a pilot would fly: the vessel is put
 * on rails at the middle of both windows, at periapsis, and the world carries on from there.
 */
function moveInto(world: World, w: Window): void {
  const v = vessel(world);
  const body = HALDEN_SYSTEM.bodies.brindle;
  const rp = body.radius + (w.peMin + w.peMax) / 2;
  const ra = Math.max(rp, body.radius + (w.apMin + w.apMax) / 2);
  const el = { a: (rp + ra) / 2, e: (ra - rp) / (ra + rp), argPe: 0, meanAnomalyAtEpoch: 0, epoch: world.state.ut, dir: 1 as const };
  const sv = elementsToState(el, body.mu, world.state.ut);
  Object.assign(v, { situation: 'rails', orbit: el, pos: sv.pos, vel: sv.vel, throttle: 0 });
}

/** A career that has just reached orbit, with an orbit-to-order contract for Brindle on the board that the 80 km parking orbit does not meet. */
function careerWithOrbitOffer(world: World): { career: CareerState; offer: ContractEntry; window: Window } {
  const career = newCareer(0, 2026);
  for (const id of ['m-first-flight', 'm-ten-km', 'm-space', 'm-orbit']) acceptContract(career, id, 0);
  expect(career.contracts.list.some((c) => c.def.kind === 'generated')).toBe(false); // milestones only, so far
  run(world, career, 1);
  expect(findContract(career, 'm-orbit')!.status).toBe('completed');
  // The board opens; look for an orbit to order (turning the board over a day at a time if need be).
  for (let day = 1; day < 60; day++) {
    const offer = career.contracts.list.find((c) => c.status === 'offered' && c.def.gen?.template === 'orbit' && c.def.gen.body === 'brindle');
    if (offer) {
      const window = offer.def.conditions[0] as Window;
      if (!meets(window, vessel(world), [], ctx, world.state.ut)) return { career, offer, window };
      declineContract(career, offer.id, world.state.ut);
    }
    for (const c of career.contracts.list.filter((x) => x.def.kind === 'generated' && x.status === 'offered')) declineContract(career, c.id, world.state.ut);
    refreshGenerated(career, day * DAY);
  }
  throw new Error('no orbit-to-order offer turned up');
}

describe('orbit to order, scripted', () => {
  it('is offered once orbit is reached; a vessel that gets there after signing completes it and is paid', () => {
    const world = orbitWorld();
    const { career, offer, window } = careerWithOrbitOffer(world);
    expect(offer.def.title.length).toBeGreaterThan(0);
    expect(offer.def.conditions).toEqual([window]);

    const f0 = career.funds;
    expect(acceptContract(career, offer.id, world.state.ut).ok).toBe(true);
    expect(career.funds).toBe(f0 + offer.def.advance);

    // Still in the 80 km parking orbit: nothing happens.
    run(world, career, 120);
    expect(offer.status).toBe('active');

    // Into the ordered orbit, and the world steps on.
    moveInto(world, window);
    const f1 = career.funds;
    run(world, career, 60);
    expect(offer.status).toBe('completed');
    expect(offer.progress[0]).toMatchObject({ done: true, vesselId: vessel(world).id, vesselName: vessel(world).name });
    expect(career.funds).toBe(f1 + offer.def.reward);
    expect(career.ledger.at(-1)).toMatchObject({ kind: 'reward', funds: offer.def.reward, text: `Completed: ${offer.def.title}` });
  });

  it('a vessel already in that orbit when the contract is signed does not complete it', () => {
    const world = orbitWorld();
    const { career, offer, window } = careerWithOrbitOffer(world);
    moveInto(world, window);
    run(world, career, 60); // in the orbit, contract not yet signed
    expect(findContract(career, offer.id)!.status).toBe('offered');
    expect(acceptContract(career, offer.id, world.state.ut).ok).toBe(true);
    const f = career.funds;
    run(world, career, 600);
    const entry = findContract(career, offer.id)!;
    expect(entry.status).toBe('active');
    expect(entry.baseline).toEqual([[vessel(world).id]]);
    expect(career.funds).toBe(f);
  });
});
