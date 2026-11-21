import type { PartCatalogue, PartState, SimEvent, VesselState, WorldState } from '../types';
import { noseDir, normalize } from '../math/vec2';
import { fuelSourceIds, getPartDef, subtreeIds, vesselMassProps } from './massProps';
import { localToWorld, pointVelocity, shiftCentreOfMass, worldOffset } from './frame';

/**
 * Staging, decoupling and part loss (S2). These follow the part-tree rules in
 * docs/CONTRACTS.md and the same order as `stageStats`: in a firing stage, decouplers fire
 * first, then engines and parachutes in what remains are activated.
 */

/**
 * Remove parts from a vessel that keeps flying as the same rigid body. Re-expresses `pos` and
 * `vel` for the new centre of mass so the remaining parts do not jump. Returns the removed parts.
 * The caller must not remove every part (a vessel without its root is gone, not shrunk).
 */
export function detachParts(
  v: VesselState,
  ids: ReadonlySet<string>,
  catalogue: PartCatalogue,
): PartState[] {
  const before = vesselMassProps(v.parts, catalogue).com;
  const removed = v.parts.filter((p) => ids.has(p.id));
  v.parts = v.parts.filter((p) => !ids.has(p.id));
  const after = vesselMassProps(v.parts, catalogue).com;
  shiftCentreOfMass(v, before, after);
  return removed;
}

/**
 * Fire one decoupler: it and everything below it in the part tree become a new vessel, whose
 * root is the decoupler. The ejection impulse pushes the two halves apart along the line between
 * their centres of mass, shared by mass so total momentum is conserved. Returns the new vessel
 * (already added to `state.vessels`), or null if the decoupler cannot fire (it is the root).
 */
export function splitAtDecoupler(
  state: WorldState,
  v: VesselState,
  decouplerId: string,
  catalogue: PartCatalogue,
  events: SimEvent[],
): VesselState | null {
  if (decouplerId === v.rootPartId) return null;
  const decoupler = v.parts.find((p) => p.id === decouplerId);
  if (!decoupler) return null;
  const spec = getPartDef(catalogue, decoupler.defId).decoupler;
  const impulse = spec?.ejectionImpulse ?? 0;

  const comBefore = vesselMassProps(v.parts, catalogue).com;
  const sepIds = subtreeIds(v.parts, decouplerId);
  const sepParts: PartState[] = v.parts
    .filter((p) => sepIds.has(p.id))
    .map((p) => (p.id === decouplerId ? { ...p, parentId: null, active: true } : p));
  // Its engines have not pushed the new vessel yet (S9: `burning` is per step).
  for (const p of sepParts) if (p.burning) p.burning = false;
  const sepProps = vesselMassProps(sepParts, catalogue);

  // The separated half starts as the same rigid-body motion, evaluated at its own centre of mass.
  const sepOffset = worldOffset(v, comBefore, sepProps.com);
  const sepPos = localToWorld(v, comBefore, sepProps.com);
  const sepVel = pointVelocity(v, sepOffset);

  v.parts = v.parts.filter((p) => !sepIds.has(p.id));
  const remProps = vesselMassProps(v.parts, catalogue);
  shiftCentreOfMass(v, comBefore, remProps.com);

  // Push apart along the line between the two centres of mass.
  let dir = normalize({ x: sepPos.x - v.pos.x, y: sepPos.y - v.pos.y });
  if (dir.x === 0 && dir.y === 0) {
    const n = noseDir(v.angle);
    dir = { x: -n.x, y: -n.y };
  }
  if (sepProps.mass > 0 && remProps.mass > 0) {
    sepVel.x += (dir.x * impulse) / sepProps.mass;
    sepVel.y += (dir.y * impulse) / sepProps.mass;
    v.vel = {
      x: v.vel.x - (dir.x * impulse) / remProps.mass,
      y: v.vel.y - (dir.y * impulse) / remProps.mass,
    };
  }

  const id = `v${state.nextVesselSeq++}`;
  const sep: VesselState = {
    id,
    name: `${v.name} (spin-off)`,
    parentBodyId: v.parentBodyId,
    situation: 'flight',
    pos: sepPos,
    vel: sepVel,
    angle: v.angle,
    angVel: v.angVel,
    throttle: v.throttle,
    sasMode: 'off',
    sasTarget: v.angle,
    // fireNextStage has already advanced v.nextStage past the stage now firing.
    nextStage: v.nextStage,
    rootPartId: decouplerId,
    parts: sepParts,
    orbit: null,
    landedSurfaceAngle: null,
    launchUt: v.launchUt,
  };
  state.vessels.push(sep);
  events.push({ type: 'vesselSplit', ut: state.ut, vesselId: v.id, newVesselId: id });
  return sep;
}

