/**
 * Words for generated contracts (S16): titles and memos from the corporation's departments, one
 * list per template. The generator picks one at random (from the career's seed) and fills in the
 * blanks:
 *
 * - `{body}` the target body's name
 * - `{pe}` / `{ap}` periapsis and apoapsis windows ("90-110 km")
 * - `{alt}` an altitude ("40 km")
 * - `{mass}` a mass ("2.5 t")
 * - `{days}` a stretch of game time ("4 days")
 * - `{dist}` a distance from the launch site ("2 km")
 * - `{n}` a reference number
 *
 * All original, all deadpan. Add freely: more lines mean fewer visible repeats.
 */

// --- Formatting (shared with `describeCondition`) ---------------------------------------------------

const num = (x: number, digits = 1) => x.toLocaleString('en-GB', { maximumFractionDigits: digits });

/** Metres as kilometres: "40 km", "2.5 km". */
export const formatKm = (m: number) => `${num(m / 1000)} km`;
/** A range of altitudes: "90–110 km". */
export const formatKmRange = (lo: number, hi: number) => `${num(lo / 1000)}–${num(hi / 1000)} km`;
/** Kilograms as tonnes: "2.5 t". */
export const formatTonnes = (kg: number) => `${num(kg / 1000)} t`;
/** Game seconds as whole days: "1 day", "5 days" (days of 24 h, as the clock shows). */
export const formatDays = (s: number) => {
  const d = Math.round((s / 86_400) * 10) / 10;
  return `${num(d)} ${d === 1 ? 'day' : 'days'}`;
};

export interface GenText {
  from: string;
  title: string;
  memo: string;
}

export type GenTemplateId = 'flyby' | 'orbit' | 'station' | 'delivery' | 'return-orbit' | 'return-land' | 'drill';

