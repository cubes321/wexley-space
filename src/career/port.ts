import type { Blueprint, PartDef } from '../core/types';
import type { LaunchCheck } from './index';

/**
 * What scenes outside the app (the builder, the tracking station) may ask of the career, through
 * `ctx.career` (null in sandbox). Read-only: a scene never changes the career itself; launches
 * and recoveries go through the session as before, which calls the career hooks.
 */
export interface CareerPort {
  /** Funds on hand (credits). */
  readonly funds: number;
  /** Science points on hand. */
  readonly science: number;
  /** Off-the-shelf price of a part (credits). */
  partPrice(def: PartDef): number;
  /** Why a part may not be used yet (a tooltip), or null when it may. */
  lockedReason(defId: string): string | null;
  /** Would this rocket be allowed on the pad, and what does it cost? */
  checkLaunch(bp: Blueprint): LaunchCheck;
  /** What recovering this vessel now would pay, or null if it cannot be recovered. */
  recoveryEstimate(vesselId: string): { refund: number; label: string; fraction: number } | null;
}
