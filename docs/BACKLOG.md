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

## Open items raised by the Wave 3 sessions and not yet done

Core / physics
- Parachute and leg deployment does not advance while a vessel is on rails (`advanceDeployment`
  is only called from flight steps).
- A normal parachute landing of the reference rocket still breaks the engine (and shows a small
  explosion). Legs or a lighter upper stage avoid it.
- Blueprints launched straight from old saves keep legs at stage -1, so those legs never deploy.
- Switching to a dropped stage and letting the main vessel drift past 2 km makes the world
  delete it (debris rule) and ends the flight. Needs a rule for "vessel with a command part".
- World methods to release, rename and remove a vessel live in `src/app/programmeOps.ts`; they
  belong on `World`.
- `craters` / `terraces` live in `TerrainDetail` (`src/core/bodies/surface.ts`); fold into
  `TerrainDef` in `types.ts`.

Flight view / HUD
- With no vessel (after a crash) the scene hides the planet and resets shake, so the crash
  explosion plays against a black void.
- "Liftoff. Synergy achieved." also fires when legs are staged on the ground; show it only when
  an engine is burning (`src/ui/hud/events.ts` has no access to state yet).
- The HUD's "Touchdown at X m/s" can read low when a vessel rocks or slides before settling.
- In Halden's own sphere of influence the star sits directly below the vessel, behind the dial.
- The sky recognises a world by its atmosphere colour; pass the body to `sky.draw` instead.
- The flight scene writes its own warp message; use the shared `warpMessage` from the HUD.
- HUD panels are crowded at small window sizes.

Map
- Bombast's rings are not drawn on the map.
- A node can only be dragged within one orbit of now (use the time buttons beyond that).
- SAS node direction is approximate for a node beyond a sphere-of-influence change until close
  to the burn.

Builder / hub
- The builder has only a temporary app-level "back to hub" button.
- Revert to launch is unavailable once a flight has been left for the hub.

Audio
- Never heard by a person. Unlock-on-first-gesture and hidden-tab muting could not be proven in
  the embedded browser.

## Next: Wave 4 — Milestone 3 "The Corporation" (career)

Outline in `docs/DESIGN.md`. Briefs not written yet.
