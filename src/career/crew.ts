import type { BodyId, Blueprint, PartCatalogue, SimEvent, StarSystem, VesselId, VesselState, WorldState } from '../core/types';
import { altitudeAt } from '../core/bodies/surface';
import { makeRng } from '../core/math/rng';
import { onStableOrbit, spaceAltitude, type ContractCondition } from './contracts';
import { FIRST_NAMES, FOUNDING_CREW, FOUNDING_POOL, JOB_TITLES, PERSONNEL_NOTES, SURNAMES, type PersonnelEntry } from './data/crewNames';
import { CREW_SEATS, DEFAULT_COMMAND_SEATS } from './data/crewSeats';
import { formatFunds, transact } from './economy';
import type { CareerContext, CareerNotice, CareerResult, CareerState } from './types';

/**
 * Crew (S15, Wave 4b): the named Wexley employees who fly the pods.
 *
 * - **Roster.** Every career starts with four founders drawn from `FOUNDING_POOL` by the career's
 *   seed (`FOUNDING_CREW` without one). Hires are drawn deterministically from `counters.seed`,
 *   which they advance.
 *   Nobody is ever removed: the lost stay on the roster with status 'lost' (the memorial wall).
 * - **Seats.** `CREW_SEATS` (career data) says how many crew each command part needs; a pod flies
 *   only with every seat filled, probes fly unmanned. `crewForLaunch` refuses a rocket whose pods
 *   need more crew than are available.
 * - **A flight.** The crew picker stores a choice (`chooseCrew`); `assignCrew` seats it (or the
 *   first available, in roster order) when the vessel is created; `crewRecovered` brings them back
 *   with their service record updated; `crewLost` moves them to the memorial wall.
 * - **Experience.** Completed flights give a level (`levelOf`). The benefit is mentoring: each
 *   level held by an available crew member takes 5% off the price of a new hire (up to 30%).
 * - **Service record.** Flights, time aloft, bodies visited, and corporate firsts ("first employee
 *   in orbit of Brindle"). What a flight reached comes from the crew trail kept by `observeCrew`
 *   when the career calls it each frame, and otherwise from the contract progress the vessel made.
 *
 * The slice this module owns: `career.crew`. Pure and deterministic; time is the `ut` passed in.
 */

// --- State ---------------------------------------------------------------------------------------

export type CrewStatus = 'available' | 'assigned' | 'lost';

/** Something a crew member's vessel did ("orbit Brindle"), for the service record and firsts. */
export interface CrewFeat {
  kind: 'flight' | 'space' | 'orbit' | 'soi' | 'landed';
  /** The body, except for 'flight' (the first flight of all). */
  body?: BodyId;
}

export interface ServiceRecord {
  /** Flights completed (launched, flown and recovered). */
  flights: number;
  /** Game seconds aloft over completed flights. */
  flightTime: number;
  /** Bodies whose sphere of influence they have been in, in order of first visit. */
  visited: BodyId[];
  /** Corporate firsts: they were aboard the first vessel to do it. */
  firsts: CrewFeat[];
  /** Set when lost. */
  lost?: { ut: number; vesselName: string };
}

export interface CrewMember {
  id: string;
  name: string;
  /** Job title, in the house register. */
  title: string;
  /** A short personnel note. */
  note: string;
  status: CrewStatus;
  /** The vessel they are aboard (status 'assigned'). */
  vesselId?: VesselId;
  /** That vessel's name when they boarded (for the Staff scene and the memorial). */
  vesselName?: string;
  /**
   * The command part (`PartState.id`) they sit in, so that a pod staged away takes its own crew
   * with it (`splitCrew`). Absent for crew seated before this was kept.
   */
  seatPartId?: string;
  /** Game time they joined (0 for the founders). */
  hiredUt: number;
  record: ServiceRecord;
}

/** What one crewed vessel has done so far this flight (kept by `observeCrew`). */
export interface CrewTrail {
  vesselId: VesselId;
  feats: CrewFeat[];
}

export interface CrewState {
  roster: CrewMember[];
  /** Next id number for a hire (`crew-<n>`). */
  nextId: number;
  /** The crew picker's choice for the next launch (ids, in seat order). Cleared by `assignCrew`. */
  chosen?: string[];
  /** Live trails of crewed vessels in flight. */
  trails?: CrewTrail[];
  /** The home world, noted at the first launch (crew records leave it out of "visited"). */
  home?: BodyId;
}

