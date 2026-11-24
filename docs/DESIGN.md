# Wexley Space Corporation — design

## What it is

A space-programme game. You work for the Wexley Space Corporation: build rockets from parts,
launch them from the planet Brindle, reach orbit, and explore the Halden star system.

It is a homage to the rocket-building genre **in mechanics only**. Every name, world, character,
part and visual is original (see rule 3 in `CLAUDE.md`).

| Decision | Choice |
|---|---|
| Dimensions | 2D side-on; all flight happens in one orbital plane |
| Platform | Browser. TypeScript, Vite, PixiJS v8 (rendering), Preact + signals (UI overlay), Vitest |
| Physics | Custom. No physics engine. Rockets are single rigid bodies (no joint flex) |
| Game loop | Sandbox first (all parts unlocked). Career mode comes later, on top |
| Setting | Original star system at roughly 1/10 real scale, so reaching orbit takes minutes |
| Tone | Playful, deadpan corporate. Human employees, memos, initiatives |
| Art | Procedural vector art drawn in code from part data: flat colours, dark outlines. No image assets in Milestone 1 |

## Architecture

```
src/
  core/        the simulation: headless, deterministic, unit-tested
    types.ts     shared contracts
    math/        vectors, seeded RNG, root finding
    bodies/      body rotation, terrain, atmosphere
    orbit/       Kepler orbits, SOI transitions, trajectory prediction
    vessel/      part tree, mass properties, staging, splitting
    flight/      forces, integrator, collision
    world.ts     the World: vessels, time, flight<->rails, warp
    save/        versioned saves
  data/        star system, parts catalogue, starter rocket
  render/      Pixi drawing: parts, flight view, map view, camera
  ui/          Preact components: HUD, builder panels, map panels
  scenes/      builder, flight, map (each exports createScene())
  input/       keyboard/mouse -> ControlInput
  app/         entry point, scene manager, game loop, fixtures, debug handle
tests/         whole-game scripted flights
```

The one hard rule: `src/core` knows nothing about rendering or the browser and advances only via
`world.step(dt, input)`. That makes every piece of physics testable in milliseconds with no
browser, and makes a scripted autopilot flight a normal unit test.

## Simulation model

- **Patched conics.** A vessel feels only the gravity of the body whose sphere of influence
  (SOI) it is in. SOI radius = `a * (mu_body / mu_parent)^0.4`. Crossing an SOI boundary
  re-expresses the vessel's state in the new body's frame.
- **Bodies** sit permanently on Kepler orbits; their position is a closed-form function of time.
  They rotate; ground and air co-rotate.
- **Vessel situations**
  - `landed`: fixed to the rotating surface.
  - `flight`: force-integrated at a fixed 1/60 s step: gravity, thrust, drag, torque, terrain
    contact. Physics warp 1-4x runs more steps.
  - `rails`: a Kepler orbit propagated analytically; this is what allows 10x-100,000x time warp.
    Allowed only with zero throttle, above the atmosphere, and above the terrain-clearance
    altitude (max terrain height + margin; this protects airless bodies).
  - Warp drops automatically before an SOI change, atmosphere entry, descent below the clearance
    altitude, or a manoeuvre node.
  - Vessels the player is not flying are `landed` or on `rails`. One whose orbit dips into
    atmosphere or below the clearance altitude while unattended is removed.
- **2D orbits.** Elements `{a, e, argPe, meanAnomalyAtEpoch, epoch, dir}`; `dir` is +1 for
  counter-clockwise. Elliptic and hyperbolic both supported.
- **Atmosphere.** Exponential density with a scale height and a hard top. Drag
  `0.5 * rho * v^2 * CdA` per part, applied at the part's position (so fins at the back give
  stability). Engines lose thrust and Isp with ambient pressure.
- **Propulsion.** `mdot = thrustVac / (ispVac * g0)`. Two propellants: `liquid`, `solid`.
- **Staging, decouplers, fuel flow, damage:** see the part-tree rules in `docs/CONTRACTS.md`.
- **Control.** Reaction wheels and engine gimbal give torque. SAS can hold attitude, or track
  prograde / retrograde.

## The Halden system

Starting values. `mu = g * r^2`; SOI derived. Milestone 1 ships Halden, Brindle and Pip
(`src/data/system.ts`); the rest arrive in Wave 3 and are tuned then.

| Body | Parent | Orbit radius | Radius | Surface g | Atmosphere |
|---|---|---|---|---|---|
| Halden (star) | - | - | 250,000 km | - | - (mu 1.2e18) |
| Cinder | Halden | 5.5 Gm | 240 km | 2.6 | none |
| Veil | Halden | 9.8 Gm | 680 km | 14 | thick, 90 km |
| **Brindle (home)** | Halden | 14 Gm | 640 km | 9.81 | 64 km, 1 atm |
| Pip (moon) | Brindle | 11,000 km | 190 km | 1.5 | none |
| Morrow (moon) | Brindle | 42,000 km | 70 km | 0.5 | none |
| Ochre | Halden | 21 Gm | 330 km | 3.1 | thin, 45 km |
| Bombast (gas giant) | Halden | 62 Gm | 5,800 km | 8.5 | deep, no surface |
| Hush | Halden | 95 Gm, e 0.22 | 200 km | 1.6 | none |

