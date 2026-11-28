# Backlog after Wave 3 (Milestone 2)

State of `main`: 579 tests pass. Verified in the browser at the Wave 3 merge (frames driven from
the console, not hand-flown): a manoeuvre node planned from an 80 km Brindle orbit, flown with
SAS "node" (resulting orbit within 1% of plan, node removed, SAS back to hold), warp to a Pip
sphere-of-influence entry 4.7 h later with Brindle visible in the sky; the ringed gas giant;
a vessel landed on Pip; start screen -> Continue (a Wave 2 save migrated) -> tracking station.

Not yet verified by anyone: hand-flown keyboard play; a landing on Pip flown in the browser
(only the headless closed-loop test); what the synthesised audio sounds like.

## Player feedback (first hand-played session) and what was done

- "A time speedup is needed": any orbit may now warp at up to 10,000x (was 100x in low orbit),
  100,000x needs a quarter of a body radius of height, and a new 1,000,000x rate needs two radii.
  The flight HUD has on-screen slower/faster buttons beside the warp readout.
- "Move the map around without clicking a spacecraft": drag anywhere on the map to pan; focusing
  a body or vessel (double-click, Tab, the list) recentres. A click on the trajectory still adds
  a node.
- "Skin temperature and Q monitor": the flight HUD shows dynamic pressure and an estimated nose
  skin temperature while in an atmosphere (`src/core/flight/aerothermal.ts`). Display only:
  heat does not damage anything yet. A heating/damage model would build on the same function.
- **Decided: re-entry heat damage is wanted eventually, not now.** When scheduled it needs a
  per-part temperature limit, a heat-shield part, and a warning on the HUD before parts fail.

## Backlog cleanup (2026-11-28)

Branch `backlog-cleanup`: 847 tests pass. Browser checks were synthetic (driven from the console
on a spare dev-server port with empty storage, cleared afterwards): a vessel removed while the map
was up, then the flight view, shows the sky and ground where it was last seen; time runs at 1x in
Mission Control, and warp set at the hub is reset on entering; the Research tree fits at 1280 px
(at 1024 it scrolls 28 px); injected toasts show their science amounts. Not observed: the
Mission Control countdowns redrawing (unit-tested only), or any of it hand-played.

What was done, and the choices made (all open to change):

- **Science in the memo and toasts.** The post-flight memo has a "Science filed" line (readings and
  contract science credited to that vessel); toasts show a science amount beside the money.
  Contract rewards now record the vessel that met the last condition.
- **Career seams.** `index.observe` follows crew trails; `index` exports `standDown`,
  `vesselSplit`, `seatsNeeded`, `crewAboard`, `TECH_TREE`, `ownsTech`, `techForPart`,
  `formatScience`. `crewHooks.ts` is gone. `programmeOps.ts` keeps only read-only questions; the
  session uses `World.releaseActiveVessel / renameVessel / removeVessel`.
- **Wave 4a careers** (an empty crew roster in the save, or none) are read with every tech node
  approved: they flew with every part. The same rule also gives the whole tree to any career
  save whose crew slice is missing or damaged beyond reading.
- **Crew report** needs crew aboard by the roster, not just a pod part.
- **High warp** no longer skips a science band: science keeps the time of its last look
  (`scienceData.lastUt`), and a vessel on rails is credited with the other band when an apsis on
  that side of the line was passed between the two looks (or the whole orbit was), or when it
  entered the sphere of influence in that frame (it came in through high space). A burn that
  merely puts an apsis across the line credits nothing.
- **Staging.** Crew remember their seat (`seatPartId`); a pod staged away takes its own crew and
  a copy of the flight's trail, handled in event order so a pod lost in the same frame loses only
  its own crew. Data aboard moves with the command part; with command parts on both halves it
  stays with the original vessel.
- **Early board.** Brindle orbit, station-keeping and drill contracts come in low and high
  variants with their own keys, so before Pip there are eight kinds of work for five places. The
  no-duplicate rule and the cap are unchanged; a contract saved with an old key blocks both
  variants.
- **Career scenes keep time running** (Mission Control, Research, Staff), as the hub does, and
  redraw twice a second while it moves. They have no warp readout, so they run at 1x: warp set
  at the hub is reset on entering (`Scene.timeWarp: false`, `session.resetWarp`) and the warp
  keys are held back there.