const emptyRecord = (): ServiceRecord => ({ flights: 0, flightTime: 0, visited: [], firsts: [] });

/** The founding cohort for a seed: `FOUNDING_CREW.length` people from the pool, in pool order. */
export function foundersFor(seed?: number): PersonnelEntry[] {
  if (seed === undefined) return FOUNDING_CREW;
  // Its own generator (the seed mixed), so the draw neither moves `counters.seed` nor echoes the first hire.
  const rng = makeRng((seed ^ 0x5f0d1e5) >>> 0);
  return FOUNDING_POOL.map((p, i) => ({ p, i, k: rng() }))
    .sort((a, b) => a.k - b.k)
    .slice(0, FOUNDING_CREW.length)
    .sort((a, b) => a.i - b.i)
    .map((x) => x.p);
}

function founders(seed?: number): CrewMember[] {
  return foundersFor(seed).map((p, i) => ({ id: `crew-${i + 1}`, name: p.name, title: p.title, note: p.note, status: 'available', hiredUt: 0, record: emptyRecord() }));
}

/** A new career's crew: the founding four (drawn by `seed`; `FOUNDING_CREW` without one). */
export function newCrewState(seed?: number): CrewState {
  return { roster: founders(seed), nextId: FOUNDING_CREW.length + 1 };
}

const isStr = (x: unknown): x is string => typeof x === 'string';
const fin = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const FEAT_KINDS: CrewFeat['kind'][] = ['flight', 'space', 'orbit', 'soi', 'landed'];

function readFeat(x: unknown): CrewFeat | null {
  const f = x as Partial<CrewFeat> | null;
  if (!f || !FEAT_KINDS.includes(f.kind as CrewFeat['kind'])) return null;
  return isStr(f.body) ? { kind: f.kind!, body: f.body } : { kind: f.kind! };
}

const feats = (x: unknown): CrewFeat[] => (Array.isArray(x) ? x.map(readFeat).filter((f): f is CrewFeat => f !== null) : []);

function readRecord(x: unknown): ServiceRecord {
  const r = (x ?? {}) as Partial<ServiceRecord>;
  const rec: ServiceRecord = {
    flights: fin(r.flights) && r.flights >= 0 ? Math.floor(r.flights) : 0,
    flightTime: fin(r.flightTime) && r.flightTime >= 0 ? r.flightTime : 0,
    visited: Array.isArray(r.visited) ? [...new Set(r.visited.filter(isStr))] : [],
    firsts: feats(r.firsts),
  };
  const lost = r.lost as ServiceRecord['lost'] | undefined;
  if (lost && fin(lost.ut)) rec.lost = { ut: lost.ut, vesselName: String(lost.vesselName ?? '') };
  return rec;
}

/**
 * Read the crew slice of a saved career. A Wave 4a save (an empty roster: the anonymous
 * volunteers) or a missing slice gets the founding crew. Members are repaired field by field.
 */
export function readCrewState(raw: unknown): CrewState {
  const r = raw as Partial<CrewState> | null;
  const list = Array.isArray(r?.roster) ? (r.roster as Partial<CrewMember>[]) : [];
  const roster: CrewMember[] = [];
  const seen = new Set<string>();
  for (const m of list) {
    if (!m || !isStr(m.id) || !isStr(m.name) || seen.has(m.id)) continue;
    seen.add(m.id);
    const status: CrewStatus = m.status === 'assigned' && isStr(m.vesselId) ? 'assigned' : m.status === 'lost' ? 'lost' : 'available';
    const member: CrewMember = {
      id: m.id,
      name: m.name,
      title: isStr(m.title) ? m.title : 'Member of Staff',
      note: isStr(m.note) ? m.note : 'Joined before the personnel files were digitised.',
      status,
      hiredUt: fin(m.hiredUt) ? m.hiredUt : 0,
      record: readRecord(m.record),
    };
    if (status === 'assigned') {
      member.vesselId = m.vesselId;
      if (isStr(m.vesselName)) member.vesselName = m.vesselName;
      if (isStr(m.seatPartId)) member.seatPartId = m.seatPartId;
    }
    roster.push(member);
  }
  if (roster.length === 0) return newCrewState();
  const maxId = roster.reduce((n, m) => Math.max(n, Number(/^crew-(\d+)$/.exec(m.id)?.[1] ?? 0)), 0);
  const state: CrewState = { roster, nextId: fin(r?.nextId) && r.nextId > maxId ? Math.floor(r.nextId) : maxId + 1 };
  if (Array.isArray(r?.chosen)) state.chosen = r.chosen.filter(isStr);
  if (isStr(r?.home)) state.home = r.home;
  if (Array.isArray(r?.trails)) {
    state.trails = (r.trails as Partial<CrewTrail>[]).filter((t) => t && isStr(t.vesselId)).map((t) => ({ vesselId: t.vesselId!, feats: feats(t.feats) }));
  }
  return state;
}