Low Brindle orbit: about 80 km up, 2.36 km/s, costing roughly 3.2-3.6 km/s from the pad.
Brindle turns once every 6 hours (about 186 m/s at the equator, counter-clockwise), so launching
counter-clockwise ("east") is cheaper.

## The reference rocket

"Intern One" (`src/data/starterRocket.ts`): pod + parachute, one tank and engine as the second
stage, a decoupler, three tanks, an engine and two fins as the first stage. 11,240 kg on the pad,
4.79 km/s vacuum delta-v, liftoff thrust-to-weight 1.53. Stages: 0 first engine; 1 decoupler +
second engine; 2 parachute. Every session tests against it and the flagship scripted flight must
take it to orbit and back.

## Controls

`W` throttle up, `S` throttle down, `Z` full, `X` cut, `A`/`D` rotate
counter-clockwise/clockwise, `T` cycle SAS, `Space` stage, `,` `.` time warp, `M` map, mouse
wheel zoom, `[` `]` switch to a nearby vessel, `F5`/`F9` quicksave/quickload, `Esc` menu/back. Ctrl/Alt combinations are left to the browser.

## Roadmap

### Session 0 — foundation (done)
Repo, toolchain, contracts, app shell, input, fixtures, debug handle, seed data, the shared
"real" modules (terrain/rotation, atmosphere, mass properties, attachment rule), placeholder
scenes, and these docs.

### Wave 1 — four parallel sessions (done, merged; see `docs/sessions/WAVE1-NOTES.md`)
S1 orbital mechanics, S2 vessel and flight physics, S3 flight view and HUD, S4 rocket builder.
Briefs: `docs/sessions/S1.md` ... `S4.md`.

### Wave 2 — Milestone 1 "Pad to orbit" (done, merged)
Verified on the merged code: 321 tests including `tests/padToOrbit.test.ts`, and a browser
playthrough (autopilot-flown via `__wex.autopilot`): build, launch, 80 x 92 km orbit, map,
10 orbits at high warp with unchanged apsides, deorbit, parachute landing, recovery memo.
S5 world integration (rails, warp, SOI, saves, scene flow), S6 map view.
Gate: in the browser, build a two-stage rocket, launch, reach orbit, check the map, warp,
deorbit and land under parachute; and the scripted-flight test does the same headlessly.

### Wave 3 — Milestone 2 "To the moons and beyond" (done, merged; open items in `docs/BACKLOG.md`)
- S7 Manoeuvre nodes: place and drag nodes on the map, predicted post-burn patches, burn timer,
  hold-node SAS.
- S8 Full star system: every body in the table, tuned; per-body terrain and atmosphere looks.
- S9 Landing and surface: landing legs, slopes and tipping, surface situations, plaques.
- S10 Sound and juice: synthesised WebAudio engines and staging, camera shake, smoke,
  explosions, re-entry glow.
- S11 Tracking and persistence: several flights at once, tracking station, switch vessel,
  autosave slots.

### Wave 4 — Milestone 3 "The Corporation" (career)
Design and session split: `docs/sessions/WAVE4.md`. Career is a second mode beside sandbox:
funds and part prices, milestone then generated contracts, science and a tech tree, a crew
roster, all in deadpan corporate voice; no bankruptcy game-over and no real-time timers.
- Wave 4a (done, merged): S12 career foundation (model, money, milestone contracts, Mission Control, builder
  prices, seams for 4b) and S13 backlog and polish, in parallel.
- Wave 4b (done, merged): tech tree and science; crew and guided first missions; generated
  contracts; a first balance pass. The Milestone 3 gate (a career played from first launch
  to a Pip landing and return) is still to be met by hand. State: `docs/BACKLOG.md`.

### Flight Training (done)
A guided first flight outside career and sandbox: "Flight training" on the start screen (or
`/?scene=training`) puts Intern One on the pad of a test world, never saved, and a card plus a
training officer's voice (Kokoro `bf_emma`, distinct from the announcer) talk the player through
SAS, throttle, staging, the lean east, the gravity turn, cutting at 80 km, coasting with warp
and the circularising burn, with corrections when things go wrong. Lesson 2, "Coming home"
("Training: coming home", the button at the end of lesson 1, or `/?scene=training&lesson=2`),
starts from the 80 km orbit fixture: SAS retrograde, the deorbit burn (cut below 30 km; anything
from +50 to -300 km is proven to land), warp to the air, re-entry with up to 4x warp, then the
parachute. [Space] is locked while it would open a parachute faster than 95% of its safe speed,
and warp stops 12 km above the ground so the parachute moment is met at 1x. Code:
`src/app/training/` (pure steps and their facts, the card), `src/audio/guide.ts` (the voice),
`public/voice/training/` (script and clips; `scripts/render-voice.py` re-renders them),
`tests/trainingFlight.test.ts` (scripted students fly it by the card).

### Later, unscheduled
Docking and stations, re-entry heating, rovers, communications range, data-driven mod parts,
desktop packaging.

## How sessions work

- One branch (worktree) per session. Touch only the files you own (`docs/CONTRACTS.md`).
- Finish with `npm run check` passing and your work committed on your branch.
- End with a short report: what you built, how you verified it, anything you could not finish,
  and any contract change or dependency you need (do not make those changes yourself).
- All of a wave is merged, and `npm run check` rerun on the result, before the next wave starts.
