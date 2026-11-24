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
- The post-flight memo has no science line; toasts show money amounts but not science amounts.
- Career seams to tidy: `index.ts` should call `observeCrew` and export the crew and tech
  helpers, so the app can drop `src/career/scenes/staff/crewHooks.ts`.
- Careers started before Wave 4b lose access to non-starter parts (their empty tech slice
  cannot be told from a new one).
- The crew report keys on the pod part, not on crew actually aboard.
- High rails warp can skip a science situation band between frames.
- Science and crew belong to the vessel id that keeps the original id at staging; a separated
  second pod carries nobody in the records.
- The early generated board has only five distinct slots until Pip is visited.
- The research tree needs horizontal scroll below about 1,350 px width.
- Career scenes (Mission Control, Research, Staff) do not step the world; time stands still.
- A flight resumed from the tracking station has no launch record for its memo.
- The founding four crew are the same in every career (hires vary).

Game
- `src/app/programmeOps.ts` still has its own rename / remove / release; switch it to the
  `World` methods.
- A crash seen from the map still opens the flight scene to a black sky.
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