// --- Questions -----------------------------------------------------------------------------------

/** Experience level from completed flights: 0 none, 1 after one flight, 2 after three, 3 after six. */
export const LEVEL_FLIGHTS = [0, 1, 3, 6] as const;
export const LEVEL_NAMES = ['Probationary', 'Certified', 'Senior', 'Principal'] as const;

export function levelOf(m: CrewMember): number {
  let level = 0;
  for (let i = 0; i < LEVEL_FLIGHTS.length; i++) if (m.record.flights >= LEVEL_FLIGHTS[i]) level = i;
  return level;
}

export const levelName = (m: CrewMember): string => LEVEL_NAMES[levelOf(m)];

/** Seats a part has (0 for anything that is not a command part). */
export function seatsOf(defId: string, catalogue: PartCatalogue): number {
  const def = catalogue[defId];
  if (!def || def.category !== 'command') return 0;
  return CREW_SEATS[defId] ?? DEFAULT_COMMAND_SEATS;
}

/** Crew a rocket needs (a blueprint or a vessel: anything with parts). */
export function seatsNeeded(parts: { defId: string }[], catalogue: PartCatalogue): number {
  return parts.reduce((n, p) => n + seatsOf(p.defId, catalogue), 0);
}

export const availableCrew = (career: CareerState): CrewMember[] => career.crew.roster.filter((m) => m.status === 'available');
export const livingCrew = (career: CareerState): CrewMember[] => career.crew.roster.filter((m) => m.status !== 'lost');
export const lostCrew = (career: CareerState): CrewMember[] => career.crew.roster.filter((m) => m.status === 'lost');
export const crewAboard = (career: CareerState, vesselId: VesselId): CrewMember[] =>
  career.crew.roster.filter((m) => m.status === 'assigned' && m.vesselId === vesselId);

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Why this rocket cannot launch for want of crew, or null if it can. Does not change anything. */
export function crewForLaunch(career: CareerState, blueprint: Blueprint, ctx: CareerContext): string | null {
  const need = seatsNeeded(blueprint.parts, ctx.catalogue);
  if (need === 0) return null;
  const free = availableCrew(career).length;
  if (free >= need) return null;
  const flying = career.crew.roster.filter((m) => m.status === 'assigned').length;
  const why = flying > 0 ? ` (${flying} aboard other vessels)` : '';
  return `Crew shortage: ${blueprint.name} needs ${plural(need, 'crew member')} and HR has ${free} available${why}. Hire staff, or bring someone home.`;
}

// --- Hiring --------------------------------------------------------------------------------------

/** Most living crew the department will employ ("the open-plan office seats twelve"). */
export const MAX_ROSTER = 12;
/** Price of a hire while the living roster is at or below the founding size (credits). */
export const HIRE_BASE = 3_000;
/** Added to the price for each living crew member beyond the founding size. */
export const HIRE_STEP = 1_000;
/** Mentoring: the discount per level held by available crew, and its cap. */
export const MENTOR_DISCOUNT_PER_LEVEL = 0.05;
export const MENTOR_DISCOUNT_CAP = 0.3;

/** What hiring one more person costs now (whole credits, rounded to 50). */
export function hirePrice(career: CareerState): number {
  const base = HIRE_BASE + HIRE_STEP * Math.max(0, livingCrew(career).length - FOUNDING_CREW.length);
  const levels = availableCrew(career).reduce((n, m) => n + levelOf(m), 0);
  const discount = Math.min(MENTOR_DISCOUNT_CAP, MENTOR_DISCOUNT_PER_LEVEL * levels);
  return Math.round((base * (1 - discount)) / 50) * 50;
}

