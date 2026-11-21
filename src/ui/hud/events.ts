import type { PartCatalogue, SimEvent, StarSystem } from '../../core/types';
import { WARP_RATES } from '../../core/types';
import { WARP_REFUSED_PREFIX } from '../../core/world';

/**
 * One-line messages for the HUD's event line. Deadpan corporate, kept short. Returns null for
 * events that are not worth a line (or that concern other vessels, where noted).
 */
export function eventMessage(
  e: SimEvent,
  activeId: string | null,
  system: StarSystem,
  catalogue: PartCatalogue,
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
      if (e.from === 'landed' && e.to === 'flight') return 'Liftoff. Synergy achieved.';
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
 * it did not change), or an automatic drop with its reason.
 */
export function warpMessage(warpIndex: number, reason: string): string {
  const rate = WARP_RATES[warpIndex] ?? 1;
  if (reason === 'player') return `Time warp ${rate}×`;
  if (reason.startsWith(WARP_REFUSED_PREFIX)) return `Time warp held at ${rate}×: ${reason.slice(WARP_REFUSED_PREFIX.length)}`;
  return `Time warp reduced to ${rate}×: ${reason}`;
}
