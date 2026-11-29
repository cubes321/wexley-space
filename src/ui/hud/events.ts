import type { PartCatalogue, SimEvent, StarSystem, WorldState } from '../../core/types';
import { WARP_RATES } from '../../core/types';
import { WARP_REFUSED_PREFIX, WARP_TO_ADJUST, WARP_TO_LEAD, WARP_TO_START_PREFIX } from '../../core/world';

/** Is any engine on this vessel producing thrust (as the sim last set `PartState.burning`)? */
export function engineBurning(state: WorldState, vesselId: string): boolean {
  const v = state.vessels.find((x) => x.id === vesselId);
  return !!v && v.parts.some((p) => p.burning === true);
}

/**
 * One-line messages for the HUD's event line. Deadpan corporate, kept short. Returns null for
 * events that are not worth a line (or that concern other vessels, where noted).
 *
 * `state` is the world as it is after the step that produced the event. With it, leaving the
 * ground is "Liftoff" only when an engine is burning (not when legs or a decoupler push a
 * landed vessel into flight); without it every such change counts.
 */
export function eventMessage(
  e: SimEvent,
  activeId: string | null,
  system: StarSystem,
  catalogue: PartCatalogue,
  state?: WorldState,
): string | null {
  const mine = 'vesselId' in e && e.vesselId === activeId;
  switch (e.type) {
    case 'staged':
      return mine ? `Stage ${e.stage} activated` : null;
    case 'vesselSplit':
      return mine ? 'Stage separated. Assets reallocated.' : null;
    case 'partDestroyed':
      return `${catalogue[e.defId]?.name ?? 'Part'} destroyed. Insurance notified.`;
    case 'engineFlameout':
      return mine ? 'Flameout: propellant budget exhausted' : null;
    case 'situationChanged':
      if (!mine) return null;
      if (e.from === 'landed' && e.to === 'flight') {
        return !state || engineBurning(state, e.vesselId) ? 'Liftoff. Synergy achieved.' : null;
      }
      if (e.to === 'rails') return 'Coasting. Thrusters on standby.';
      return null;
    case 'soiChanged':
      return mine ? `Entered the sphere of influence of ${system.bodies[e.to]?.name ?? e.to}` : null;
    case 'landed':
      return mine ? `Touchdown at ${e.speed.toFixed(1)} m/s. Paperwork filed.` : null;
    case 'crashed':
      return mine ? `Vessel lost at ${e.speed.toFixed(0)} m/s. HR has been informed.` : 'Debris impact recorded';
    case 'vesselRemoved':
      return mine ? `Vessel removed: ${e.reason}` : null;
    case 'warpChanged':
      return warpMessage(e.warpIndex, e.reason);
  }
}

/**
 * Wording for a warp change: the player's own request, a refused request (the rate is "held",
 * it did not change), the start of a warp to, or an automatic drop with its reason. Null for a
 * warp to changing its rate on the way (it would be a new line every few frames).
 */
export function warpMessage(warpIndex: number, reason: string): string | null {
  const rate = WARP_RATES[warpIndex] ?? 1;
  if (reason === 'player') return `Time warp ${rate}×`;
  if (reason === WARP_TO_ADJUST) return null;
  if (reason.startsWith(WARP_TO_START_PREFIX)) {
    return `Warping to ${reason.slice(WARP_TO_START_PREFIX.length)}. Arrival ${WARP_TO_LEAD} s ahead of schedule.`;
  }
  if (reason.startsWith(WARP_REFUSED_PREFIX)) return `Time warp held at ${rate}×: ${reason.slice(WARP_REFUSED_PREFIX.length)}`;
  return `Time warp reduced to ${rate}×: ${reason}`;
}
