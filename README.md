# Wexley Space Corporation

*Leveraging verticality since the last reorganisation.*

A 2D side-on rocket-building space programme game for the browser. You work for the Wexley Space
Corporation: build rockets from parts, launch them from the planet Brindle, reach orbit, and
explore the Halden star system, either in a sandbox or on a budget in career mode, with
contracts, science, a tech tree and a crew roster. The tone is deadpan corporate: memos,
initiatives, synergy.

It is a homage to the rocket-building genre in mechanics only. Every name, world, part and
picture is original, and all art is procedural vector graphics drawn in code.

![Vehicle Assembly](docs/screenshots/builder.jpg)

| | |
|---|---|
| ![Launch](docs/screenshots/launch.jpg) | ![Transfer to Pip on the map](docs/screenshots/map-transfer.jpg) |
| Lift-off from the pad on Brindle | Orbital planning: a transfer to the moon Pip |
| ![Landed on Pip](docs/screenshots/pip-landed.jpg) | ![Programme hub](docs/screenshots/hub.jpg) |
| Landed on Pip, Brindle in the sky | The programme hub and the Director's standing report |
| ![Flight training](docs/screenshots/training.jpg) | ![Start screen](docs/screenshots/start.jpg) |
| Flight Training: a voiced guided first flight | The start screen |

## Features

- **Vehicle Assembly**: stack and side-mount parts, symmetric pairs, staging schedule, and a live
  performance forecast (delta-v per stage, TWR, burn times).
- **Real orbital mechanics**: patched conics with spheres of influence, Kepler orbits on rails
  for time warp up to 1,000,000x, force-integrated flight at 1/60 s with drag, heating and
  terrain contact.
- **Map and manoeuvre nodes**: plan burns by dragging node handles, see predicted encounters,
  hold-node SAS, and "warp to" apoapsis, periapsis or the next burn.
- **The Halden system**: a star and a dozen worlds and moons at about 1/10 real scale, each with
  its own terrain and atmosphere (or none): from Pip, the airless moon next door, to Veil, whose
  thick air and 14 m/s² of gravity the Board describes as "character-building".
- **Landing**: sprung landing legs, slopes and tipping, parachutes, recovery.
- **Career mode**: funds and part prices, milestone and generated contracts, science, a tech tree
  and a crew roster. No bankruptcy game over and no real-time timers.
- **Tracking station**: several flights at once; switch between vessels.
- **Flight Training**: two voiced lessons, from the pad to orbit and from orbit back down.
- **Sound**: synthesised engines and staging, a mission announcer, camera shake, smoke, re-entry
  glow.
- **Saves**: autosave, quicksave and slots in the browser, with export and import to file.

## Playing

You need [Node.js](https://nodejs.org/) 22 or newer and a recent Chrome, Edge or Firefox with a
keyboard and mouse.

```sh
npm ci
npm run dev
```

Then open <http://localhost:5173>. On Windows, `Start Wexley Space.bat` does the same with a
double-click.

New to rocketry? Choose **Flight training** on the start screen.

To build a standalone copy to share (a folder with a small launcher, no Node needed to play):

```sh
npm run package
```

### Controls

| Key | Action | Key | Action |
|---|---|---|---|
| W / S | throttle up / down | Z / X | full throttle / cut engines |
| A / D | rotate | T | cycle SAS (hold, prograde, retrograde, node) |
| Space | fire the next stage | , . | time warp slower / faster |
| M | map | [ ] | switch to a nearby vessel |
| Mouse wheel | zoom | F5 / F9 | quicksave / quickload |
| Esc | menu / back | | |

On the map: drag to pan, click your orbit to plan a burn, and drag the handles to shape it.

## Development

TypeScript, Vite, PixiJS v8 (rendering), Preact with signals (UI), Vitest. No physics engine:
the simulation is custom.

```sh
npm run dev         # dev server
npm run typecheck   # tsc --noEmit
npm run lint        # eslint (enforces the headless-core rule)
npm test            # vitest
npm run build       # typecheck + production build
npm run check       # all of the above
```

```
src/
  core/      the simulation: headless, deterministic, unit-tested
  data/      star system, parts catalogue, starter rocket
  render/    Pixi drawing: parts, flight view, map view, camera
  ui/        Preact components: HUD, builder, map panels
  scenes/    builder, flight, map, hub, tracking, training
  input/     keyboard and mouse to ControlInput
  audio/     synthesised sound and voice cues
  app/       entry point, scene manager, game loop, fixtures, debug handle
tests/       whole-game scripted flights
docs/        design, contracts, backlog
```

The one hard rule: `src/core` knows nothing about rendering or the browser, and time moves only
through `world.step(dt, input)`. Every piece of physics is therefore testable in milliseconds,
and a scripted autopilot flight is an ordinary unit test.

### Opening a scene directly

```
/?scene=builder
/?scene=flight&fixture=pad           rocket on the launch pad
/?scene=flight&fixture=orbit         second stage in an 80 km orbit
/?scene=map&fixture=transfer         on a transfer to the moon Pip
/?scene=flight&fixture=pip-landed    landed on Pip
/?scene=training                     Flight Training
&paused=1                            start with the world not stepping
```

Fixture worlds never write to storage. In the browser console, `window.__wex` exposes the state,
the active vessel, `step(n)`, `loadFixture(name)` and `goTo(scene)`.

### Documentation

- [docs/DESIGN.md](docs/DESIGN.md): what the game is, the simulation model, the roadmap.
- [docs/CONTRACTS.md](docs/CONTRACTS.md): units, frames, angles, part-tree rules.
- [docs/BACKLOG.md](docs/BACKLOG.md): open items.
- [CLAUDE.md](CLAUDE.md): working rules for contributors.

## Status

Version 0.6.0. Milestone 1 (pad to orbit) and Milestone 2 (the moons and beyond) are done.
Milestone 3 (the Corporation: career mode) is built and awaiting its gate: a career played by
hand from first launch to a Pip landing and return.

## Licence

[MIT](LICENSE). The voice clips in `public/voice/` were generated with
[Kokoro TTS](https://github.com/hexgrad/kokoro) (Apache 2.0) and are covered by the same licence.
