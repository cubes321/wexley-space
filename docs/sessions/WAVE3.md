# Wave 3 — common notes (read before your S7-S11 brief)

Milestone 1 is on `main`: build, launch, orbit, map, time warp, deorbit, land, recover. 321 tests
pass, including `tests/padToOrbit.test.ts` (an autopilot in `src/app/autopilot.ts` flies the
reference rocket to an 80 x 92 km orbit, warps 10 orbits, deorbits and lands). **That test must
stay green on your branch.** Also read `docs/sessions/WAVE1-NOTES.md`.

Wave 3 is five sessions in parallel, each in its own worktree. Ownership is strict because the
areas are close together.

## Who owns what

| Session | Owns (only these) |
|---|---|
| S7 Manoeuvre nodes | `src/scenes/map/**`, `src/render/map/**`, `src/ui/map/**`, `src/ui/hud/**`, `src/core/world.ts` (+ its test), `src/core/flight/control.ts`, `src/core/flight/rails.ts` (+ tests), `src/core/orbit/**` |
| S8 Star system | `src/data/system.ts`, `src/core/bodies/**`, `src/render/flight/planet.ts`, `sky.ts`, `arc.ts`, `strip.ts` (+ tests), `src/app/fixtures/**`, `docs/DELTAV.md` |
| S9 Landing, parts, builder | `src/core/flight/contact.ts`, `aero.ts`, `propulsion.ts`, `integrate.ts`, `constants.ts`, `testHelpers.ts` (+ tests), `src/core/vessel/**`, `src/data/parts/**`, `src/data/starterRocket*`, `src/scenes/builder/**`, `src/ui/builder/**`, `src/render/parts.ts` |
| S10 Sound and juice | `src/render/fx/**`, `src/audio/**`, `src/render/flight/vessels.ts`, `src/render/camera.ts` (+ tests) |
| S11 Tracking and persistence | `src/app/**` except `src/app/fixtures/**`, `src/scenes/flight/**`, `src/core/save/**`, `src/input/**`, `tests/**`, new `src/scenes/tracking/**`, `src/ui/tracking/**`, `src/render/tracking/**` |

Test files follow the code they sit beside, with these specifics:
`src/core/flight/flight.test.ts` and `src/core/vessel/*.test.ts` are S9's;
`src/core/world.test.ts`, `world.rails.test.ts`, `world.wave3.test.ts`, `src/ui/hud/*.test.ts`
and `src/core/orbit/*.test.ts` are S7's (S7: put new control/rails tests in new files, not in
`flight.test.ts`); `tests/**` and `src/app/*.test.ts` are S11's.

**If your change makes a test fail that you do not own:** first make sure your change is
right. If the test encodes old behaviour you changed on purpose, make the smallest possible
edit to that test (nothing else in the file), and list it in your report with the reason.
Never weaken `tests/padToOrbit.test.ts`.

