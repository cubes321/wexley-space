# Wave 1 hand-over notes (read before starting S5 or S6)

Wave 1 (S1-S4) is merged on `main`; `npm run check` passes with 260 tests. In the browser the
reference rocket lifts off, burns out near 53 km, and stage separation yields two vessels.
These are the things the Wave 1 sessions reported that later sessions must know.

## Orbit library (S1) — `src/core/orbit`

- Files: `kepler.ts`, `conic.ts`, `frames.ts`, `soi.ts`, `patches.ts`, all re-exported from
  `index.ts`. There are extra exports beyond the original stubs (for example `isHyperbolic`);
  read `index.ts`.
- **Radial orbits** (zero angular momentum) come back with `e === 1` exactly and a finite `a` of
  either sign. Tell elliptic from hyperbolic by the sign of `a` (`isHyperbolic`), never by `e`.
- **Near-parabolic** states are nudged slightly off parabolic; round trips there are ~7e-8, not
  1e-12.
- **`predictPatches` looks one revolution ahead** for encounters on a closed orbit, then ends
  `'none'`. Predict again as the vessel goes round.
- **Starting below the atmosphere top or terrain-clearance altitude** (an ascent): the patch
  ends at whichever comes first, falling back through that altitude or reaching sea level
  (`'impact'`, which is below the real terrain).
- **Do not pass an infinite `maxUt` to `nextSoiTransition`** on an ellipse: it scans a capped
  number of samples and then returns null. Use a window of about one period.
- The `transfer` fixture aims at Pip's centre, so its second patch ends `'impact'`.

## Flight physics (S2) — `src/core/flight`, `src/core/world.ts`, `src/core/vessel`

- Velocity Verlet; tuning constants in `src/core/flight/constants.ts`.
- **Fins:** parts of category `aero` also resist sideways airflow (`FIN_LATERAL_FACTOR`). Without
  this the reference rocket is aerodynamically unstable.
- `placeOnSurface` now lives in `src/core/vessel/surfacePlacement.ts` (re-exported from `world.ts`).
- `activeVesselId` becomes `null` when the active vessel is destroyed.
- **Vessels with `situation: 'rails'` are switched to `'flight'` on their first step.** S5
  replaces this with real rails.
- **A long `step(dt)` is split into 1/60 s sub-steps** even when everything is landed. S5 must
  replace this for rails warp (100,000x would otherwise be 100,000 sub-steps per tick).
- **A split-off stage keeps the parent's throttle**, so a dropped stage with fuel keeps burning.
  S5 should decide what debris does (recommended: throttle to zero on separation).
- Vessels do not collide with each other. Ground is treated as level at contact (no slopes).
  Landed vessels can lie on their side after toppling.
- Staging drag is stiff with big parachutes: steps are sub-divided automatically.

## Flight view and HUD (S3) — `src/scenes/flight`, `src/render/flight`, `src/render/camera.ts`, `src/ui/hud`

- `Camera` in `src/render/camera.ts` is pure, tested maths; reuse its approach for the map.
- All HUD numbers come from `computeHud` in `src/ui/hud/hudData.ts`.
- Debug handle while in flight: `__wexFlight.setZoom(ppm)`, `.stats()`.
- Only the vessel's parent body is drawn (no Brindle in the sky from Pip's SOI).
- Plumes are inferred from `active`, throttle and reachable propellant; there is no per-engine
  "burning" flag in the state.
- The mission clock runs while still on the pad.
- HUD panels are crowded at small window sizes.

## Rocket builder (S4) — `src/scenes/builder`, `src/ui/builder`, `src/data/parts`

- 19 parts. `ALL_PARTS` and `PART_CATALOGUE` in `src/data/parts`.
- Pure builder logic in `src/scenes/builder/model.ts`; debug handle `window.__builder`.
- Working design is stored under `localStorage` key `wexley.builder.working`; named designs
  under `wexley.blueprint.<name>`.
- `stageStats` treats a core and its boosters as one burn, so booster rockets show all their
  delta-v in stage 0 (estimate only; the sim is correct).
- Stack nodes have no size: a 2.0 m part stacks straight onto a 1.2 m one.
- Landing legs are plain parts with a high crash tolerance; nothing deploys.

## Deferred contract ideas (none blocking; decide at a later merge)

`AttachNode.size`, a landing-leg spec on `PartDef`, a parachute deployment fraction and a
per-engine burning flag on `PartState`, an explicit landed-tilt field.