/** The mentoring discount on the next hire (0..MENTOR_DISCOUNT_CAP). */
export function mentoringDiscount(career: CareerState): number {
  const levels = availableCrew(career).reduce((n, m) => n + levelOf(m), 0);
  return Math.min(MENTOR_DISCOUNT_CAP, MENTOR_DISCOUNT_PER_LEVEL * levels);
}

/** Draw a new employee from the seed; advances `counters.seed`. Avoids a name already on the roster. */
function drawRecruit(career: CareerState): { name: string; title: string; note: string } {
  const rng = makeRng(career.counters.seed);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rng() * xs.length)];
  const taken = new Set(career.crew.roster.map((m) => m.name));
  let name = '';
  for (let i = 0; i < 40; i++) {
    name = `${pick(FIRST_NAMES)} ${pick(SURNAMES)}`;
    if (!taken.has(name)) break;
  }
  const title = pick(JOB_TITLES);
  const note = pick(PERSONNEL_NOTES);
  career.counters.seed = Math.floor(rng() * 4294967296) >>> 0;
  return { name, title, note };
}

/** Hire someone: spends funds (ledger kind 'crew'). Changes `career`. */
export function hireCrew(career: CareerState, ut: number): CareerResult {
  if (livingCrew(career).length >= MAX_ROSTER) {
    return { ok: false, message: `The flight crew office seats ${MAX_ROSTER} and every chair is taken. Facilities will not be moved on this.` };
  }
  const price = hirePrice(career);
  if (price > career.funds) {
    return { ok: false, message: `Hiring costs ${formatFunds(price)} and the programme has ${formatFunds(career.funds)}. HR has put the vacancy "on ice".` };
  }
  const p = drawRecruit(career);
  const member: CrewMember = { id: `crew-${career.crew.nextId++}`, name: p.name, title: p.title, note: p.note, status: 'available', hiredUt: ut, record: emptyRecord() };
  career.crew.roster.push(member);
  transact(career, { ut, kind: 'crew', funds: -price, science: 0, text: `Hired: ${member.name}` });
  return {
    ok: true,
    message: `${member.name} has joined as ${member.title}. Their lanyard is in the post.`,
    notices: [{ kind: 'crew', text: `${member.name} joins the flight crew (${member.title}).`, funds: -price }],
  };
}

// --- The crew picker -------------------------------------------------------------------------------

/**
 * Record who should fly the next launch (the crew picker). Only available crew are kept; the
 * rest of the seats are filled in roster order by `assignCrew`. Changes `career`.
 */
export function chooseCrew(career: CareerState, ids: readonly string[]): CareerResult {
  const free = new Set(availableCrew(career).map((m) => m.id));
  const chosen = [...new Set(ids)].filter((id) => free.has(id));
  if (chosen.length === 0) delete career.crew.chosen;
  else career.crew.chosen = chosen;
  return { ok: true, message: chosen.length ? `Crew selected: ${chosen.length}.` : 'Crew selection cleared.', notices: [] };
}

/** Who `assignCrew` would seat for a rocket needing `need` crew now (the choice first, then roster order). */
export function crewForSeats(career: CareerState, need: number, chosen: readonly string[] = career.crew.chosen ?? []): CrewMember[] {
  if (need <= 0) return [];
  const free = availableCrew(career);
  const picked = chosen.map((id) => free.find((m) => m.id === id)).filter((m): m is CrewMember => !!m);
  for (const m of free) if (picked.length < need && !picked.includes(m)) picked.push(m);
  return picked.slice(0, need);
}

// --- A flight ------------------------------------------------------------------------------------

const names = (ms: CrewMember[]): string => {
  const n = ms.map((m) => m.name);
  return n.length <= 1 ? n.join('') : `${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}`;
};