/**
 * Fire `v.nextStage`. Decouplers fire first (each splitting off a new vessel), then engines and
 * parachutes left on `v` with that stage are activated. An engine ignited with no reachable
 * propellant flames out at once. Returns false if there is no stage left to fire.
 */
export function fireNextStage(
  state: WorldState,
  v: VesselState,
  catalogue: PartCatalogue,
  events: SimEvent[],
): boolean {
  const lastStage = v.parts.reduce((m, p) => Math.max(m, p.stage), -1);
  if (v.nextStage > lastStage) return false;
  const stage = v.nextStage;
  v.nextStage = stage + 1;
  events.push({ type: 'staged', ut: state.ut, vesselId: v.id, stage });

  // 1. Decouplers. A landed vessel that comes apart is no longer simply riding the ground.
  const decouplers = v.parts.filter((p) => p.stage === stage && getPartDef(catalogue, p.defId).decoupler);
  for (const d of decouplers) {
    if (!v.parts.some((p) => p.id === d.id)) continue; // already dropped by another decoupler
    if (d.id === v.rootPartId) continue;
    if (v.situation === 'landed') {
      v.situation = 'flight';
      v.landedSurfaceAngle = null;
      events.push({ type: 'situationChanged', ut: state.ut, vesselId: v.id, from: 'landed', to: 'flight' });
    }
    splitAtDecoupler(state, v, d.id, catalogue, events);
  }

  // 2. Engines ignite, parachutes and landing legs start to deploy (S9: `deploy` eases 0..1 in
  // the flight step).
  let legsMoved = false;
  for (const p of v.parts) {
    if (p.stage !== stage) continue;
    const def = getPartDef(catalogue, p.defId);
    if (def.engine) {
      p.active = true;
      const fuelled = fuelSourceIds(v.parts, catalogue, p.id).some(
        (id) => (v.parts.find((q) => q.id === id)!.resources[def.engine!.propellant] ?? 0) > 0,
      );
      if (!fuelled) events.push({ type: 'engineFlameout', ut: state.ut, vesselId: v.id, partId: p.id });
    } else if ((def.parachute || def.landingLeg) && !p.active) {
      p.active = true;
      p.deploy = 0;
      if (def.landingLeg) legsMoved = true;
    }
  }
  // Legs swinging out under a landed vessel must be able to push it up: let contact handle it.
  if (legsMoved && v.situation === 'landed') {
    v.situation = 'flight';
    v.landedSurfaceAngle = null;
    events.push({ type: 'situationChanged', ut: state.ut, vesselId: v.id, from: 'landed', to: 'flight' });
  }
  return true;
}

/**
 * Destroy parts and everything below them in the tree, emitting `partDestroyed` for each.
 * Returns true if the root went too: the vessel is gone and the caller must remove it (and emit
 * `crashed` / `vesselRemoved`). Otherwise the parts are removed and `v` keeps flying.
 */
export function destroyParts(
  v: VesselState,
  ids: Iterable<string>,
  catalogue: PartCatalogue,
  ut: number,
  events: SimEvent[],
): boolean {
  const doomed = new Set<string>();
  for (const id of ids) for (const d of subtreeIds(v.parts, id)) doomed.add(d);
  for (const p of v.parts) {
    if (doomed.has(p.id)) {
      events.push({ type: 'partDestroyed', ut, vesselId: v.id, partId: p.id, defId: p.defId });
    }
  }
  if (doomed.has(v.rootPartId)) return true;
  detachParts(v, doomed, catalogue);
  return false;
}
