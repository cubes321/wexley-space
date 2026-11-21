# Wave 4 — Milestone 3 "The Corporation" (career mode)

Milestone 2 is on `main`: manoeuvre nodes, the full Halden system, landing legs, effects and
sound, a programme hub, tracking station and programme saves; 583 tests pass. Also read
`docs/BACKLOG.md` (open items and the player's feedback so far).

## What career mode is

Sandbox stays exactly as it is. **Career is a second mode chosen when starting a programme.**
You run the Wexley Space Corporation's space division on a budget: parts cost money, the board
hands out contracts, flights earn science that unlocks better parts, and named employees fly
(and are occasionally lost to) your rockets. Tone: deadpan corporate memos throughout.

Design decisions (made by the planner; the player has not objected, so treat as settled unless
told otherwise):

- **Funds.** Every part has a price. Launching charges the rocket's cost. Recovering a vessel on
  the home world refunds part of the value of what came back (more the closer to the launch
  site). Contracts pay an advance on acceptance and the rest on completion.
- **No bankruptcy game-over.** If funds cannot cover the cheapest useful rocket, the board
  issues a grudging "bridging allocation" with a memo. The game stays playful, never stuck.
- **Contracts.** A hand-written milestone ladder first (first flight, reach space, reach orbit,
  return safely, fly past Pip, orbit Pip, land on Pip, and outward), then repeatable generated
  ones (Wave 4b). Conditions are checked from world state and sim events, deterministically.
- **Science and tech** (Wave 4b). Science points come from carrying instruments into new
  body/situation combinations and bringing the data home (or transmitting it for less). Points
  buy nodes in a tech tree; nodes unlock parts. Career starts with a small set of parts.
- **Crew** (Wave 4b). A roster of named Wexley employees with procedural portraits; pods need
  crew, probes do not; crew gain experience and can be lost.
- **No real-time timers, no energy mechanics, nothing that waits on a wall clock.** Game time
  only, and the player can always warp.
- **Heat damage** is wanted eventually but not in this wave.
- All names, memos and characters are original (rule 3 in `CLAUDE.md`).

## Shape of the wave

**Wave 4a (two sessions in parallel):**

| Session | Owns (only these) |
|---|---|
| S12 Career foundation | new `src/career/**`, `src/app/**` except `src/app/fixtures/**`, `src/core/save/**`, `src/scenes/builder/**`, `src/ui/builder/**`, `src/scenes/tracking/**`, `src/ui/tracking/**`, `src/render/tracking/**`, `tests/**` |
| S13 Backlog and polish | `src/core/**` except `src/core/save/**` (including `src/core/types.ts`, additive changes only), `src/scenes/flight/**`, `src/scenes/map/**`, `src/render/**` except `src/render/tracking/**`, `src/ui/hud/**`, `src/ui/map/**`, `src/audio/**`, `src/input/**`, `src/data/**`, `src/app/fixtures/**` |

**Wave 4b (after 4a is merged; briefs written then):** tech tree and science; crew and the
guided first missions; generated contracts and balance. S12 leaves the seams for these.

Frozen for everyone: `package.json`, the lockfile, config files, `CLAUDE.md`, `docs/**`. No new
dependencies. `src/core/types.ts` belongs to S13 this wave (additive only); S12 must not need
to change it: career types live in `src/career`.

**If your change makes a test fail that you do not own:** make sure your change is right; if
the test encodes behaviour you changed on purpose, make the smallest possible edit to that test
and list it in your report. `tests/padToOrbit.test.ts` and `tests/programme.test.ts` must stay
green and must not be weakened.

## How to finish

`npm run check` passing, work committed on your own branch (no merging, no pushing), and a
report: what you built, how you verified it, what is rough, and change requests for files you
do not own. Launch configs: `wexley-s12` (port 5192), `wexley-s13` (port 5193).