/** Put crew aboard a vessel just put on the pad (the picker's choice, else roster order). Changes `career`. */
export function assignCrew(career: CareerState, vessel: VesselState, ut: number, ctx: CareerContext): CareerNotice[] {
  void ut;
  const need = seatsNeeded(vessel.parts, ctx.catalogue);
  const crew = crewForSeats(career, need);
  delete career.crew.chosen;
  if (need === 0) return [];
  career.crew.home = ctx.system.launchSite.bodyId;
  // Seat them pod by pod, in part order, so each pod's crew is known if the pods are staged apart.
  const seats = vessel.parts.flatMap((p) => Array.from({ length: seatsOf(p.defId, ctx.catalogue) }, () => p.id));
  crew.forEach((m, i) => {
    m.status = 'assigned';
    m.vesselId = vessel.id;
    m.vesselName = vessel.name;
    m.seatPartId = seats[i];
  });
  career.crew.trails = [...(career.crew.trails ?? []).filter((t) => t.vesselId !== vessel.id), { vesselId: vessel.id, feats: [] }];
  if (crew.length === 0) return [{ kind: 'crew', text: `${vessel.name} has gone up with an empty seat. HR would like a word.`, vesselId: vessel.id }];
  return [{ kind: 'crew', text: `Aboard ${vessel.name}: ${names(crew)}.`, vesselId: vessel.id }];
}

const sameFeat = (a: CrewFeat, b: CrewFeat) => a.kind === b.kind && a.body === b.body;

function addFeat(list: CrewFeat[], f: CrewFeat): void {
  if (!list.some((x) => sameFeat(x, f))) list.push(f);
}

/**
 * Follow crewed vessels in flight (each frame, with the frame's sim events): the bodies they
 * reach, orbits, landings. Changes `career.crew.trails` only.
 */
export function observeCrew(career: CareerState, state: WorldState, events: readonly SimEvent[], ctx: CareerContext): void {
  const trails = career.crew.trails;
  if (!trails || trails.length === 0) return;
  const home = ctx.system.launchSite.bodyId;
  for (const t of trails) {
    const v = state.vessels.find((x) => x.id === t.vesselId);
    for (const e of events) {
      if (e.type === 'soiChanged' && e.vesselId === t.vesselId) addFeat(t.feats, { kind: 'soi', body: e.to });
      if (e.type === 'landed' && e.vesselId === t.vesselId) addFeat(t.feats, { kind: 'landed', body: e.bodyId });
    }
    if (!v) continue;
    const body = ctx.system.bodies[v.parentBodyId];
    if (!body) continue;
    if (v.parentBodyId !== home) addFeat(t.feats, { kind: 'soi', body: body.id });
    if (v.situation === 'landed') {
      if (v.parentBodyId !== home) addFeat(t.feats, { kind: 'landed', body: body.id });
      continue;
    }
    if (altitudeAt(body, v.pos) >= spaceAltitude(body)) addFeat(t.feats, { kind: 'space', body: body.id });
    if (onStableOrbit(v, body, state.ut)) addFeat(t.feats, { kind: 'orbit', body: body.id });
  }
}

/**
 * A vessel came apart at staging (`vesselSplit`): crew whose pod went with the new vessel move to
 * it, and it gets its own trail (what the flight had reached so far). Call it in event order,
 * before any loss reported in the same batch, with the state after the batch: the new vessel may
 * already be gone (destroyed in the same batch), so a seat no longer in the original vessel counts
 * as having gone with the split. Crew seated before seats were kept move only when the original
 * vessel keeps no seats and the new one has some. Changes `career`.
 */
export function splitCrew(career: CareerState, vesselId: VesselId, newVesselId: VesselId, state: WorldState, ctx: CareerContext): CareerNotice[] {
  const crew = crewAboard(career, vesselId);
  if (crew.length === 0) return [];
  const orig = state.vessels.find((v) => v.id === vesselId);
  const split = state.vessels.find((v) => v.id === newVesselId);
  const has = (v: VesselState | undefined, partId: string) => !!v && v.parts.some((p) => p.id === partId);
  const went = (m: CrewMember): boolean => {
    if (m.seatPartId) return split ? has(split, m.seatPartId) : !!orig && !has(orig, m.seatPartId);
    return !!split && seatsNeeded(split.parts, ctx.catalogue) > 0 && (!orig || seatsNeeded(orig.parts, ctx.catalogue) === 0);
  };
  const moving = crew.filter(went);
  if (moving.length === 0) return [];
  const name = split?.name ?? moving[0].vesselName ?? 'the separated pod';
  for (const m of moving) {
    m.vesselId = newVesselId;
    m.vesselName = name;
  }
  const trail = career.crew.trails?.find((t) => t.vesselId === vesselId);
  career.crew.trails = [...(career.crew.trails ?? []).filter((t) => t.vesselId !== newVesselId), { vesselId: newVesselId, feats: trail ? [...trail.feats] : [] }];
  return [{ kind: 'crew', text: `${names(moving)} ${moving.length === 1 ? 'has' : 'have'} separated aboard ${name}.`, vesselId: newVesselId }];
}