export const GEN_TEXT: Record<GenTemplateId, GenText[]> = {
  flyby: [
    {
      from: 'Marketing',
      title: '{body} Close-Up, Ref. {n}',
      memo: 'Marketing needs a fresh angle on {body}. Enter its sphere of influence and pass within {alt} of the surface. The camera will be "fixed in post".',
    },
    {
      from: 'Strategy & Vision',
      title: 'Horizon Scan: {body}',
      memo: 'Pass within {alt} of {body}. Strategy would like to say it has "looked closely at the opportunity", and would prefer it to be true.',
    },
    {
      from: 'Risk & Compliance',
      title: '{body} Site Inspection',
      memo: 'A site inspection of {body} is overdue. Arrive from outside its sphere of influence and pass within {alt}. No need to stop; inspectors never do.',
    },
    {
      from: 'Investor Relations',
      title: 'Drive-By Engagement: {body}',
      memo: 'Investors respond well to proximity. Fly past {body} within {alt} and we will describe it as a "deep dive".',
    },
    {
      from: 'Internal Communications',
      title: 'Wave at {body}',
      memo: 'The staff newsletter needs a cover. Pass within {alt} of {body}; the waving will be added by the design team.',
    },
    {
      from: 'Procurement',
      title: '{body} Supplier Visit',
      memo: 'Procurement is evaluating {body} as a supplier of rocks. Pass within {alt} and assess the rocks from a respectful distance.',
    },
  ],
  orbit: [
    {
      from: 'Marketing',
      title: 'Logo Placement: {body}',
      memo: 'Marketing wants the company logo in orbit of {body}. Periapsis {pe}, apoapsis {ap}: the brand guidelines are very specific about margins.',
    },
    {
      from: 'Facilities Management',
      title: '{body} Parking Bay {n}',
      memo: 'Facilities has allocated an orbital parking bay at {body}: periapsis {pe}, apoapsis {ap}. Please park inside the lines.',
    },
    {
      from: 'IT Services',
      title: 'Relay Slot: {body}',
      memo: 'IT needs a relay in orbit of {body}, periapsis {pe} and apoapsis {ap}. It will not relay anything yet, but the ticket must be closed.',
    },
    {
      from: 'Legal',
      title: '{body} Orbital Easement',
      memo: 'Legal has secured an orbital easement over {body}. To exercise it, occupy an orbit with periapsis {pe} and apoapsis {ap} before the paperwork notices.',
    },
    {
      from: 'Quality Assurance',
      title: 'Orbit to Specification, {body}',
      memo: 'QA requires an orbit of {body} within tolerance: periapsis {pe}, apoapsis {ap}. "Roughly" is not a tolerance.',
    },
    {
      from: 'Sales',
      title: 'Bespoke Orbit for a Valued Client',
      memo: 'A client has ordered a made-to-measure orbit of {body}: periapsis {pe}, apoapsis {ap}. They have not said why, and Sales has not asked.',
    },
  ],
  station: [
    {
      from: 'Facilities Management',
      title: 'Caretaker Shift: {body}',
      memo: 'Hold an orbit of {body} (periapsis {pe}, apoapsis {ap}) for {days} without drifting out of it. Facilities calls this "presence".',
    },
    {
      from: 'Human Resources',
      title: 'Attendance Monitoring, {body}',
      memo: 'HR needs proof of continuous attendance in orbit of {body}: periapsis {pe}, apoapsis {ap}, for {days}. Clocking out early resets the timer.',
    },
    {
      from: 'Corporate Social Responsibility',
      title: '{body} Neighbourhood Watch',
      memo: 'Keep watch over {body} from an orbit with periapsis {pe} and apoapsis {ap}, for {days}. Nothing is expected to happen. That is the point.',
    },
    {
      from: 'Legal',
      title: 'Continuous Occupancy Clause',
      memo: 'Our claim on orbits of {body} lapses unless occupied. Stay between {pe} (periapsis) and {ap} (apoapsis) for {days}, uninterrupted.',
    },
    {
      from: 'Investor Relations',
      title: 'Long-Term Holding: {body}',
      memo: 'Investors want to see a long-term position in orbit of {body}. Periapsis {pe}, apoapsis {ap}, held for {days}. Do not trade out of it.',
    },
  ],
  delivery: [
    {
      from: 'Facilities Management',
      title: '{body} Site Delivery {n}',
      memo: 'Facilities needs at least {mass} delivered to the surface of {body}, in one vessel, landed. What it is matters less than that it weighs enough.',
    },
    {
      from: 'Procurement',
      title: 'Bulk Order: {body}',
      memo: 'Procurement has committed to supplying {body} with {mass} of something. Land a vessel of at least that mass on it, and we will decide what it was later.',
    },
    {
      from: 'Catering',
      title: 'Canteen Fit-Out, {body}',
      memo: 'Catering is opening a canteen on {body}. Land at least {mass} of vessel there; the kettle is the heaviest part.',
    },
    {
      from: 'Legal',
      title: 'Proof of Presence: {body}',
      memo: 'Legal needs at least {mass} of company property sitting on {body} to support a claim. Land it in one piece; scattered property counts for less.',
    },
    {
      from: 'Office of the Programme Director',
      title: 'Ballast Initiative: {body}',
      memo: 'The Director would like {mass} of hardware on {body}. Land a vessel at least that heavy. Do not ask about the Ballast Initiative.',
    },
  ],
  'return-orbit': [
    {
      from: 'Finance',
      title: 'Return Ticket: {body} Orbit',
      memo: 'Orbit {body}, then bring the same vessel home and recover it. Finance has been burned before by one-way tickets.',
    },
    {
      from: 'Quality Assurance',
      title: 'Round-Trip Audit, {body}',
      memo: 'QA requires one vessel to orbit {body} and return to Brindle for inspection. Arriving in pieces fails the inspection.',
    },
    {
      from: 'Human Resources',
      title: 'Business Trip: {body}',
      memo: 'A business trip to orbit of {body} and back, same vessel, recovered at home. HR reminds travellers that expenses must be filed on return.',
    },
    {
      from: 'Marketing',
      title: 'There and Back Campaign: {body}',
      memo: 'Marketing has a slogan and needs an event to match: orbit {body} and recover the same vessel at home.',
    },
  ],
  'return-land': [
    {
      from: 'The Board',
      title: '{body} Sample Return',
      memo: 'Land on {body}, then bring the same vessel home and recover it. The board would like a souvenir and will accept the vessel as one.',
    },
    {
      from: 'Risk & Compliance',
      title: 'Surface Round Trip, {body}',
      memo: 'Risk would like a landing on {body} followed by a recovery at home, same vessel. It has priced this as "unlikely" and wishes to be wrong.',
    },
    {
      from: 'Sales',
      title: '{body} Return Visit',
      memo: 'Sales promised the {body} account a site visit and a safe return. Land there and come home in the same vessel.',
    },
    {
      from: 'Human Resources',
      title: 'Field Placement: {body}',
      memo: 'A field placement on the surface of {body}, followed by a return to head office. Land, come home, be recovered: the three pillars of the placement.',
    },
  ],
  drill: [
    {
      from: 'Legal',
      title: 'Precision Landing Drill {n}',
      memo: 'For insurance purposes Legal requires a demonstration: launch, climb above {alt}, and be recovered within {dist} of the launch site.',
    },
    {
      from: 'Health & Safety',
      title: 'Return-to-Site Exercise',
      memo: 'Health & Safety is running an exercise. Exceed {alt}, then come back down within {dist} of the pad. The pad is the large grey area.',
    },
    {
      from: 'Facilities Management',
      title: 'Car Park Landing Trial',
      memo: 'Facilities wants to know whether rockets can be landed near the car park. Go above {alt}; be recovered within {dist} of the launch site.',
    },
    {
      from: 'Finance',
      title: 'Recovery Cost Containment {n}',
      memo: 'Recoveries far from home are expensive. Finance asks for a flight above {alt} that comes back within {dist} of where it started.',
    },
    {
      from: 'Quality Assurance',
      title: 'Boomerang Certification',
      memo: 'QA is certifying the programme for return-to-sender operations: above {alt}, then recovered within {dist} of the launch site.',
    },
  ],
};
