/**
 * Personnel data for the crew roster (S15, Wave 4b): the founding crew every career starts with,
 * and the pools new hires are drawn from (deterministically, from the career's seed).
 *
 * All names are invented, ordinary and human. Tone: a staff directory written by HR.
 */

export interface PersonnelEntry {
  name: string;
  title: string;
  note: string;
}

/**
 * The founding flight crew, on the books from the first day of every career: enough to fly the
 * reference rocket "Intern One" (one seat) several times over, or one "Boardroom" pod (three).
 */
export const FOUNDING_CREW: PersonnelEntry[] = [
  {
    name: 'Margaret Okonjo-Bell',
    title: 'Head of Ascent Compliance',
    note: 'Has read the safety manual twice, once for pleasure. Keeps a spare pen in every pocket of the flight suit.',
  },
  {
    name: 'Desmond Arkwright',
    title: 'Senior Associate, Vertical Logistics',
    note: 'Volunteered at the first all-hands meeting. Later clarified that he had raised his hand to ask where the biscuits were.',
  },
  {
    name: 'Priya Venkataraman',
    title: 'Analyst, Orbital Outcomes',
    note: 'Top of her induction cohort. Describes free fall as "basically a very long lift ride".',
  },
  {
    name: 'Tobias Fenwick-Hale',
    title: 'Facilities Liaison (Seconded)',
    note: 'On loan from Facilities until further notice. Facilities have not asked for him back.',
  },
];

/**
 * Everyone who might have been in the founding cohort. A new programme's four founders are drawn
 * from this list by the career's seed (`newCrewState(seed)`), so careers do not all start with the
 * same people; without a seed (tests, saves from before seeds were drawn) it is `FOUNDING_CREW`.
 */
export const FOUNDING_POOL: PersonnelEntry[] = [
  ...FOUNDING_CREW,
  {
    name: 'Rosalind Achterberg',
    title: 'Principal, Upward Mobility',
    note: 'Joined from Payroll after spotting a rounding error in the moon budget. Has not been allowed back to Payroll.',
  },
  {
    name: 'Kwame Asante-Lowe',
    title: 'Lead Associate, Thrust Governance',
    note: 'Insists on a pre-flight checklist for the pre-flight checklist. It is laminated.',
  },
  {
    name: 'Beatrice Holloway',
    title: 'Coordinator, Gravitational Disengagement',
    note: 'Former netball captain. Treats every countdown as a team-building exercise.',
  },
  {
    name: 'Hamish Delacroix-Ng',
    title: 'Associate, Cabin Pressure Assurance',
    note: 'Applied by mistake while looking for the car park permit form. Passed every test anyway.',
  },
  {
    name: 'Ingrid Saltmarsh',
    title: 'Senior Analyst, Altitude Outcomes',
    note: 'Keeps a spreadsheet of every cloud she has flown through. Nobody has asked to see it.',
  },
  {
    name: 'Oluwaseun Pike',
    title: 'Head of Horizon Strategy',
    note: 'Describes the view from orbit as "on brand". Means it as the highest praise.',
  },
];

export const FIRST_NAMES = [
  'Agnes', 'Alistair', 'Amara', 'Barnaby', 'Beatrix', 'Cedric', 'Clementine', 'Dalia', 'Edmund', 'Eilidh',
  'Farhan', 'Florence', 'Gideon', 'Harriet', 'Idris', 'Imogen', 'Jasper', 'Juniper', 'Kofi', 'Lorna',
  'Malcolm', 'Marisol', 'Nikhil', 'Niamh', 'Osric', 'Philippa', 'Quentin', 'Rosalind', 'Seamus', 'Tamsin',
  'Ulrich', 'Wilhelmina', 'Yusuf', 'Zara', 'Gordon', 'Hyacinth', 'Ravi', 'Ottilie', 'Bertrand', 'Sunita',
];

export const SURNAMES = [
  'Abernethy', 'Blackwood', 'Chaudhry', 'Dunmore', 'Etherington', 'Fairweather', 'Greaves', 'Hollingsworth',
  'Ingleby', 'Jessop', 'Kettering', 'Lindqvist', 'Mabey', 'Nakamura-Price', 'Oduya', 'Pemberton', 'Quarrie',
  'Rutherford', 'Sallow', 'Thistlewood', 'Underhill', 'Varga', 'Whitlock', 'Yardley', 'Ashdown', 'Brennan',
  'Crabtree', 'Dimitriou', 'Easterby', 'Fothergill', 'Gallagher', 'Halloran', 'Mbeki-Shaw', 'Penhaligon',
];

export const JOB_TITLES = [
  'Associate, Upward Initiatives',
  'Junior Coordinator, Altitude',
  'Specialist, Trajectory Alignment',
  'Deputy Lead, Descent Outcomes',
  'Analyst, Stakeholder Ascent',
  'Officer, Atmospheric Exit',
  'Consultant, Gravity Mitigation',
  'Executive, Capsule Occupancy',
  'Assistant Manager, Lift-Off',
  'Graduate Trainee, Space',
  'Coordinator, Re-entry Experience',
  'Lead, Parachute Enablement',
  'Associate Director, Elsewhere',
  'Programme Officer, Upwardness',
  'Senior Specialist, Not Falling',
  'Manager, Orbital Synergy',
];

export const PERSONNEL_NOTES = [
  'Listed "enclosed spaces" under both strengths and weaknesses.',
  'Passed the medical with a note reading "fine, probably".',
  'Brings a packed lunch on every flight. It has never been eaten.',
  'Has asked for the pod to be fitted with a kettle. The request is with Procurement.',
  'Claims to have been born at altitude. HR has not checked.',
  'Once completed an entire expenses form without a correction.',
  'Describes the launch as "a brisk start to the day".',
  'Took the job for the view. Has asked whether the view comes with a desk.',
  'Excellent attendance record. Attends things that have been cancelled.',
  'Hums during countdowns. Ground control has learned the tune.',
  'Has strong opinions about the canteen. They are on file.',
  'Transferred from Accounts, where the numbers were "too small".',
  'Signs every message "Regards (from above)", including those sent from the ground.',
  'Keeps a laminated photo of the launch pad on the fridge at home.',
  'Not afraid of heights. Somewhat afraid of the flight surgeon.',
  'Scored highly in the aptitude test, and in the lunch quiz the same day.',
  'Responds to every briefing with "noted". It is not clear what is noted, or where.',
  'Applied by accident while trying to book a meeting room.',
];
