import { altitudeAt } from '../core/bodies/surface';
import type { BodyDef, PartCatalogue, SimEvent, VesselId, VesselState, WorldState } from '../core/types';
import {
  ANTENNA_PARTS,
  BODY_FACTOR,
  DEFAULT_BODY_FACTOR,
  EXPERIMENT_ORDER,
  EXPERIMENTS,
  FLYING_HIGH_FRACTION,
  HOME_LANDED_FACTOR,
  INSTRUMENT_PARTS,
  REPEAT_SHARES,
  SITUATION_FACTOR,
  SITUATION_LABEL,
  SITUATIONS,
  SPACE_HIGH_RADII,
  TRANSMIT_SHARE,
  type ExperimentDef,
  type ScienceSituation,
} from './data/science';
import { transact } from './economy';
import type { CareerContext, CareerNotice, CareerState } from './types';

/**
 * Science (S14, Wave 4b): instruments aboard a vessel log readings automatically, one for each new
 * combination of experiment × body × situation the vessel reaches. The player does nothing (the
 * control input has no experiment button): a reading is taken the frame the vessel gets there.
 *
 * - **Where:** situations are landed; flying low and flying high (in an atmosphere); in space low
 *   and high. Thresholds per body come from its atmosphere and radius (`data/science.ts`).
 * - **Who:** a vessel needs a command part to file anything (dropped stages do not). A crewed pod
 *   files a crew report with no instrument.
 * - **What it is worth** is fixed when the reading is logged: the full value the first time that
 *   combination is logged by any vessel, a small share the second time, then nothing (it is not
 *   logged). A vessel never logs the same combination twice. Readings lost with a vessel free
 *   their place, so the next one pays in full again.
 * - **Bringing it home:** the points are held aboard and banked when the vessel is recovered on
 *   the home world. A vessel with an antenna transmits each reading as it is taken for
 *   `TRANSMIT_SHARE` of its value; the rest is held aboard and banked if the same vessel is
 *   recovered. Whatever is still aboard a lost vessel is lost.
 * - **Landing at home** counts only at a touchdown (the `landed` event), never sitting on the pad,
 *   so a launch and an immediate recovery earns nothing.
 *
 * Points move only through `transact` (kind 'science'), so the ledger and the memo see them.
 *
 * The slice this module owns is `career.scienceData`. Everything lives in one list, `log`: a
 * record is one reading by one vessel; `points` is what has been paid for it so far, `held` what
 * is still aboard (absent once banked). An empty slice is `{ log: [] }`, as in Wave 4a saves.
 */

export interface ScienceRecord {
  /** `experiment:body:situation`, e.g. "thermometer:pip:landed". */
  key: string;
  /** When the reading was logged. */
  ut: number;
  /** Points paid so far (transmitted and/or banked). */
  points: number;
  vesselId?: string;
  /** Name of the vessel that took it (for the archive). */
  vesselName?: string;
  /** Points still aboard the vessel, paid on recovery. Absent once banked. */
  held?: number;
  /** Points paid by transmission (included in `points`). */
  sent?: number;
}

export interface ScienceState {
  /** Readings, oldest first: banked, transmitted, and still aboard vessels in flight. */
  log: ScienceRecord[];
}

export function newScienceState(): ScienceState {
  return { log: [] };
}

const finite = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

export function readScienceState(raw: unknown): ScienceState {
  const r = raw as { log?: unknown } | null;
  const log = Array.isArray(r?.log) ? (r.log as ScienceRecord[]) : [];
  return {
    log: log
      .filter((x) => x && typeof x.key === 'string' && finite(x.ut) && finite(x.points))
      .map((x) => ({
        key: x.key,
        ut: x.ut,
        points: x.points,
        ...(typeof x.vesselId === 'string' ? { vesselId: x.vesselId } : {}),
        ...(typeof x.vesselName === 'string' ? { vesselName: x.vesselName } : {}),
        ...(finite(x.held) && x.held > 0 ? { held: x.held } : {}),
        ...(finite(x.sent) && x.sent > 0 ? { sent: x.sent } : {}),
      })),
  };
}

// --- Keys ----------------------------------------------------------------------------------------

export const scienceKey = (experiment: string, body: string, situation: ScienceSituation): string => `${experiment}:${body}:${situation}`;

