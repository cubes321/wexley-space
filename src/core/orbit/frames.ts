import type { BodyDef, BodyId, StarSystem, StateVector } from '../types';
import { elementsToState } from './conic';

/** Body positions on their rails, and changes of reference frame between bodies. */

function getBody(system: StarSystem, id: BodyId): BodyDef {
  const b = system.bodies[id];
  if (!b) throw new Error(`Unknown body "${id}"`);
  return b;
}

/** Bodies whose parent is `bodyId`, in a stable (id-sorted) order. */
export function childBodies(system: StarSystem, bodyId: BodyId): BodyDef[] {
  return Object.values(system.bodies)
    .filter((b) => b.parent === bodyId)
    .sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
}

/** A body's position/velocity relative to its parent at `ut`. Zero vectors for the root star. */
export function bodyStateAt(system: StarSystem, bodyId: BodyId, ut: number): StateVector {
  const body = getBody(system, bodyId);
  if (body.parent === null || body.orbit === null) {
    return { pos: { x: 0, y: 0 }, vel: { x: 0, y: 0 } };
  }
  return elementsToState(body.orbit, getBody(system, body.parent).mu, ut);
}

/** State of `bodyId`'s centre relative to its ancestor `ancestorId` (which must be on its chain). */
function stateRelativeToAncestor(
  system: StarSystem,
  bodyId: BodyId,
  ancestorId: BodyId,
  ut: number,
): StateVector {
  let px = 0;
  let py = 0;
  let vx = 0;
  let vy = 0;
  let id: BodyId | null = bodyId;
  while (id !== null && id !== ancestorId) {
    const s = bodyStateAt(system, id, ut);
    px += s.pos.x;
    py += s.pos.y;
    vx += s.vel.x;
    vy += s.vel.y;
    id = getBody(system, id).parent;
  }
  if (id !== ancestorId) throw new Error(`"${ancestorId}" is not an ancestor of "${bodyId}"`);
  return { pos: { x: px, y: py }, vel: { x: vx, y: vy } };
}

/** A body's position/velocity in the root star's frame at `ut`. */
export function bodyAbsoluteState(system: StarSystem, bodyId: BodyId, ut: number): StateVector {
  return stateRelativeToAncestor(system, bodyId, system.rootId, ut);
}

function ancestry(system: StarSystem, id: BodyId): BodyId[] {
  const chain: BodyId[] = [];
  let cur: BodyId | null = id;
  while (cur !== null) {
    chain.push(cur);
    cur = getBody(system, cur).parent;
  }
  return chain;
}

/**
 * Re-express a state vector from one body's frame into another's at `ut`. Goes through the
 * nearest common ancestor rather than the root, so moon <-> planet conversions never touch
 * star-scale coordinates (and keep their precision).
 */
export function convertFrame(
  system: StarSystem,
  sv: StateVector,
  fromBodyId: BodyId,
  toBodyId: BodyId,
  ut: number,
): StateVector {
  if (fromBodyId === toBodyId) {
    return { pos: { ...sv.pos }, vel: { ...sv.vel } };
  }
  const toChain = new Set(ancestry(system, toBodyId));
  const common = ancestry(system, fromBodyId).find((id) => toChain.has(id));
  if (common === undefined) throw new Error(`"${fromBodyId}" and "${toBodyId}" share no ancestor`);
  const from = stateRelativeToAncestor(system, fromBodyId, common, ut);
  const to = stateRelativeToAncestor(system, toBodyId, common, ut);
  return {
    pos: { x: sv.pos.x + (from.pos.x - to.pos.x), y: sv.pos.y + (from.pos.y - to.pos.y) },
    vel: { x: sv.vel.x + (from.vel.x - to.vel.x), y: sv.vel.y + (from.vel.y - to.vel.y) },
  };
}
