# Wexley Space Corporation

A 2D side-on rocket-building space programme game for the browser. Build rockets from parts,
launch them, reach orbit, explore the Halden star system. TypeScript, Vite, PixiJS v8, Preact.

Read these before doing anything:

- `docs/DESIGN.md` — what the game is, the simulation model, the roadmap.
- `docs/CONTRACTS.md` — conventions (units, frames, angles, part-tree rules) and who owns which files.
- `docs/sessions/S<n>.md` — your brief, if you were started as a numbered build session.

## Commands

```
npm run dev         # dev server (Vite). In a parallel session use your own launch config, below.
npm run typecheck   # tsc --noEmit
npm run lint        # eslint (enforces the headless-core rule)
npm test            # vitest run
npm run build       # typecheck + production build
npm run check       # all of the above; must pass before you finish
```

Run `npm ci` first in a fresh worktree (the lockfile is frozen; do not use `npm install <pkg>`).

## Rules

1. **The simulation core is headless and deterministic.** `src/core/**` imports nothing from
   Pixi, Preact, the DOM, or `src/render|ui|scenes|app|input`. No `Math.random`, no `Date.now`.
   Time only moves through `world.step(dt, input)`. ESLint enforces this.
2. **Rendering and UI never mutate the world.** They read `ctx.world.state` and the player's
   intent travels as `ControlInput`. (Debug tools and fixtures are the exception.)
3. **Originality.** This is a homage to the rocket-building genre in mechanics only. Every name,
   world, character, part and visual is original. Never use names, bodies, characters, part
   names, UI layouts or art from Kerbal Space Program or any other game. No small green crew.
   Tone: deadpan corporate (memos, initiatives, synergy), human employees.
4. **Stay in your files.** Parallel sessions own disjoint folders (see `docs/CONTRACTS.md`).
   Frozen during a wave: `src/core/types.ts`, `package.json`, `package-lock.json`, config files,
   and everything listed as Session 0's. Need a change there? Put the request in your final
   report instead; do not make it.
5. **No new dependencies** during a wave. Everything is already installed.
6. **Tests live next to the code** (`foo.test.ts` beside `foo.ts`). `tests/` is for
   whole-game scripted flights.
7. Do not merge, rebase onto, or push other branches. Commit to your own branch only.

## Things that will bite you

- **Screen y is down, sim y is up.** Renderers negate y. Pixi rotation is clockwise-positive, sim
  angles are counter-clockwise-positive: `container.rotation = -angle`.
- **Floating origin.** Never give Pixi raw world coordinates (they reach 1e10 m and float32
  breaks beyond a few km). Compute `(worldPos - cameraPos) * pixelsPerMetre` in JS numbers
  (doubles), then set positions.
- **Vessel frame.** `vessel.pos` is the centre of mass. A part-local point `p` is at
  `vessel.pos + rotate(p - com, vessel.angle)` where `com` comes from `vesselMassProps`.
  The centre of mass moves as propellant burns, so do not cache it across frames.
- **Pixi v8 API**, not v7: `await app.init({...})`, `app.canvas`, `g.rect(...).fill(...)`,
  `g.stroke({ width, color })`, `new Text({ text, style })`.
- **Scene UI mount.** `mount.ui` covers the screen with `pointer-events: none` so clicks reach
  the canvas. Give each panel `pointer-events: auto`. In `exit()` call `render(null, mount.ui)`
  to unmount your Preact tree and unsubscribe every listener you added.
- **Preact**, not React: `import { render } from 'preact'`, hooks from `preact/hooks`,
  state via `@preact/signals`. JSX files are `.tsx`.

## Checking your work in the browser

Open a scene directly in a known state:

```
/?scene=builder
/?scene=flight&fixture=pad        rocket on the launch pad
/?scene=flight&fixture=orbit      second stage in an 80 km circular orbit
/?scene=map&fixture=transfer      second stage on a transfer to the moon Pip
&paused=1                         start with the world not stepping
/?scene=flight&fixture=<body>-orbit   low orbit of any body (pip-orbit, bombast-orbit, ...)
/?scene=flight&fixture=pip-landed     also ochre-landed, veil-landed
/?scene=hub   /?scene=tracking        resume the saved programme at the hub / tracking station
/?scene=training                      Flight Training (guided first flight; a test world, never saved)
/?scene=training&lesson=2             its second lesson: from orbit back down by parachute
```

Fixture worlds never write to storage. The default URL opens the start screen.

`window.__wex` in the console: `.state`, `.vessel` (active), `.scene`, `.step(n)`,
`.loadFixture(name)`, `.goTo(scene)`, `.pause(true|false)`, `.ctx`.

Two traps when checking in the built-in browser:

- **A hidden browser pane barely animates** (requestAnimationFrame is throttled), so real key
  presses seem to do nothing. Drive it from the console instead: dispatch
  `new KeyboardEvent('keydown', { code: 'KeyZ' })` on `window`, wait ~60 ms, then force a frame
  with `__wex.ctx.app.ticker.update(performance.now())`.
- **If the page seems to run old code** (for example "x is not a function" for something you
  just added), the dev server is serving a stale module: stop and restart it, then reload.

Dev-server launch configs are in `.claude/launch.json`. Parallel sessions must use their own so
they do not view each other's code: `wexley-s<n>` on port 5180 + n (for example `wexley-s7` on 5187, `wexley-s11` on 5191). The default `wexley-dev` is port 5173.