export function parseScienceKey(key: string): { experiment: string; body: string; situation: ScienceSituation } | null {
  const [experiment, body, situation] = key.split(':');
  if (!experiment || !body || !SITUATIONS.includes(situation as ScienceSituation)) return null;
  return { experiment, body, situation: situation as ScienceSituation };
}

/** "Thermometer, flying high over Brindle". */
export function describeKey(key: string, ctx: CareerContext): string {
  const k = parseScienceKey(key);
  if (!k) return key;
  const name = EXPERIMENTS[k.experiment]?.name ?? k.experiment;
  return `${name}, ${SITUATION_LABEL[k.situation](ctx.system.bodies[k.body]?.name ?? k.body)}`;
}

// --- Situations ----------------------------------------------------------------------------------

/** Altitude above sea level where "flying high" starts, or null if the body has no atmosphere. */
export function flyingHighAltitude(body: BodyDef): number | null {
  return body.atmosphere ? body.atmosphere.height * FLYING_HIGH_FRACTION : null;
}

/** Altitude above sea level where "high space" starts. */
export function spaceHighAltitude(body: BodyDef): number {
  return body.radius * SPACE_HIGH_RADII;
}

/**
 * Where a vessel is, as science sees it. `touchdown`: the vessel touched down this frame (a
 * `landed` event); on the home world that is the only way to be "landed" (the pad does not count),
 * so this returns null for a vessel standing at home without one.
 */
export function scienceSituation(v: VesselState, body: BodyDef, homeId: string, touchdown = false): ScienceSituation | null {
  if (v.situation === 'landed') return body.id === homeId && !touchdown ? null : 'landed';
  const alt = altitudeAt(body, v.pos);
  const atm = body.atmosphere;
  if (atm && alt < atm.height) return alt < atm.height * FLYING_HIGH_FRACTION ? 'flyingLow' : 'flyingHigh';
  return alt < spaceHighAltitude(body) ? 'spaceLow' : 'spaceHigh';
}

/** Can this experiment be done in this situation around this body? */
export function experimentApplies(exp: ExperimentDef, situation: ScienceSituation, body: BodyDef): boolean {
  return exp.situations.includes(situation) && (!exp.needsAtmosphere || !!body.atmosphere);
}

// --- Values --------------------------------------------------------------------------------------

/** Full value (before the repeat share) of an experiment in a situation, not rounded. */
export function baseValue(exp: ExperimentDef, bodyId: string, situation: ScienceSituation, homeId: string): number {
  const sit = situation === 'landed' && bodyId === homeId ? HOME_LANDED_FACTOR : SITUATION_FACTOR[situation];
  return exp.base * (BODY_FACTOR[bodyId] ?? DEFAULT_BODY_FACTOR) * sit;
}

/** What the next reading of this key (by a vessel that has not logged it) would be worth. */
export function nextReadingValue(career: CareerState, key: string, homeId: string): number {
  const k = parseScienceKey(key);
  const exp = k && EXPERIMENTS[k.experiment];
  if (!k || !exp) return 0;
  const n = career.scienceData.log.filter((r) => r.key === key).length;
  const share = REPEAT_SHARES[n] ?? 0;
  return Math.round(baseValue(exp, k.body, k.situation, homeId) * share);
}

/** The experiments a vessel can perform (each once), or none without a command part aboard. */
export function vesselExperiments(v: VesselState, catalogue: PartCatalogue): ExperimentDef[] {
  if (!v.parts.some((p) => catalogue[p.defId]?.category === 'command')) return [];
  const ids = new Set<string>();
  for (const p of v.parts) {
    const e = INSTRUMENT_PARTS[p.defId];
    if (e && EXPERIMENTS[e]) ids.add(e);
  }
  return EXPERIMENT_ORDER.filter((id) => ids.has(id)).map((id) => EXPERIMENTS[id]);
}

export const hasAntenna = (v: VesselState): boolean => v.parts.some((p) => ANTENNA_PARTS.includes(p.defId));

