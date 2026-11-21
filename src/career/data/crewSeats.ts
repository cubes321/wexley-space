/**
 * Seats per command part (S15, Wave 4b): how many crew each one needs. A pod flies only with
 * every seat filled; a probe core flies unmanned. Career data, keyed by part id.
 *
 * A command part missing from this table is assumed to be a one-seat pod (the safe side: it asks
 * for crew rather than flying a capsule empty). Parts that are not command parts have no seats.
 */
export const CREW_SEATS: Record<string, number> = {
  /** WX-1 "Corner Office": one occupant, as the name suggests. */
  'pod-s': 1,
  /** WX-3 "Boardroom": may not fly without a quorum of three. */
  'pod-m': 3,
  /** Remote Oversight Unit: supervises from a distance, like all good management. */
  'probe-s': 0,
};

/** Seats assumed for a command part the table does not list. */
export const DEFAULT_COMMAND_SEATS = 1;