- **Resumed flights.** Leaving a flight for the hub with the vessel safe, or launching another
  rocket while it is still in the world, shelves its record (saved with the programme); flying it
  again from the tracking station, or recovering it from there, picks the record back up (its
  number and highlights), and its memo counts only ledger entries about that vessel. A debug
  world clears the shelf.
- **Founders differ by career.** Four founders are drawn by the career's seed from a pool of ten
  (`FOUNDING_POOL`); the app seeds each new programme from the clock, which also varies hires and
  generated contracts. `newCareer()` without a seed is still the reference career.
- **Research tree** scales down to fit its panel (to 70%), and the detail column narrows below
  1,200 px: the whole tree fits from about 1,050 px wide.
- **Map crash.** The flight record keeps where its vessel was last seen (body, surface angle,
  altitude); the flight view opened after a loss looks there instead of at a black sky.

## State after Wave 4b (career mode complete, first balance pass)

`main`: 778 tests pass. Verified in the browser at the merge (frames driven from the console,
autopilot flying): a new career starts with 40,000 and a named crew of four; signing the first
four contracts gives 50,000; launching Intern One with a chosen crew member charges 19,900;
reaching orbit completes all four contracts (70,100) and brings generated offers onto the
board; a crew report is logged in flight; deorbit, parachute landing and recovery pay the
refund (73,755), bank 10 science, return the crew and show the flight-review memo; the 10
science buys the first tech node, which unlocks its part. No console errors.

**Milestone 3 gate not yet met:** nobody has played a career from first launch to a Pip
landing and return. That needs a human (or a much longer scripted run).

### Balance numbers as they stand (planner's first pass; all are open to change)

- Starting funds 40,000 (was 45,000). Kept the rule that a new career can afford two Intern
  Ones (19,900 each) before signing anything.
- Late tech nodes: Big Picture Thinking 180 (was 120), Firm Footing 260 (was 180), Executive
  Seating 350 (was 250). Reason: one Pip landing with every instrument pays about 405 science,
  which bought nearly half the old 1,015-point tree. The tree now totals 1,255.
- Unchanged: part prices, recovery bands (35-95% by distance from the pad), milestone rewards
  (ladder total 956,000), generated contracts at about 45% of an equivalent milestone, science
  values (orbit and home with a thermometer: 30), hire price 3,000 rising by 1,000.
- Observed: one orbital flight with the first four contracts leaves about 74,000. Money is
  still not tight early; science is the real gate (the parts for a Pip landing cost about 145
  to 265 science, against roughly 105 available on Brindle and 80-190 more from Pip and Morrow
  flybys).

### Open items

Career
- The Milestone 3 gate (a career from first launch to a Pip landing and return) still needs a
  human playthrough.
- Whole-sphere-of-influence transits inside one rails frame are still not seen by science (a
  flyby at 1,000,000x passing a moon between two frames logs nothing there). Bands inside one
  sphere are covered (see below).
- A Wave 4a career that has already been re-saved by a 4b edition cannot be told from a new one
  (it now holds the founding crew), so it keeps only the parts it has bought.
- Portraits are still drawn from the crew id, so `crew-1` has the same face in every career even
  though the founders' names now differ.

Game
- Audio has still not been reviewed for how it sounds.
- Re-entry heat damage: wanted eventually (per-part limit, heat shield part, HUD warning).
- The player has hand-played only briefly; controls feel is lightly tested.
- Flight Training lesson 2 ("Coming home": deorbit, re-entry, parachute) is checked by scripted
  students and driven from the console in the browser, not yet flown by a human with sound on.
  Its parachute call comes at 380 m/s (95% of the Golden Parachute's 400), measured 1.2 to 3.3 km
  above the ground and falling at 230 to 320 m/s: 4 to 9 seconds before the last safe moment
  (about 300 m up). Scripted students who react within 5 s land; at 7 s they crash. If humans
  find it tight, options: a brake burn with the leftover propellant before the parachute (the
  autopilot's `brake`), or let [Space] arm the parachute early so it opens itself when safe.
  The lesson starts from the orbit fixture, not from the player's own lesson 1 orbit.
- Lesson 1's lean east uses a limiter (no [A] past 24 degrees until SAS holds prograde) because a held
  key turns Intern One faster and faster; without it a player who lets go on hearing "let go"
  leans too far. The voice timing past the pad has been checked by scripted students and on
  the pad by ear-log in the browser, not yet by a human flying with sound on.
