# Wave 4b — career depth (read before your S14-S16 brief)

Wave 4a is merged on `main` (658 tests pass). Career mode exists and is playable: Career or
Sandbox at new programme, funds, a price for every part, launch charge and recovery refund, a
15-rung milestone contract ladder, Mission Control, builder prices and budget, toasts and memo
money lines. Verified in the browser at the merge: start a career (45,000), sign four contracts
(55,000), launch Intern One (35,100), reach orbit and have all four pay (75,100), deorbit and
land with every part intact. Also read `docs/sessions/WAVE4.md` (the career design) and
`docs/BACKLOG.md`.

The career model lives in `src/career` and is **headless and deterministic** like the core
(ESLint now enforces it for everything except `src/career/scenes`). Tech, science and crew ship
as minimal versions behind final signatures; this wave replaces them and adds generated
contracts.

## Who owns what (three sessions in parallel)

| Session | Owns (only these) |
|---|---|
| S14 Tech tree and science | `src/career/tech.ts`, `src/career/science.ts` (+ their tests), new files `src/career/data/tech*.ts` and `src/career/data/science*.ts`, `src/career/data/prices.ts` (add prices for new parts only; do not retune existing prices), `src/career/scenes/research/**`, `src/data/parts/**` (new instrument parts) |
| S15 Crew and guided first missions | `src/career/crew.ts` (+ test), new `src/career/data/crew*.ts`, new `src/career/portraits/**`, new `src/career/tutorial/**`, `src/career/scenes/staff/**`, `src/app/**` except `src/app/fixtures/**`, `tests/**` |
| S16 Generated contracts | `src/career/contracts.ts` (+ test), `src/career/data/milestones.ts`, new `src/career/data/generated*.ts`, `src/career/scenes/missions/**` |

Frozen for everyone: `src/career/index.ts`, `types.ts`, `economy.ts`, `port.ts`, `memo.ts`,
`scenes/common.tsx`; all of `src/core`; the builder; the flight, map and tracking scenes; the
HUD; `package.json`, the lockfile, config files, `CLAUDE.md`, `docs/**`. No new dependencies.

Each module defines its own slice of `CareerState` in its own file, so you can extend your
slice freely (repair old saves in your `read...State`). If you truly need a change in a frozen
file (a new hook in `index.ts`, a new method on `CareerPort`), do not make it: work behind what
exists and describe the change precisely in your report.

**Balance is not part of this wave.** Do not change starting funds, existing part prices,
recovery bands or milestone rewards. A balance pass follows once all three pieces are in.

**Tests you do not own.** `tests/career.test.ts`, `tests/padToOrbit.test.ts` and
`tests/programme.test.ts` must stay green. A new career must still be able to launch the
reference rocket "Intern One" on day one (so: its parts unlocked from the start, crew available
from the start). If your rule legitimately changes a number another test asserts, make the
smallest possible edit and list it in your report.

**Tone.** Deadpan corporate memos, original names, human employees. Nothing from real space
agencies or other games (rule 3 in `CLAUDE.md`).

## How to finish

`npm run check` passing, work committed on your own branch (no merging, no pushing), and a
report: what you built, how you verified it, what is rough, change requests for files you do
not own, and the numbers you chose (so the balance pass can tune them). Launch configs:
`wexley-s14` (port 5194), `wexley-s15` (5195), `wexley-s16` (5196). Career deep links:
`?scene=hub|missions|research|staff`; debug handle `__wex.career`, `__wex.session`.

## The seams S12 left (its own words)

The rules for every 4b session:

- **Calling the career.** The app calls the career only through `src/career/index.ts`. Do not
  call module internals from `src/app`.
- **Your slice.** Each module owns one slice of `CareerState` and its own `new…State()` and
  `read…State(raw)`. `readCareer` repairs a missing slice with defaults, so new fields need no
  version bump.
- **Player actions from a scene.** Use
  `ctx.session.careerAction((career, ut) => fn(career, …, ut), 'autosave reason')`. It toasts the
  returned `notices` and autosaves.
- **Money and science.** Move them only with `transact(career, { ut, kind, funds, science, text, vesselId? })`
  from `economy.ts`, so the ledger and the memo see the movement.