**The flight scene has a plug-in seam.** `src/scenes/flight/index.tsx` (S11's) already creates
`createFlightFx(ctx)` from `src/render/fx` and `createFlightAudio(ctx)` from `src/audio` (both
S10's), adds the effect containers, forwards sim events, calls `frame(...)` each frame, applies
`fx.shake` to the scene layer, and the Esc menu mounts `FlightSettings` from
`src/audio/FlightSettings.tsx`. S10 fills in those modules and never edits the scene; S11 keeps
those calls intact when it changes the scene.

Frozen for everyone: `src/core/types.ts` (one exception: S9 may add fields inside the marked
"S9 region"), `package.json`, the lockfile, config files, `CLAUDE.md`, `docs/**` (S8 may add
`docs/DELTAV.md`). No new dependencies. If you need a change in a file you do not own, do not
make it: describe it precisely in your final report (file, what, why) and, where you can, work
behind a fallback so your part still functions without it.

## Contract additions already made for Wave 3 (in `src/core/types.ts`)

- `SasMode` gains `'node'`. Today the sim treats it as "stop turning" and the HUD labels it
  "Node". S7 implements it.
- `ManeuverNode { id, ut, prograde, radial }` and `VesselState.nodes?` (absent = none).
- `World.setManeuverNodes(vesselId, nodes)`: implemented (stores them sorted by `ut`). The only
  way UI changes nodes.
- `World.switchVessel(vesselId): boolean`: implemented. Free when the active vessel is landed
  or on rails; while it is in `flight` only a vessel in the same SOI within 2 km
  (`SWITCH_RANGE`) can be reached, and the one left behind has its throttle cut. Resets warp.
  Tests for both new methods: `src/core/world.wave3.test.ts`.
- `PartState.deploy?` (0..1 for parachutes/legs; absent = fully deployed when active) and
  `PartState.burning?` (engine produced thrust this step; absent = unknown). S9 sets them; S10
  reads them with a fallback when absent.
- `AttachNode.size?: 'S' | 'M'` (absent = 'S'), `PartDef.landingLeg?: LandingLegSpec`.
- `TerrainDef.roughness?`, `BodyDef.kind?: 'star' | 'rocky' | 'gas'`, `BodyDef.rings?`.
- `PlanetRenderer` and `SkyRenderer` constructors now receive the `StarSystem` (unused so far).

## What Wave 2 left (from the S5 and S6 reports)

World (S5):
- A vessel goes on rails by itself when above the atmosphere and terrain clearance (+100 m),
  with no thrust and SAS settled. Thrust, rotate input or staging takes it off rails. Elements
  are never re-fitted while on rails.
- `step(dt)` is split into segments that stop exactly at the next event (SOI change, atmosphere
  top, terrain clearance). When an event drops warp the step ends there, so `state.ut` may
  advance by less than `dt`.
- Warp above 4x is refused under thrust, in atmosphere, near the ground, or with debris in
  flight nearby, and is capped by altitude (100x in an 80 km orbit). A refused request emits
  `warpChanged` with the index unchanged and a reason starting `refused: `
  (`WARP_REFUSED_PREFIX` in `world.ts`).
- Dropped stages have their throttle cut. Debris is simulated only within 2 km of the active
  vessel; otherwise it goes on rails or is removed.
- Saves: `src/core/save`; quicksave/quickload F5/F9; autosave on reaching the pad. Start screen,
  Esc menu (pauses the world), revert to launch / builder, recover, flight-ended panel,
  post-flight memo: all in `src/app` (`session.ts`, `flightRecord.ts`, `ui.tsx`,
  `startScene.tsx`) and `src/scenes/flight/FlightMenus.tsx`.
- `chute-s` `maxSafeSpeed` is 400 m/s. With a lot of propellant aboard the chute opens only
  ~3.7 km up, marginal over 4 km terrain.
- Debug: `__wex.autopilot('ascend' | 'descend' | null)`, `__wex.autopilotPhase`, `__wex.session`.
- Requested and not yet done: add Esc and F5/F9 to the HUD key legend; word a refused warp as
  "held at" in the HUD event text (both are in S7's files now).

Map (S6):
- `MapCamera`, `MapRenderer`, `layoutTrajectory`, `computeMapInfo`; debug `__wexMap`.
- An SOI-entry patch is drawn around the body's position at the encounter (a "ghost"); an
  SOI-exit patch around the parent's current position.
- Bodies are drawn at sea level with no terrain. Below eccentricity 1e-4 the Ap/Pe markers are
  hidden. The impact marker on airless bodies sits at the terrain-clearance altitude.

Seen at the Milestone 1 playthrough, unconfirmed: after landing ~250 km downrange the flight view
showed the ground sloping across the screen (the horizon was not level). It may be an artefact
of driving frames from the console. S10 owns the camera: check it.

## How to finish

`npm run check` passing, work committed on your own branch (no merging, no pushing), and a
report: what you built, how you verified it, what is rough, and change requests for files you
do not own.