const condFeat = (c: ContractCondition): CrewFeat | null =>
  c.kind === 'space' || c.kind === 'orbit' || c.kind === 'soi' || c.kind === 'landed' ? { kind: c.kind, body: c.body } : null;

/** What this vessel did: its trail, plus whatever contract conditions it met. */
function featsOf(career: CareerState, vesselId: VesselId): CrewFeat[] {
  const out: CrewFeat[] = [...(career.crew.trails?.find((t) => t.vesselId === vesselId)?.feats ?? [])];
  for (const c of career.contracts.list) {
    c.def.conditions.forEach((cond, i) => {
      const f = condFeat(cond);
      if (f && c.progress[i]?.done && c.progress[i].vesselId === vesselId) addFeat(out, f);
    });
  }
  return out;
}

/** Corporate firsts nobody on the roster holds yet, among these feats. */
function newFirsts(career: CareerState, fs: CrewFeat[], home: BodyId | null): CrewFeat[] {
  const held = career.crew.roster.flatMap((m) => m.record.firsts);
  const counts = (f: CrewFeat) => f.kind === 'flight' || f.kind === 'space' || f.kind === 'orbit' || f.body !== home;
  return fs.filter((f) => counts(f) && !held.some((h) => sameFeat(h, f)));
}

/** File a flight in the service records of these crew (they flew `fs`). */
function file(career: CareerState, crew: CrewMember[], fs: CrewFeat[], home: BodyId | null, ut: number, launchUt: number, completed: boolean): CrewFeat[] {
  const all = [{ kind: 'flight' } as CrewFeat, ...fs];
  const firsts = newFirsts(career, all, home);
  for (const m of crew) {
    if (completed) {
      m.record.flights++;
      m.record.flightTime += Math.max(0, ut - launchUt);
    }
    for (const f of fs) if (f.body && f.body !== home && !m.record.visited.includes(f.body)) m.record.visited.push(f.body);
    for (const f of firsts) addFeat(m.record.firsts, f);
  }
  return firsts;
}

const dropTrail = (career: CareerState, vesselId: VesselId) => {
  if (career.crew.trails) career.crew.trails = career.crew.trails.filter((t) => t.vesselId !== vesselId);
};

/** A plain-words line for a first ("first employee in orbit of Brindle"); `bodyName` names a body. */
export function describeFirst(f: CrewFeat, bodyName: (id: BodyId) => string): string {
  const b = f.body ? bodyName(f.body) : '';
  switch (f.kind) {
    case 'flight':
      return 'First employee to fly';
    case 'space':
      return `First employee above ${b}'s atmosphere`;
    case 'orbit':
      return `First employee in orbit of ${b}`;
    case 'soi':
      return `First employee to reach ${b}`;
    case 'landed':
      return `First employee to land on ${b}`;
  }
}

/**
 * The crew of a recovered vessel are back: available again, with the flight in their records
 * (if the vessel ever left the pad: `nextStage > 0`) and a level-up noted. Changes `career`.
 */