- **Determinism.** Time is the `ut` passed in. Use `counters.seed` for anything random (and
  advance it). Mint ids from `counters` (`contractSeq`; add your own counter if needed).

### Tech: `src/career/tech.ts` (owner: tech and science)

- **Signatures:**
  - `TECH_TREE: TechNode[]`, with `TechNode { id, name, description, cost, requires: string[], parts: string[] }`
  - `newTechState(): TechState`
  - `readTechState(raw): TechState`
  - `isPartUnlocked(career, defId): boolean`
  - `lockedReason(career, defId, ctx): string | null`
  - `availableTech(career): TechNode[]`
  - `buyTech(career, techId, ut): CareerResult`
- **Today:** every part is unlocked, the tree is empty, and `buyTech` refuses.
- **State:** `career.tech` (`{ unlocked: string[] }`).
- **UI folder:** `src/career/scenes/research/` (scene `'research'`, hub door 5).
- **What the app already calls:**
  - Builder palette: padlock and refusal via `ctx.career.lockedReason`.
  - `checkLaunch` refuses a rocket containing a locked part.
  - `bridgeIfBroke` counts only unlocked parts for the cheapest useful rocket.
  - Research placeholder: `TECH_TREE.length`, `availableTech`.
- **To do in 4b:** put tree data in `src/career/data/`, unlock a small starting set in
  `newTechState`, and spend science through `transact` (kind `'tech'`).

### Science: `src/career/science.ts` (owner: tech and science)

- **Signatures:**
  - `newScienceState()`
  - `readScienceState(raw)`
  - `observeScience(career, state, events, ctx): CareerNotice[]`
  - `recoverScience(career, vessel, ut, ctx): CareerNotice[]`
  - `loseScience(career, vesselId, ut): CareerNotice[]`
- **Today:** returns nothing; `career.science` stays 0.
- **State:** `career.scienceData` (`{ log: ScienceRecord[] }`; `ScienceRecord { key, ut, points, vesselId? }`).
  Data held aboard can be stored here keyed by vessel id. The points balance is
  `career.science`, changed only by `transact`.
- **UI folder:** shared with Research (`src/career/scenes/research/`).
- **What the app already calls:**
  - `observeScience`: every frame the world steps (`career.observe`), with the sim events since
    the last frame.
  - `recoverScience`: on recovery, while the vessel is still in the world.
  - `loseScience`: on `vesselRemoved` and on terminate.
  - The hub header and door 5 show `career.science`.
- **Instrument parts** need `src/data/parts` entries (data owner) and prices in
  `src/career/data/prices.ts`.

### Crew: `src/career/crew.ts` (owner: crew and tutorial)

- **Signatures:**
  - `newCrewState()`
  - `readCrewState(raw)`
  - `crewForLaunch(career, blueprint, ctx): string | null`
  - `assignCrew(career, vessel, ut, ctx): CareerNotice[]`
  - `crewRecovered(career, vessel, ut): CareerNotice[]`
  - `crewLost(career, vesselId, ut): CareerNotice[]`
  - `hireCrew(career, ut): CareerResult`
  - `crewSummary(career): string`
- **Today:** an unlimited anonymous crew; `hireCrew` refuses.
- **State:** `career.crew` (`{ roster: CrewMember[] }`; `CrewMember { id, name, status, vesselId? }`).
  Extend `CrewMember` freely and repair it in `readCrewState`.
- **UI folder:** `src/career/scenes/staff/` (scene `'staff'`, hub door 6).
- **What the app already calls:**
  - `crewForLaunch`: via `checkLaunch`. The builder shows its reason and disables Launch;
    `session.launchRocket` refuses.
  - `assignCrew`: right after `spawnOnPad`, so the vessel id exists.
  - `crewRecovered`: on recovery, before removal.
  - `crewLost`: on `vesselRemoved` and on terminate.
  - `crewSummary`: on hub door 6 and the Staff placeholder.
- **Note:** the scripted flights launch Intern One (a crewed pod). A 4b rule that refuses launches
  without crew must leave a new career able to launch it (start with a roster), or update
  `tests/career.test.ts`.

