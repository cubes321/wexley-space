import type { PartCatalogue, SimEvent, StarSystem } from '../../core/types';
import { WARP_RATES } from '../../core/types';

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
      if (e.reason === 'player') return `Time warp ${WARP_RATES[e.warpIndex] ?? 1}×`;
      return `Time warp reduced to ${WARP_RATES[e.warpIndex] ?? 1}×: ${e.reason}`;
  }
}
