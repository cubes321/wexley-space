import { render } from 'preact';
import { signal } from '@preact/signals';
import type { GameContext, Scene, SceneMount } from '../../app/scene';
import type { BodyId, OrbitElements, StarSystem, TrajectoryPatch, VesselState } from '../../core/types';
import { apoapsisRadius, isHyperbolic, predictPatches, stateToElements } from '../../core/orbit';
import { wrapPi } from '../../render/camera';
import { bodyFitRadius, fitPpm, MapCamera, type MapFocus, sameFocus, systemExtent } from '../../render/map/mapCamera';
import { MapRenderer, type MapVesselIcon, PATCH_COLOURS, type PickTarget } from '../../render/map/mapRenderer';
import { layoutTrajectory, type MapMarker, type TrajectoryLayout } from '../../render/map/trajectory';
import { activeVesselOf, vesselStateNow } from '../../render/map/vessels';
import { formatDistance, formatSpeed } from '../../ui/hud/format';
import { formatDuration } from '../../ui/map/format';
import { computeMapInfo, type MapInfo } from '../../ui/map/mapData';
import { type FocusItem, MapUI, type MapTooltip, type MapUiModel } from '../../ui/map/MapUI';

/**
 * The map scene: the Halden system to scale, orbit lines, every vessel, and the active vessel's
 * predicted patched-conic trajectory with its markers. It only reads `ctx.world.state`; the
 * world keeps running (`simulates: true`) and flight keys still reach it through the app loop.
 *
 * Prediction: `predictPatches` runs again when the vessel, its SOI or its situation changes, when
 * the first patch is over, when the orbit changes (at most four times a second, so a burn
 * updates smoothly without re-predicting every frame), and on a slow timer, because a closed
 * orbit is only searched one revolution ahead for encounters.
 *
 * Controls: wheel zooms, `Tab` / `Shift+Tab` cycle focus, double-click a body or vessel to focus
 * it, `M` or `Esc` go back to flight.
 *
 * Debug (console): `__wexMap.setZoom(ppm)`, `.zoomToFit(metres)`, `.focus('body'|'vessel', id)`,
 * `.currentFocus`, `.layout`, `.patches`, `.stats()`, `.camera`. Zoom and focus changes ease; the setters snap,
 * which helps when the browser pane is hidden and frames barely advance.
 */

const UI_INTERVAL = 0.1;
/** Minimum real seconds between predictions while the orbit is changing (thrust, drag). */
const PREDICT_MIN_INTERVAL = 0.25;
/** Re-predict at least this often (real seconds) even when nothing changed. */
const PREDICT_REFRESH = 1.0;
const MAX_PATCHES = 4;

const css = (c: number): string => `#${c.toString(16).padStart(6, '0')}`;

interface Prediction {
  vesselId: string;
  bodyId: BodyId;
  situation: VesselState['situation'];
  elements: OrbitElements;
  ut: number;
  /** Real-clock time it was made. */
  at: number;
  patches: TrajectoryPatch[];
}

function elementsDiffer(a: OrbitElements, b: OrbitElements): boolean {
  if (a.dir !== b.dir) return true;
  if (Math.abs(a.a - b.a) > 1e-6 * Math.max(Math.abs(a.a), 1)) return true;
  if (Math.abs(a.e - b.e) > 1e-6) return true;
  if (Math.max(a.e, b.e) > 1e-4 && Math.abs(wrapPi(a.argPe - b.argPe)) > 1e-5) return true;
  return false;
}