### Generated contracts: `src/career/contracts.ts` (owner: generated contracts and balance)

- **What exists:**
  - `ContractDef { id, kind: 'milestone'|'generated', title, memo, from, advance, reward, science?, penalty?, deadline?, conditions, sequence?, requires? }`.
  - Conditions: `altitude`, `space`, `orbit`, `soi`, `landed`, `recovered`, checked by `meets()`
    and described by `describeCondition()`.
  - Deadlines (game seconds after acceptance) fail with `penalty`. Declined, failed and abandoned
    contracts come back after `REOFFER_DELAY` (6 h of game time).
- **To add generated contracts:** push `ContractEntry` items (`kind: 'generated'`, ids from
  `counters.contractSeq`, terms copied into `def`) from a generator called in `refreshOffers`. A
  new condition kind needs a case in `meets()` and in `describeCondition()`.
- **UI:** Mission Control already lists every entry by status, whatever its kind.
- **Balance numbers** (in `economy.ts`, `data/prices.ts`, `data/milestones.ts`):
  - `STARTING_FUNDS`
  - `RECOVERY_BANDS`
  - `PROPELLANT_PRICE`
  - bridging target `bridgingTarget()`

## Starting balance numbers (from S12)

- **Starting funds:** §45,000.
- **Intern One:** §19,900 on the pad: pod 5,000, parachute 900, four S-2000 tanks at 800 + 700
  propellant, two Synergy 200 at 3,500, decoupler 500, two fins at 250.
- **Propellant:** liquid §0.35/kg, solid §0.25/kg. Hardware prices are in `src/career/data/prices.ts`;
  they range from §250 (fin) to §16,000 (WX-3 pod).
- **Recovery:** hardware plus remaining propellant, times a distance band:
  - within 2 km: 95%
  - within 25 km: 90%
  - within 150 km: 80%
  - within 600 km: 65%
  - within 1,500 km: 50%
  - beyond: 35%
- **Bridging allocation:** when funds plus the refund value of anything landed on the home world
  fall below the cheapest useful rocket (probe + lander engine + S-400 tank = §5,690), with
  nothing being flown, funds are topped up to §20,000.
- **Milestones** (advance / reward, credits). Open from day one: first four.

  | Contract | Requires | Advance | Reward |
  |---|---|---|---|
  | 2,500 m | — | 1,000 | 4,000 |
  | 10 km | — | 1,500 | 6,000 |
  | Space | — | 2,500 | 10,000 |
  | Orbit | — | 5,000 | 20,000 |
  | Return (orbit then recover, same vessel) | Orbit | 4,000 | 16,000 |
  | Pip SOI | Orbit | 8,000 | 30,000 |
  | Pip orbit | Pip SOI | 10,000 | 40,000 |
  | Pip landing | Pip orbit | 15,000 | 60,000 |
  | Pip round trip | Pip landing | 20,000 | 80,000 |
  | Morrow SOI | Pip SOI | 8,000 | 35,000 |
  | Morrow landing | Morrow SOI | 15,000 | 70,000 |
  | Escape Brindle | Pip orbit | 10,000 | 45,000 |
  | Ochre SOI | Escape | 20,000 | 90,000 |
  | Veil SOI | Escape | 20,000 | 90,000 |
  | Ochre landing | Ochre SOI | 40,000 | 180,000 |

  The whole ladder pays §956,000.
- **How far that gets a player:**
  - **First flight.** A new player can afford two Intern Ones before signing anything.
  - **Signing and reaching orbit.** Signing the first four and reaching orbit once leaves about
    §75,000.
  - **Coming home.** "Return on Investment" plus the refund brings it to roughly §95,000–110,000,
    depending on where the pod lands. In the browser run it was §97,165 after a far-side landing.
    That is five more Intern Ones, or a heavier Pip-capable rocket with change.
  - **Failure.** A string of crashes ends in the bridging allocation, never a game over.
  - **Tightness.** No real pressure until the Pip rungs. Wave 4b's balance pass may want lower
    starting funds or smaller early rewards once tech gates the parts.
