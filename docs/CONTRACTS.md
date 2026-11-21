# Contracts and conventions

The types are in `src/core/types.ts`. This file records the conventions the types cannot
express, the shared rules, and file ownership. If two sessions disagree, this file wins; if this
file is silent, ask in your final report rather than guessing silently.

## Units and frames

- SI everywhere: metres, kilograms, seconds, newtons, radians. JS numbers (64-bit).
- Angles are counter-clockwise positive. World +y is up the screen.
- `ut` is universal time in seconds, starting at 0.
- Every body has a **non-rotating frame centred on it**. A vessel's `pos`/`vel` are in the frame
  of `vessel.parentBodyId` (the body whose sphere of influence it is in).
- A body's own `orbit` is around its `parent`. Bodies never leave their rails.
- **Surface angle** = body-fixed polar angle. **World angle** = surface angle +
  `bodyRotationAngle(body, ut)`. The air and ground co-rotate with the body:
  `surfaceVelocityAt(body, pos)`.
- **Altitude** is measured from the body's datum `radius` ("sea level"). Terrain height is
  0..`terrain.maxHeight` above the datum.

## Vessels

- `vessel.pos` / `vessel.vel` describe the **centre of mass**.
- `vessel.angle`: the nose (vessel-local +y) points along world `(-sin angle, cos angle)`
  (`noseDir(angle)` in `src/core/math/vec2.ts`). Upright at world polar angle θ means
  `angle = θ - π/2`.
- Part positions (`PartState.pos`) are in the **vessel-local frame**: +y towards the nose. For a
  freshly built vessel the root part's centre is (0,0); after a split the origin is arbitrary, so
  always work relative to the centre of mass from `vesselMassProps(parts, catalogue).com`.
- World position of a local point `p`: `vessel.pos + rotate(p - com, vessel.angle)`.
- Parts are axis-aligned rectangles `size.w` × `size.h` centred on their `pos` (no per-part
  rotation in Milestone 1).

## Part-tree rules (the builder, the estimates and the sim must all agree)

1. **Attachment** — `attachedPosition()` in `src/core/vessel/layout.ts`. Stack: child node lands
   on parent node. Radial: child's box touches the parent's left/right side, `offsetY` above the
   parent's centre. Radial parts are drawn for the left side; the right-hand copy has `flip: true`.
2. **Root** — the root part is a command part and has `parentId: null`.
3. **Staging** — stages fire in ascending order, 0 first. `vessel.nextStage` is the next to fire.
   Firing stage n activates every part with `stage === n`: engines ignite (`active = true`),
   parachutes deploy (`active = true`), decouplers fire.
4. **Decouplers** — a firing decoupler detaches **itself and everything below it in the tree**
   (its descendants) as a new vessel. The decoupler becomes that vessel's root (`parentId: null`).
   New vessel ids are `` `v${state.nextVesselSeq++}` ``. Emit `vesselSplit`.
5. **Fuel** — `fuelSourceIds()` in `src/core/vessel/massProps.ts`: a liquid engine drains every
   part reachable through parent/child links without passing through a decoupler, splitting its
   demand between them in proportion to what each holds. Solid motors burn only their own.
6. **Engines** — `engineThrust`, `engineIsp`, `engineMassFlow` in `massProps.ts`. Thrust acts
   along the nose direction from the engine part's position, deflected by gimbal.
7. **Damage** — terrain contact faster than a part's `crashTolerance` destroys that part and its
   descendants. Destroying the root part destroys the vessel (`crashed`).

## The world

- `World.step(dt, input)` is the only way time advances. `src/app/loop.ts` shows how wall-clock
  time and warp become `step` calls: `PHYSICS_DT` steps (several per tick for 2x-4x), or one
  large step per tick for rails warp (index > `MAX_PHYSICS_WARP_INDEX`).
- `world.state` is plain JSON-serialisable data and may be replaced wholesale. Do not hold
  references to vessels across frames; look them up by id.
- Situations: `landed` (rides the surface), `flight` (integrated), `rails` (analytic Kepler orbit
  in `vessel.orbit`). A vessel may go on rails only when: throttle is 0, it is above the
  atmosphere, and above `terrainClearanceAltitude(body)`.

## File ownership