export function crewRecovered(career: CareerState, vessel: VesselState, ut: number): CareerNotice[] {
  const crew = crewAboard(career, vessel.id);
  const fs = featsOf(career, vessel.id);
  dropTrail(career, vessel.id);
  if (crew.length === 0) return [];
  const flew = vessel.nextStage > 0;
  const before = crew.map(levelOf);
  if (flew) file(career, crew, fs, vessel.parentBodyId, ut, vessel.launchUt, true);
  for (const m of crew) {
    m.status = 'available';
    delete m.vesselId;
    delete m.vesselName;
    delete m.seatPartId;
  }
  const notices: CareerNotice[] = [
    { kind: 'crew', text: flew ? `${names(crew)} ${crew.length === 1 ? 'is' : 'are'} back on the ground and on the roster.` : `${names(crew)} ${crew.length === 1 ? 'has' : 'have'} been stood down from the pad.`, vesselId: vessel.id },
  ];
  crew.forEach((m, i) => {
    const lv = levelOf(m);
    if (lv > before[i]) notices.push({ kind: 'crew', text: `${m.name} is now ${LEVEL_NAMES[lv]} flight crew (${plural(m.record.flights, 'flight')}).`, vesselId: vessel.id });
  });
  return notices;
}

/**
 * The crew of a lost vessel: on the memorial wall, with what they reached in their records.
 * Nothing happens for a vessel nobody was aboard (debris, or one already recovered). Changes `career`.
 */
export function crewLost(career: CareerState, vesselId: VesselId, ut: number): CareerNotice[] {
  const crew = crewAboard(career, vesselId);
  const fs = featsOf(career, vesselId);
  dropTrail(career, vesselId);
  if (crew.length === 0) return [];
  file(career, crew, fs, career.crew.home ?? null, ut, ut, false);
  const vesselName = crew[0].vesselName ?? 'their vessel';
  for (const m of crew) {
    m.status = 'lost';
    m.record.lost = { ut, vesselName };
    delete m.vesselId;
    delete m.vesselName;
    delete m.seatPartId;
  }
  const who = crew.map((m) => `${m.name} (${m.title})`);
  const list = who.length <= 1 ? who.join('') : `${who.slice(0, -1).join(', ')} and ${who[who.length - 1]}`;
  return [
    {
      kind: 'crew',
      text: `HR regrets to report the loss of ${list} aboard ${vesselName}. ${crew.length === 1 ? 'A plaque has' : 'Plaques have'} been ordered for the memorial wall.`,
      vesselId,
    },
  ];
}

/**
 * Crew walk off a vessel that is being scrapped where it stands on the home world (the pad
 * prompt's "scrap"): available again, nothing filed. Changes `career`.
 */
export function standDownCrew(career: CareerState, vesselId: VesselId): CareerNotice[] {
  const crew = crewAboard(career, vesselId);
  dropTrail(career, vesselId);
  for (const m of crew) {
    m.status = 'available';
    delete m.vesselId;
    delete m.vesselName;
    delete m.seatPartId;
  }
  return crew.length ? [{ kind: 'crew', text: `${names(crew)} ${crew.length === 1 ? 'has' : 'have'} been stood down and sent back to their desks.`, vesselId }] : [];
}

/**
 * The furthest of these bodies from home, by how far out they are in the system: the home
 * world's moons (nearest first), then the star's sphere (escape), then other planets (by how far
 * their orbit is from home's) and their moons. null when the list is empty.
 */
export function furthestBody(visited: readonly BodyId[], system: StarSystem): BodyId | null {
  const home = system.bodies[system.launchSite.bodyId];
  const homeA = home?.orbit?.a ?? 0;
  const rank = (id: BodyId): number => {
    const b = system.bodies[id];
    if (!b) return -1;
    if (id === home?.id) return 0;
    if (b.parent === home?.id) return 1 + (b.orbit?.a ?? 0) / 1e13;
    if (b.parent === null) return 2;
    const planet = b.parent === system.rootId ? b : system.bodies[b.parent ?? ''];
    const dist = Math.abs((planet?.orbit?.a ?? 0) - homeA) / 1e13;
    return (planet === b ? 3 : 3.5) + dist;
  };
  let best: BodyId | null = null;
  for (const id of visited) if (rank(id) >= 0 && (best === null || rank(id) > rank(best))) best = id;
  return best;
}

/** How the roster reads in one line (hub, Staff scene). */
export function crewSummary(career: CareerState): string {
  const living = livingCrew(career).length;
  const free = availableCrew(career).length;
  const lost = lostCrew(career).length;
  const flying = living - free;
  const parts = [`${living} flight crew on the roster`, `${free} available`];
  if (flying > 0) parts.push(`${flying} flying`);
  return `${parts.join(', ')}.${lost > 0 ? ` ${lost} on the memorial wall.` : ''}`;
}