/** Points still aboard a vessel. */
export function heldAboard(career: CareerState, vesselId: VesselId): number {
  return career.scienceData.log.reduce((s, r) => s + (r.vesselId === vesselId ? (r.held ?? 0) : 0), 0);
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// --- Every frame ---------------------------------------------------------------------------------

/**
 * Log new readings for every vessel with instruments, and transmit them where there is an antenna.
 * Changes `career`. One notice per vessel per frame (several readings in a frame share it).
 */
export function observeScience(career: CareerState, state: WorldState, events: readonly SimEvent[], ctx: CareerContext): CareerNotice[] {
  const home = ctx.system.launchSite.bodyId;
  const notices: CareerNotice[] = [];
  const log = career.scienceData.log;
  for (const v of state.vessels) {
    const exps = vesselExperiments(v, ctx.catalogue);
    if (exps.length === 0) continue;
    const body = ctx.system.bodies[v.parentBodyId];
    if (!body) continue;
    const touchdown = events.some((e) => e.type === 'landed' && e.vesselId === v.id && e.bodyId === body.id);
    const situation = scienceSituation(v, body, home, touchdown);
    if (!situation) continue;
    const antenna = hasAntenna(v);
    const logged: { name: string; full: number; sent: number }[] = [];
    for (const exp of exps) {
      if (!experimentApplies(exp, situation, body)) continue;
      const key = scienceKey(exp.id, body.id, situation);
      if (log.some((r) => r.key === key && r.vesselId === v.id)) continue;
      const full = nextReadingValue(career, key, home);
      if (full <= 0) continue;
      const sent = antenna ? Math.round(full * TRANSMIT_SHARE) : 0;
      const held = full - sent;
      log.push({
        key,
        ut: state.ut,
        points: sent,
        vesselId: v.id,
        vesselName: v.name,
        ...(held > 0 ? { held } : {}),
        ...(sent > 0 ? { sent } : {}),
      });
      logged.push({ name: exp.name, full, sent });
    }
    if (logged.length === 0) continue;
    const where = SITUATION_LABEL[situation](body.name);
    const what = logged.map((l) => l.name).join(', ');
    const full = logged.reduce((s, l) => s + l.full, 0);
    const sent = logged.reduce((s, l) => s + l.sent, 0);
    if (sent > 0) {
      transact(career, { ut: state.ut, kind: 'science', funds: 0, science: sent, text: `Transmitted from ${v.name}: ${what}, ${where}`, vesselId: v.id });
      notices.push({
        kind: 'science',
        text: `Reading${logged.length > 1 ? 's' : ''} logged and transmitted: ${what}, ${where}. ${full - sent} more on recovery.`,
        science: sent,
        vesselId: v.id,
      });
    } else {
      notices.push({ kind: 'science', text: `Reading${logged.length > 1 ? 's' : ''} logged: ${what}, ${where} (+${full} science on recovery).`, vesselId: v.id });
    }
  }
  return notices;
}

// --- Recovery and loss ---------------------------------------------------------------------------

/** Bank the data a recovered vessel brought home. Changes `career`. */
export function recoverScience(career: CareerState, vessel: VesselState, ut: number, ctx: CareerContext): CareerNotice[] {
  void ctx;
  const aboard = career.scienceData.log.filter((r) => r.vesselId === vessel.id && (r.held ?? 0) > 0);
  if (aboard.length === 0) return [];
  let total = 0;
  for (const r of aboard) {
    total += r.held!;
    r.points += r.held!;
    delete r.held;
  }
  transact(career, { ut, kind: 'science', funds: 0, science: total, text: `Data banked from ${vessel.name} (${plural(aboard.length, 'reading')})`, vesselId: vessel.id });
  return [{ kind: 'science', text: `Data banked: +${total} science from ${vessel.name} (${plural(aboard.length, 'reading')}).`, science: total, vesselId: vessel.id }];
}

/** A vessel was lost with whatever data it still carried. Changes `career`. */
export function loseScience(career: CareerState, vesselId: string, ut: number): CareerNotice[] {
  void ut;
  const sd = career.scienceData;
  const aboard = sd.log.filter((r) => r.vesselId === vesselId && (r.held ?? 0) > 0);
  if (aboard.length === 0) return [];
  const lost = aboard.reduce((s, r) => s + r.held!, 0);
  const name = aboard[0].vesselName ?? 'the vessel';
  // A reading nothing was paid for is gone, freeing its place for the next one; a transmitted
  // reading stays on file at what it was paid.
  sd.log = sd.log.filter((r) => !(r.vesselId === vesselId && r.points <= 0 && (r.held ?? 0) > 0));
  for (const r of sd.log) if (r.vesselId === vesselId) delete r.held;
  return [{ kind: 'science', text: `Data lost with ${name}: ${plural(aboard.length, 'reading')}, ${lost} science that will never be filed.`, vesselId }];
}