**Frozen (Session 0's; do not edit during a wave):**
`package.json`, `package-lock.json`, `tsconfig.json`, `vite.config.ts`, `eslint.config.js`,
`index.html`, `.claude/launch.json`, `CLAUDE.md`, `docs/**`,
`src/core/types.ts`, `src/core/math/rng.ts`,
`src/core/bodies/surface.ts`, `src/core/bodies/atmosphere.ts`,
`src/core/vessel/massProps.ts`, `src/core/vessel/layout.ts`,
`src/data/system.ts`, `src/data/starterRocket.ts`, `src/data/starterRocket.test.ts`,
`src/app/**`, `src/input/**`, `src/ui/PlaceholderPanel.tsx`.

**Wave 1**

| Session | Owns |
|---|---|
| S1 Orbital mechanics | `src/core/orbit/**`, `src/core/math/**` (add files; keep `vec2.ts` exports working), new files in `src/core/bodies/` |
| S2 Vessel and flight physics | `src/core/flight/**`, `src/core/world.ts`, `src/core/world.test.ts`, `src/core/vessel/**` except `massProps.ts` and `layout.ts` |
| S3 Flight view and HUD | `src/scenes/flight/**`, `src/render/flight/**`, `src/render/camera.ts`, `src/ui/hud/**` |
| S4 Rocket builder | `src/scenes/builder/**`, `src/ui/builder/**`, `src/data/parts/**`, `src/render/parts.ts` |

**Wave 2**

| Session | Owns |
|---|---|
| S5 World integration | `src/core/world.ts`, `src/core/save/**`, `src/core/flight/**`, `src/scenes/flight/**`, `src/app/**`, `tests/**`; may retune numbers in `src/data/parts/**` |
| S6 Map view | `src/scenes/map/**`, `src/render/map/**`, `src/ui/map/**` |

**Wave 3**

Ownership for S7-S11 is the table in `docs/sessions/WAVE3.md` (it supersedes the Wave 1 and 2
tables above, which are history). `src/core/types.ts` stays frozen except the marked S9 region.

**Wave 4**

Ownership for Wave 4a (S12, S13) is the table in `docs/sessions/WAVE4.md`; it supersedes the
Wave 3 table. `src/core/types.ts` belongs to S13 for this wave (additive only). Career types
live in `src/career`.

## Contract change log

Record every change to `src/core/types.ts` or to a fixed function signature here, with the
reason. (Changes are applied between waves, at the merge.)

- Session 0: initial contracts.
- Wave 1 merge: no type changes. Clarification: a radial orbit (zero angular momentum) has
  `e === 1` exactly with a finite `a` of either sign; distinguish elliptic from hyperbolic by
  the sign of `a`. `placeOnSurface` moved to `src/core/vessel/surfacePlacement.ts` (still
  re-exported from `world.ts`).
- Wave 2 merge: scene list gained `'start'`; `GameContext.session` added; launching resets warp
  to 1x; a refused warp request emits `warpChanged` with the index unchanged and a reason
  starting `refused: `. `chute-s` `maxSafeSpeed` raised to 400 m/s.
- Before Wave 3 (additive): `SasMode 'node'`, `ManeuverNode`, `VesselState.nodes?`,
  `World.setManeuverNodes`, `World.switchVessel`, `PartState.deploy?`, `PartState.burning?`,
  `AttachNode.size?`, `PartDef.landingLeg?` / `LandingLegSpec`, `TerrainDef.roughness?`,
  `BodyDef.kind?`, `BodyDef.rings?`; `PlanetRenderer` / `SkyRenderer` constructors take the
  `StarSystem`.
- Wave 3 merge: `ManeuverNode.radial` is perpendicular to the velocity on the side away from
  the body (not the pure radial direction). Scene list gained `'hub'` and `'tracking'`;
  `Scene.flightInput` is optional (hub and tracking pass only warp to the world). Save format
  is version 2 (programme save; version 1 migrates). `LandingLegSpec` filled in by S9; every
  stack node has a `size`. `TerrainDetail` (in `src/core/bodies/surface.ts`) extends
  `TerrainDef` with craters and terraces. Bodies with no terrain destroy a vessel that reaches
  their datum radius. Open items: `docs/BACKLOG.md`.
- Wave 4a merge: career mode. New `src/career/**` (headless, lint-enforced except its scenes);
  `GameContext.career: CareerPort | null`; scene names gained `'missions' | 'research' |
  'staff'`; `ProgrammeMeta.mode` and `ProgrammeSave.career` added with no version bump (a save
  without them is sandbox); `GameSession.launchRocket` returns a `Result`. Core (additive):
  `TerrainDef.craters?` / `terraces?`; `VesselState.leftInFlight?` and `touchdownSpeed?`;
  `World.renameVessel`, `removeVessel` (returns the `vesselRemoved` event; the caller passes it
  on) and `releaseActiveVessel`. `chute-s` drag area raised from 420 to 1,500 m^2 so the
  reference rocket lands with every part intact. Ownership for Wave 4b:
  `docs/sessions/WAVE4B.md`.
- Wave 4b merge: tech tree and science (`src/career/tech.ts`, `science.ts`, five instrument
  parts), crew with portraits and onboarding hints (`crew.ts`, `portraits/`, `tutorial/`),
  generated contracts with an orbit-window condition and an after-signing rule
  (`contracts.ts`, `data/generated*.ts`). Balance: `STARTING_FUNDS` 40,000; three late tech
  costs raised. State and open items: `docs/BACKLOG.md`.