/** Bodies (parent-first, with depth) then vessels (active first): the focus list and Tab order. */
function focusList(system: StarSystem, vessels: VesselState[], activeId: string | null): FocusItem[] {
  const items: FocusItem[] = [];
  const walk = (id: BodyId, depth: number): void => {
    const b = system.bodies[id];
    if (!b) return;
    items.push({ key: `body:${id}`, kind: 'body', id, label: b.name, depth, colour: css(b.colour) });
    Object.values(system.bodies)
      .filter((c) => c.parent === id)
      .sort((x, y) => (x.orbit?.a ?? 0) - (y.orbit?.a ?? 0))
      .forEach((c) => walk(c.id, depth + 1));
  };
  walk(system.rootId, 0);
  const sorted = [...vessels].sort((a, b) => Number(b.id === activeId) - Number(a.id === activeId));
  for (const v of sorted) {
    items.push({
      key: `vessel:${v.id}`,
      kind: 'vessel',
      id: v.id,
      label: v.name,
      depth: 0,
      colour: v.id === activeId ? '#f28c28' : '#9aa0aa',
      sub: system.bodies[v.parentBodyId]?.name,
    });
  }
  return items;
}

const focusKeyOf = (f: MapFocus): string => `${f.kind}:${f.id}`;

function markerTooltip(m: MapMarker, now: number, system: StarSystem, x: number, y: number): MapTooltip {
  const body = system.bodies[m.bodyId];
  const colour = m.kind === 'impact' ? '#e5533d' : m.kind === 'atmosphere' ? '#6fb4e8' : css(PATCH_COLOURS[m.patchIndex % PATCH_COLOURS.length]);
  const timeRow: [string, string] = ['Time to', formatDuration(m.ut - now)];
  const speedRow: [string, string] = ['Speed', formatSpeed(m.speed)];
  const altRow: [string, string] = [`Altitude (${body?.name ?? '?'})`, formatDistance(m.altitude)];
  switch (m.kind) {
    case 'ap':
      return { x, y, colour, title: 'Apoapsis', rows: [altRow, timeRow, speedRow] };
    case 'pe':
      return { x, y, colour, title: 'Periapsis', rows: [altRow, timeRow, speedRow] };
    case 'soiEnter': {
      const next = system.bodies[m.nextBodyId ?? '']?.name ?? '?';
      return {
        x,
        y,
        colour: css(PATCH_COLOURS[(m.patchIndex + 1) % PATCH_COLOURS.length]),
        title: `${next} encounter`,
        rows: [timeRow, ['Enters', `${next} sphere of influence`], speedRow],
      };
    }
    case 'soiExit': {
      const next = system.bodies[m.nextBodyId ?? '']?.name ?? '?';
      return {
        x,
        y,
        colour: css(PATCH_COLOURS[(m.patchIndex + 1) % PATCH_COLOURS.length]),
        title: `${body?.name ?? '?'} escape`,
        rows: [timeRow, ['Returns to', `${next} orbit`], speedRow],
      };
    }
    case 'impact':
      // Airless bodies: the patch ends at the terrain-clearance altitude (the highest terrain
      // plus a margin), so this is "danger of impact from here on", not the exact touchdown.
      return { x, y, colour, title: `Impact on ${body?.name ?? '?'}`, rows: [timeRow, altRow, speedRow] };
    case 'atmosphere':
      return { x, y, colour, title: 'Atmosphere entry', rows: [timeRow, altRow, speedRow] };
  }
}

