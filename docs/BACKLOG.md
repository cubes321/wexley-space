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

## Open items (after Wave 4a)

Done in Wave 4a (S13): deployment on rails; command-part vessels never deleted as debris; legs
from old blueprints get a stage; crater/terrace fields in `TerrainDef`; World rename / remove /
release; planet and shake kept after a crash; liftoff message only with an engine burning;
touchdown speed at first contact; star placement in Halden's own SOI; sky renderer takes the
body; one warp message helper; HUD layout down to 800 x 450; warp buttons on the map; Bombast's
rings on the map; nodes draggable beyond one orbit; SAS node direction across an SOI change;
audio stays silent until a gesture and when hidden. The builder has a proper hub button (S12).
The reference rocket now lands intact under a larger starter parachute (planner, at the merge).

Still open
- `src/app/programmeOps.ts` still has its own rename / remove / release; switch it to the
  `World` methods (`removeVessel` returns the event; the app must pass it on).
- A crash seen from the map still opens the flight scene to a black sky (the planet is kept
  only once the flight scene has drawn the vessel's body).
- The flight HUD shows no funds in career mode (S15 adds a funds chip through the app overlay).
- Accepting a contract whose conditions are already met completes it at once (deliberate for
  milestones; generated contracts should count only what happens after acceptance: S16).
- Career scenes (Mission Control, Research, Staff) do not step the world; time stands still.
- A flight resumed from the tracking station has no launch record for its memo.
- Balance: the economy is generous until the Pip contracts. A balance pass follows Wave 4b.
- Audio has still not been reviewed for how it sounds.
- Re-entry heat damage: wanted eventually (per-part limit, heat shield part, HUD warning).
- The player has hand-played only briefly; controls feel is lightly tested.

## After Wave 4b

Balance pass, then the Milestone 3 gate: a new career played from first launch to a Pip landing
and return on contract money, with tech unlocked by science and a named crew.