export function createScene(): Scene {
  let ctx: GameContext;
  let mount: SceneMount;
  let camera: MapCamera;
  let renderer: MapRenderer;
  let focus: MapFocus = { kind: 'body', id: 'brindle' };
  let prediction: Prediction | null = null;
  let predictions = 0;
  let layout: TrajectoryLayout | null = null;
  let picks: PickTarget[] = [];
  let mouse: { x: number; y: number } | null = null;
  let hoverMarker: number | null = null;
  let clock = 0;
  let uiClock = Infinity;
  let focusListKey = '';
  let frameMs = 0;
  let firstFrame = true;
  /** Screen boxes of the HTML panels, refreshed with the UI, so map labels stay clear of them. */
  let panelBoxes: { x0: number; y0: number; x1: number; y1: number }[] = [];
  const offs: (() => void)[] = [];

  const model: MapUiModel = {
    info: signal<MapInfo | null>(null),
    focusItems: signal<FocusItem[]>([]),
    focusKey: signal<string | null>(null),
    tooltip: signal<MapTooltip | null>(null),
    legend: signal<{ colour: string; label: string }[]>([]),
    onFocus: (item) => setFocus({ kind: item.kind, id: item.id }, false),
  };

  /** Frame body and camera target (in the frame body's frame) for a focus, or null if gone. */
  function focusTarget(f: MapFocus): { frame: BodyId; pos: { x: number; y: number } } | null {
    if (f.kind === 'body') return ctx.system.bodies[f.id] ? { frame: f.id, pos: { x: 0, y: 0 } } : null;
    const v = ctx.world.state.vessels.find((vv) => vv.id === f.id);
    if (!v || !ctx.system.bodies[v.parentBodyId]) return null;
    return { frame: v.parentBodyId, pos: vesselStateNow(v, ctx.system, ctx.world.state.ut).pos };
  }

  /** A zoom that suits a focus. */
  function fitFor(f: MapFocus): number {
    const { width, height } = camera;
    if (f.kind === 'body') return fitPpm(width, height, bodyFitRadius(ctx.system, f.id));
    const v = ctx.world.state.vessels.find((vv) => vv.id === f.id);
    const body = v ? ctx.system.bodies[v.parentBodyId] : undefined;
    if (!v || !body) return camera.ppm;
    const s = vesselStateNow(v, ctx.system, ctx.world.state.ut);
    return fitPpm(width, height, (Math.hypot(s.pos.x, s.pos.y) + body.radius) * 1.1);
  }

  function setFocus(f: MapFocus, snap: boolean): void {
    if (sameFocus(f, focus) && !snap) {
      camera.zoomTo(fitFor(f)); // re-selecting re-frames
      return;
    }
    const t = focusTarget(f);
    if (!t) return;
    focus = f;
    camera.retarget(ctx.system, t.frame, t.pos, ctx.world.state.ut, snap);
    if (snap) camera.setZoom(fitFor(f));
    else camera.zoomTo(fitFor(f));
    model.focusKey.value = focusKeyOf(f);
  }

  /** On entry: the vessel's body, zoomed to frame its orbit (or the body when landed). */
  function initialView(): void {
    const v = activeVesselOf(ctx.world.state);
    const bodyId = v && ctx.system.bodies[v.parentBodyId] ? v.parentBodyId : ctx.system.launchSite.bodyId;
    const body = ctx.system.bodies[bodyId];
    focus = { kind: 'body', id: bodyId };
    camera.retarget(ctx.system, bodyId, { x: 0, y: 0 }, ctx.world.state.ut, true);
    let r = body.radius * 1.6;
    if (v && v.situation !== 'landed') {
      const s = vesselStateNow(v, ctx.system, ctx.world.state.ut);
      const el = stateToElements(s, body.mu, ctx.world.state.ut);
      const soi = Number.isFinite(body.soiRadius) ? body.soiRadius : Infinity;
      const reach = isHyperbolic(el) ? soi : Math.min(apoapsisRadius(el), soi);
      const fallback = Number.isFinite(reach) ? reach : bodyFitRadius(ctx.system, bodyId);
      r = Math.max(r, Math.hypot(s.pos.x, s.pos.y) * 1.25, fallback * 1.15);
    }
    camera.setZoom(fitPpm(camera.width, camera.height, r));
    model.focusKey.value = focusKeyOf(focus);
  }

  function cycleFocus(step: 1 | -1): void {
    const items = model.focusItems.value;
    if (items.length === 0) return;
    const i = items.findIndex((it) => it.key === focusKeyOf(focus));
    const next = items[(i + step + items.length) % items.length];
    setFocus({ kind: next.kind, id: next.id }, false);
  }

  /** Re-predict when needed (see the header comment). */
  function updatePrediction(v: VesselState | null): void {
    if (!v || v.situation === 'landed' || !ctx.system.bodies[v.parentBodyId]) {
      prediction = null;
      return;
    }
    const ut = ctx.world.state.ut;
    const body = ctx.system.bodies[v.parentBodyId];
    const s = vesselStateNow(v, ctx.system, ut);
    const el = stateToElements(s, body.mu, ut);
    const p = prediction;
    const since = p ? clock - p.at : Infinity;
    let due =
      !p ||
      p.vesselId !== v.id ||
      p.bodyId !== v.parentBodyId ||
      p.situation !== v.situation ||
      (p.patches.length > 0 && ut > p.patches[0].endUt);
    if (!due && p) {
      if (since >= PREDICT_REFRESH) due = true;
      else if (since >= PREDICT_MIN_INTERVAL && elementsDiffer(el, p.elements)) due = true;
    }
    if (!due) return;
    try {
      const patches = predictPatches(ctx.system, v.parentBodyId, s, ut, MAX_PATCHES);
      prediction = { vesselId: v.id, bodyId: v.parentBodyId, situation: v.situation, elements: el, ut, at: clock, patches };
      predictions++;
    } catch (err) {
      // A degenerate state must not take the map down; keep the last prediction.
      console.warn('[map] prediction failed', err);
    }
  }

  function refreshUi(): void {
    const state = ctx.world.state;
    model.info.value = computeMapInfo(state, ctx.system, prediction?.patches ?? null);
    const items = focusList(ctx.system, state.vessels, state.activeVesselId);
    const key = items.map((it) => `${it.key}/${it.colour}/${it.sub ?? ''}`).join('|');
    if (key !== focusListKey) {
      focusListKey = key;
      model.focusItems.value = items;
    }
    const legend = (layout?.patches ?? []).map((p) => ({
      colour: css(PATCH_COLOURS[p.index % PATCH_COLOURS.length]),
      label: ctx.system.bodies[p.bodyId]?.name ?? p.bodyId,
    }));
    const legendKey = legend.map((l) => l.colour + l.label).join('|');
    if (legendKey !== model.legend.value.map((l) => l.colour + l.label).join('|')) model.legend.value = legend;
    const origin = ctx.app.canvas.getBoundingClientRect();
    panelBoxes = Array.from(mount.ui.querySelectorAll('.wx-panel:not(.wx-tip)')).map((el) => {
      const r = el.getBoundingClientRect();
      return { x0: r.left - origin.left, y0: r.top - origin.top, x1: r.right - origin.left, y1: r.bottom - origin.top };
    });
    const m = hoverMarker !== null && layout ? layout.markers[hoverMarker] : undefined;
    model.tooltip.value = m && mouse ? markerTooltip(m, state.ut, ctx.system, mouse.x, mouse.y) : null;
  }

  function pickAt(x: number, y: number, kinds: PickTarget['kind'][]): PickTarget | null {
    let best: PickTarget | null = null;
    let bestD = Infinity;
    for (const p of picks) {
      if (!kinds.includes(p.kind)) continue;
      const d = Math.hypot(p.x - x, p.y - y);
      if (d <= p.r && d < bestD) {
        best = p;
        bestD = d;
      }
    }
    return best;
  }

  return {
    simulates: true,

    enter(c: GameContext, m: SceneMount) {
      ctx = c;
      mount = m;
      camera = new MapCamera(systemExtent(ctx.system));
      camera.resize(ctx.app.screen.width, ctx.app.screen.height);
      renderer = new MapRenderer();
      mount.layer.addChild(renderer.root);
      initialView();
      refreshUi();
      render(<MapUI model={model} />, mount.ui);

      offs.push(ctx.input.on('toggleMap', () => ctx.scenes.goTo('flight')));
      offs.push(ctx.input.on('escape', () => ctx.scenes.goTo('flight')));

      const onKey = (e: KeyboardEvent): void => {
        if (e.code !== 'Tab' || e.ctrlKey || e.altKey || e.metaKey) return;
        e.preventDefault();
        cycleFocus(e.shiftKey ? -1 : 1);
      };
      window.addEventListener('keydown', onKey);
      offs.push(() => window.removeEventListener('keydown', onKey));

      const canvas = ctx.app.canvas;
      const onMove = (e: PointerEvent): void => {
        mouse = { x: e.offsetX, y: e.offsetY };
      };
      const onLeave = (): void => {
        mouse = null;
      };
      const onDouble = (e: MouseEvent): void => {
        const hit = pickAt(e.offsetX, e.offsetY, ['vessel', 'body']);
        if (hit && (hit.kind === 'body' || hit.kind === 'vessel')) setFocus({ kind: hit.kind, id: hit.id }, false);
      };
      canvas.addEventListener('pointermove', onMove);
      canvas.addEventListener('pointerleave', onLeave);
      canvas.addEventListener('dblclick', onDouble);
      offs.push(() => {
        canvas.removeEventListener('pointermove', onMove);
        canvas.removeEventListener('pointerleave', onLeave);
        canvas.removeEventListener('dblclick', onDouble);
      });

      const debug = {
        get camera() {
          return camera;
        },
        get layout() {
          return layout;
        },
        get patches() {
          return prediction?.patches ?? null;
        },
        get currentFocus() {
          return focus;
        },
        setZoom(ppm: number) {
          camera.setZoom(ppm);
          return camera.ppm;
        },
        /** Snap the zoom so a circle of `metres` radius fills the screen. */
        zoomToFit(metres: number) {
          camera.setZoom(fitPpm(camera.width, camera.height, metres));
          return camera.ppm;
        },
        focus(kind: 'body' | 'vessel', id: string) {
          setFocus({ kind, id }, true);
          return focus;
        },
        stats() {
          return {
            frameMs: Math.round(frameMs * 100) / 100,
            points: renderer.lastPointCount,
            labels: renderer.labelCount,
            predictions,
            ppm: camera.ppm,
            frameBody: camera.frameBodyId,
          };
        },
      };
      (window as unknown as { __wexMap?: typeof debug }).__wexMap = debug;
      offs.push(() => delete (window as unknown as { __wexMap?: typeof debug }).__wexMap);
    },

    frame(realDt: number) {
      const t0 = performance.now();
      const dt = Math.min(Math.max(realDt, 0), 0.1);
      clock += dt;
      const state = ctx.world.state;
      const v = activeVesselOf(state);

      // Keep the focus valid (a vessel may have been destroyed or the state replaced).
      let target = focusTarget(focus);
      if (!target) {
        const fallback = v && ctx.system.bodies[v.parentBodyId] ? v.parentBodyId : ctx.system.launchSite.bodyId;
        setFocus({ kind: 'body', id: fallback }, true);
        target = focusTarget(focus)!;
      }
      if (target.frame !== camera.frameBodyId) {
        // A focused vessel changed SOI: re-anchor without a jump.
        camera.retarget(ctx.system, target.frame, target.pos, state.ut, false);
      }
      camera.resize(ctx.app.screen.width, ctx.app.screen.height);
      camera.update(target.pos, ctx.input.consumeWheel(), firstFrame ? 0 : dt);
      firstFrame = false;

      updatePrediction(v);
      layout = prediction ? layoutTrajectory(ctx.system, prediction.patches, state.ut, camera.frameBodyId) : null;

      const icons: MapVesselIcon[] = [];
      for (const vv of state.vessels) {
        if (!ctx.system.bodies[vv.parentBodyId]) continue;
        icons.push({
          id: vv.id,
          name: vv.name,
          bodyId: vv.parentBodyId,
          pos: vesselStateNow(vv, ctx.system, state.ut).pos,
          angle: vv.angle,
          active: vv.id === state.activeVesselId,
        });
      }

      picks = renderer.draw({
        system: ctx.system,
        now: state.ut,
        camera,
        trajectory: layout,
        vessels: icons,
        focusId: focus.id,
        hoverMarker,
        avoid: panelBoxes,
      });
      const hit = mouse ? pickAt(mouse.x, mouse.y, ['marker']) : null;
      const nextHover = hit?.marker ?? null;
      const hoverChanged = nextHover !== hoverMarker;
      hoverMarker = nextHover;

      uiClock += dt;
      if (uiClock >= UI_INTERVAL || hoverChanged) {
        uiClock = 0;
        refreshUi();
      }
      frameMs = frameMs * 0.9 + (performance.now() - t0) * 0.1;
    },

    exit() {
      for (const off of offs) off();
      offs.length = 0;
      render(null, mount.ui);
    },
  };
}
