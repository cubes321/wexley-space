import { render } from 'preact';
import { signal } from '@preact/signals';
import type { GameContext, Scene, SceneMount } from '../../app/scene';
import type { BodyId, ManeuverNode, OrbitElements, StarSystem, VesselState } from '../../core/types';
import {
  apoapsisRadius,
  type ClosestApproach,
  isHyperbolic,
  nodeDeltaV,
  type PlannedTrajectory,
  predictWithNodes,
  stateToElements,
  trajectoryForNode,
} from '../../core/orbit';
import { wrapPi } from '../../render/camera';
import { bodyFitRadius, fitPpm, MapCamera, type MapFocus, sameFocus, systemExtent, toScreen } from '../../render/map/mapCamera';
import { type MarkerEntry, markerColour, markerList, MapRenderer, type MapVesselIcon, PATCH_COLOURS, type PickTarget } from '../../render/map/mapRenderer';
import {
  adjustNode,
  clampNodeUt,
  closestApproachMarker,
  type HandleKind,
  handleAxis,
  handleDirection,
  layoutPlan,
  nearestOnLayout,
  unwrapDragUt,
  nextNodeId,
  type PlanLayout,
  planClosestApproach,
  pullFor,
  pullRate,
  TRAJECTORY_PICK,
  wheelDeltaV,
  wheelSeconds,
} from '../../render/map/nodes';
import { layoutTrajectory, type MapMarker, patchPointAt, type TrajectoryLayout } from '../../render/map/trajectory';
import { activeVesselOf, vesselStateNow } from '../../render/map/vessels';
import { warpMessage } from '../../ui/hud/events';
import { formatDistance, formatSpeed } from '../../ui/hud/format';
import { formatDuration } from '../../ui/map/format';
import { computeMapInfo, computeNodePanel, type MapInfo, type NodePanelData } from '../../ui/map/mapData';
import { type WarpToOffer, warpToOffer } from '../../ui/hud/hudData';
import { type FocusItem, MapUI, type MapTooltip, type MapUiModel } from '../../ui/map/MapUI';

/**
 * The map scene: the Halden system to scale, orbit lines, every vessel, and the active vessel's
 * predicted patched-conic trajectory with its markers. It only reads `ctx.world.state`; the
 * world keeps running (`simulates: true`) and flight keys still reach it through the app loop.
 *
 * Prediction: `predictWithNodes` runs again when the vessel, its SOI or its situation changes, when
 * the first patch is over, when the orbit changes (at most four times a second, so a burn
 * updates smoothly without re-predicting every frame), when the vessel's manoeuvre nodes change
 * (at once when the player edits them here, otherwise at most four times a second, e.g. while a
 * node is being burnt down), and on a slow timer, because a closed orbit is only searched one
 * revolution ahead for encounters. With no nodes it is exactly `predictPatches`.
 *
 * Manoeuvre nodes (S7): click the trajectory to add a node there (on an Ap/Pe marker: at that
 * apsis); click a node to select it; drag its prograde / retrograde / radial handles (the
 * further out, the faster the burn grows); wheel over a handle for fine steps, over the node to
 * shift it in time; drag the node along the trajectory (on a closed orbit, round and round: past the
 * starting point it carries on into the next orbit); right-click it or press Delete to remove
 * it. The node panel has the numbers and -/+ buttons. Every change goes through
 * `ctx.world.setManeuverNodes`.
 *
 * Controls: wheel zooms, `Tab` / `Shift+Tab` cycle focus, double-click a body or vessel to focus
 * it, `M` or `Esc` go back to flight.
 *
 * Debug (console): `__wexMap.setZoom(ppm)`, `.zoomToFit(metres)`, `.focus('body'|'vessel', id)`,
 * `.currentFocus`, `.layout`, `.patches`, `.stats()`, `.camera`. Zoom and focus changes ease; the
 * setters snap, which helps when the browser pane is hidden and frames barely advance. Nodes:
 * `.plan`, `.planLayout`, `.nodes`, `.addNode(secondsFromNow, prograde, radial)`,
 * `.setNode(id, { prograde, radial, ut })`, `.selectNode(id)`, `.removeNode(id)`,
 * `.nodeScreen(id)`, `.handleScreen(kind)`.
 */

const UI_INTERVAL = 0.1;
/** Minimum real seconds between predictions while the orbit is changing (thrust, drag). */
const PREDICT_MIN_INTERVAL = 0.25;
/** Re-predict at least this often (real seconds) even when nothing changed. */
const PREDICT_REFRESH = 1.0;
const MAX_PATCHES = 4;
/** A press that moves less than this (px) before release is a click. */
const CLICK_SLOP = 5;
/** Real seconds between searches for the add-node point under a still mouse. */
const HOVER_INTERVAL = 0.1;

const css = (c: number): string => `#${c.toString(16).padStart(6, '0')}`;

interface Prediction {
  vesselId: string;
  bodyId: BodyId;
  situation: VesselState['situation'];
  elements: OrbitElements;
  nodesKey: string;
  ut: number;
  /** Real-clock time it was made. */
  at: number;
  plan: PlannedTrajectory;
}

type Drag =
  | { kind: 'handle'; nodeId: string; handle: HandleKind; pull: number }
  | { kind: 'node'; nodeId: string; x: number; y: number; moved: boolean }
  | { kind: 'add'; x: number; y: number; ut: number }
  /** Dragging empty map (or dragging past a click on the trajectory): slides the view. */
  | { kind: 'pan'; x: number; y: number; lastX: number; lastY: number; moved: boolean; addUt: number | null };

function elementsDiffer(a: OrbitElements, b: OrbitElements): boolean {
  if (a.dir !== b.dir) return true;
  if (Math.abs(a.a - b.a) > 1e-6 * Math.max(Math.abs(a.a), 1)) return true;
  if (Math.abs(a.e - b.e) > 1e-6) return true;
  if (Math.max(a.e, b.e) > 1e-4 && Math.abs(wrapPi(a.argPe - b.argPe)) > 1e-5) return true;
  return false;
}

const nodesKeyOf = (nodes: readonly ManeuverNode[] | undefined): string =>
  (nodes ?? []).map((n) => `${n.id}@${n.ut}:${n.prograde},${n.radial}`).join('|');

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

function markerTooltip(e: MarkerEntry, now: number, system: StarSystem, x: number, y: number): MapTooltip {
  const m = e.marker;
  const body = system.bodies[m.bodyId];
  const colour = css(markerColour(m, e.palette));
  const plan = e.planned ? ' (planned)' : '';
  const timeRow: [string, string] = ['Time to', formatDuration(m.ut - now)];
  const speedRow: [string, string] = ['Speed', formatSpeed(m.speed)];
  const altRow: [string, string] = [`Altitude (${body?.name ?? '?'})`, formatDistance(m.altitude)];
  switch (m.kind) {
    case 'ap':
      return { x, y, colour, title: `Apoapsis${plan}`, rows: [altRow, timeRow, speedRow] };
    case 'pe':
      return { x, y, colour, title: `Periapsis${plan}`, rows: [altRow, timeRow, speedRow] };
    case 'soiEnter': {
      const next = system.bodies[m.nextBodyId ?? '']?.name ?? '?';
      return { x, y, colour, title: `${next} encounter${plan}`, rows: [timeRow, ['Enters', `${next} sphere of influence`], speedRow] };
    }
    case 'soiExit': {
      const next = system.bodies[m.nextBodyId ?? '']?.name ?? '?';
      return { x, y, colour, title: `${body?.name ?? '?'} escape${plan}`, rows: [timeRow, ['Returns to', `${next} orbit`], speedRow] };
    }
    case 'impact':
      // Airless bodies: the patch ends at the terrain-clearance altitude (the highest terrain
      // plus a margin), so this is "danger of impact from here on", not the exact touchdown.
      return { x, y, colour, title: `Impact on ${body?.name ?? '?'}${plan}`, rows: [timeRow, altRow, speedRow] };
    case 'atmosphere':
      return { x, y, colour, title: `Atmosphere entry${plan}`, rows: [timeRow, altRow, speedRow] };
    case 'closest': {
      const target = system.bodies[m.nextBodyId ?? '']?.name ?? '?';
      return {
        x,
        y,
        colour,
        title: `Closest approach to ${target}`,
        rows: [timeRow, ['Distance', formatDistance(m.radius)], [`Altitude (${target})`, formatDistance(m.altitude)], ['Relative speed', formatSpeed(m.speed)]],
      };
    }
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
  let planLayout: PlanLayout | null = null;
  let closestCache: { key: string; ca: ClosestApproach | null } | null = null;
  let closest: MapMarker | null = null;
  let markers: MarkerEntry[] = [];
  let picks: PickTarget[] = [];
  let mouse: { x: number; y: number } | null = null;
  let mouseMoved = true;
  let hoverMarker: number | null = null;
  let hoverHandle: HandleKind | null = null;
  let hoverNode: string | null = null;
  let addHint: { x: number; y: number; ut: number } | null = null;
  let hoverClock = 0;
  let selectedId: string | null = null;
  let drag: Drag | null = null;
  /** Set when this scene changed the nodes: re-predict at once. */
  let localEdit = false;
  /** The active vessel's nodes as last seen, to notice the world finishing or dropping one. */
  let lastNodes: { vesselId: string; nodes: ManeuverNode[] } | null = null;
  let clock = 0;
  let uiClock = Infinity;
  let focusListKey = '';
  let frameMs = 0;
  let firstFrame = true;
  let eventSeq = 0;
  /** Screen boxes of the HTML panels, refreshed with the UI, so map labels stay clear of them. */
  let panelBoxes: { x0: number; y0: number; x1: number; y1: number }[] = [];
  const offs: (() => void)[] = [];

  const say = (text: string): void => {
    model.event.value = { text, seq: ++eventSeq };
  };

  // --- Nodes -------------------------------------------------------------------------------------

  const activeVessel = (): VesselState | null => activeVesselOf(ctx.world.state);
  const vesselNodes = (): ManeuverNode[] => activeVessel()?.nodes ?? [];
  const canPlan = (v: VesselState | null): v is VesselState => !!v && v.situation !== 'landed' && !!ctx.system.bodies[v.parentBodyId];

  /** The only way this scene changes the world. */
  function setNodes(nodes: ManeuverNode[]): void {
    const v = activeVessel();
    if (!v) return;
    ctx.world.setManeuverNodes(v.id, nodes);
    lastNodes = { vesselId: v.id, nodes: (v.nodes ?? []).map((n) => ({ ...n })) };
    localEdit = true;
  }

  function addNode(ut: number, prograde = 0, radial = 0): string | null {
    const v = activeVessel();
    if (!canPlan(v)) return null;
    const nodes = vesselNodes();
    const id = nextNodeId(nodes);
    setNodes([...nodes, { id, ut: Math.max(ut, ctx.world.state.ut + 1), prograde, radial }]);
    selectedId = id;
    return id;
  }

  function removeNode(id: string | null): void {
    if (!id) return;
    const nodes = vesselNodes();
    const i = nodes.findIndex((n) => n.id === id);
    if (i < 0) return;
    const rest = nodes.filter((n) => n.id !== id);
    setNodes(rest);
    selectedId = rest[Math.min(i, rest.length - 1)]?.id ?? null;
    if (drag && 'nodeId' in drag && drag.nodeId === id) drag = null;
  }

  function changeNode(id: string, change: { prograde?: number; radial?: number; ut?: number }): void {
    const nodes = vesselNodes();
    const i = nodes.findIndex((n) => n.id === id);
    if (i < 0) return;
    let next = adjustNode(nodes, id, change);
    if (change.ut !== undefined) {
      const ut = clampNodeUt(next[i].ut, nodes, i, ctx.world.state.ut);
      next = next.map((n) => (n.id === id ? { ...n, ut } : n));
    }
    setNodes(next);
  }

  /** Keep the selection valid; notice nodes the world completed or dropped. */
  function syncNodes(v: VesselState | null): void {
    const nodes = v?.nodes ?? [];
    if (!nodes.some((n) => n.id === selectedId)) selectedId = nodes[0]?.id ?? null;
    if (v && lastNodes && lastNodes.vesselId === v.id) {
      for (const old of lastNodes.nodes) {
        if (nodes.some((n) => n.id === old.id)) continue;
        say(nodeDeltaV(old) < 5 ? 'Manoeuvre complete. Minutes filed.' : 'Manoeuvre node missed and withdrawn.');
      }
    }
    lastNodes = v ? { vesselId: v.id, nodes: nodes.map((n) => ({ ...n })) } : null;
  }

  function placedNode(id: string | null) {
    return id ? (planLayout?.nodes.find((n) => n.node.id === id) ?? null) : null;
  }

  function nodeScreen(id: string | null): { x: number; y: number } | null {
    const n = placedNode(id);
    return n ? toScreen(camera, n.pos.x - camera.centre.x, n.pos.y - camera.centre.y) : null;
  }

  /** The (untruncated) trajectory node `id` sits on, laid out, for dragging it along. */
  function layoutUnder(id: string): TrajectoryLayout | null {
    if (!prediction || !planLayout) return null;
    const order = planLayout.nodes.findIndex((n) => n.node.id === id);
    if (order < 0) return null;
    const patches = trajectoryForNode(prediction.plan, order);
    const prevFirst = order > 0 ? planLayout.nodes[order - 1].layout.patches[0] : undefined;
    const start = prevFirst ? { centre: prevFirst.centre, ghost: prevFirst.ghost } : undefined;
    return layoutTrajectory(ctx.system, patches, ctx.world.state.ut, camera.frameBodyId, start);
  }

  /** Where a click would add a node: nearest drawn trajectory point (or a hovered apsis). */
  function findAddPoint(x: number, y: number): { x: number; y: number; ut: number } | null {
    if (!planLayout || !canPlan(activeVessel())) return null;
    const now = ctx.world.state.ut;
    const m = hoverMarker !== null ? markers[hoverMarker]?.marker : undefined;
    if (m && (m.kind === 'ap' || m.kind === 'pe') && m.ut > now + 1) {
      const s = toScreen(camera, m.pos.x - camera.centre.x, m.pos.y - camera.centre.y);
      return { x: s.x, y: s.y, ut: m.ut };
    }
    let best: { x: number; y: number; ut: number; dist: number } | null = null;
    for (const layout of [planLayout.before, ...planLayout.nodes.map((n) => n.layout)]) {
      const hit = nearestOnLayout(layout, camera, camera.centre, x, y);
      if (!hit || hit.dist > TRAJECTORY_PICK || hit.ut <= now + 1) continue;
      if (best && hit.dist >= best.dist) continue;
      const pl = layout.patches.find((p) => p.index === hit.patchIndex)!;
      const p = patchPointAt(pl, hit.ut);
      const s = toScreen(camera, p.x - camera.centre.x, p.y - camera.centre.y);
      best = { x: s.x, y: s.y, ut: hit.ut, dist: hit.dist };
    }
    return best ? { x: best.x, y: best.y, ut: best.ut } : null;
  }

  const nodeActions = {
    cycle(step: 1 | -1) {
      const nodes = vesselNodes();
      if (nodes.length === 0) return;
      const i = Math.max(0, nodes.findIndex((n) => n.id === selectedId));
      selectedId = nodes[(i + step + nodes.length) % nodes.length].id;
      refreshUi();
    },
    remove() {
      removeNode(selectedId);
      refreshUi();
    },
    adjust(change: { prograde?: number; radial?: number; ut?: number }) {
      if (selectedId) changeNode(selectedId, change);
      refreshUi();
    },
  };

  const model: MapUiModel = {
    info: signal<MapInfo | null>(null),
    focusItems: signal<FocusItem[]>([]),
    focusKey: signal<string | null>(null),
    tooltip: signal<MapTooltip | null>(null),
    legend: signal<{ colour: string; label: string }[]>([]),
    onFocus: (item) => setFocus({ kind: item.kind, id: item.id }, false),
    node: signal<NodePanelData | null>(null),
    canPlan: signal(false),
    event: signal<{ text: string; seq: number } | null>(null),
    nodeActions,
    warpTo: signal<WarpToOffer | null>(null),
    onWarpTo: (kind) => ctx.input.queueWarpTo(kind),
  };

  // --- Camera and focus ----------------------------------------------------------------------------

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

  // --- Prediction ----------------------------------------------------------------------------------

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
    const nodesKey = nodesKeyOf(v.nodes);
    const p = prediction;
    const since = p ? clock - p.at : Infinity;
    let due =
      !p ||
      p.vesselId !== v.id ||
      p.bodyId !== v.parentBodyId ||
      p.situation !== v.situation ||
      (p.plan.current.length > 0 && ut > p.plan.current[0].endUt);
    let orbitChanged = false;
    if (!due && p) {
      orbitChanged = since >= PREDICT_MIN_INTERVAL && elementsDiffer(el, p.elements);
      if (since >= PREDICT_REFRESH || orbitChanged) due = true;
    }
    const nodesChanged = !!p && p.nodesKey !== nodesKey;
    const nodesOnly = !due && nodesChanged && (localEdit || since >= PREDICT_MIN_INTERVAL);
    if (!due && !nodesOnly) return;
    localEdit = false;
    try {
      // Only the nodes changed: the no-burn part is still good.
      const known = nodesOnly && p ? p.plan.current : undefined;
      const plan = predictWithNodes(ctx.system, v.parentBodyId, s, ut, v.nodes ?? [], MAX_PATCHES, known);
      prediction = {
        vesselId: v.id,
        bodyId: v.parentBodyId,
        situation: v.situation,
        elements: known && p ? p.elements : el,
        nodesKey,
        ut: known && p ? p.ut : ut,
        at: known && p ? p.at : clock,
        plan,
      };
      closestCache = null;
      predictions++;
    } catch (err) {
      // A degenerate state must not take the map down; keep the last prediction.
      console.warn('[map] prediction failed', err);
    }
  }

  /** The closest-approach marker to the focused body, recomputed only when the plan or focus changes. */
  function updateClosest(): void {
    closest = null;
    if (!prediction || !planLayout || planLayout.nodes.length === 0 || focus.kind !== 'body') return;
    const key = `${predictions}/${focus.id}`;
    if (!closestCache || closestCache.key !== key) {
      closestCache = { key, ca: planClosestApproach(ctx.system, prediction.plan, focus.id, ctx.world.state.ut) };
    }
    closest = closestApproachMarker(ctx.system, planLayout, focus.id, closestCache.ca);
  }

  function refreshUi(): void {
    const state = ctx.world.state;
    const v = activeVessel();
    model.info.value = computeMapInfo(state, ctx.system, prediction?.plan.current ?? null);
    model.node.value = computeNodePanel(state, ctx.system, ctx.catalogue, prediction?.plan ?? null, selectedId, closest);
    model.canPlan.value = canPlan(v);
    model.warpTo.value = warpToOffer(state, ctx.system, ctx.catalogue);
    const items = focusList(ctx.system, state.vessels, state.activeVesselId);
    const key = items.map((it) => `${it.key}/${it.colour}/${it.sub ?? ''}`).join('|');
    if (key !== focusListKey) {
      focusListKey = key;
      model.focusItems.value = items;
    }
    const legend = (planLayout?.before.patches ?? []).map((p) => ({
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
    const e = hoverMarker !== null ? markers[hoverMarker] : undefined;
    model.tooltip.value = e && mouse && !drag ? markerTooltip(e, state.ut, ctx.system, mouse.x, mouse.y) : null;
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

  // --- Pointer -------------------------------------------------------------------------------------

  function onPointerDown(e: PointerEvent): void {
    if (e.button !== 0) return;
    const x = e.offsetX;
    const y = e.offsetY;
    mouse = { x, y };
    const handle = pickAt(x, y, ['handle']);
    if (handle && handle.handle) {
      drag = { kind: 'handle', nodeId: handle.id, handle: handle.handle, pull: 0 };
    } else {
      const node = pickAt(x, y, ['node']);
      if (node) {
        selectedId = node.id;
        drag = { kind: 'node', nodeId: node.id, x, y, moved: false };
      } else {
        // Anywhere else starts a pan. A press on the trajectory that never moves is a click,
        // which adds a node there on release.
        const add = findAddPoint(x, y);
        const addUt = add && !pickAt(x, y, ['vessel', 'body']) ? add.ut : null;
        drag = { kind: 'pan', x, y, lastX: x, lastY: y, moved: false, addUt };
      }
    }
    if (drag) {
      (e.target as Element).setPointerCapture?.(e.pointerId);
      refreshUi();
    }
  }

  function onPointerMove(e: PointerEvent): void {
    mouse = { x: e.offsetX, y: e.offsetY };
    mouseMoved = true;
    if (!drag) return;
    if (drag.kind === 'pan') {
      if (!drag.moved && Math.hypot(mouse.x - drag.x, mouse.y - drag.y) < CLICK_SLOP) return;
      drag.moved = true;
      camera.panBy(mouse.x - drag.lastX, mouse.y - drag.lastY);
      drag.lastX = mouse.x;
      drag.lastY = mouse.y;
      return;
    }
    if (drag.kind === 'handle') {
      const n = placedNode(drag.nodeId);
      const s = nodeScreen(drag.nodeId);
      if (n && s) drag.pull = pullFor(s, handleDirection(n, drag.handle), mouse);
    } else if (drag.kind === 'node') {
      if (!drag.moved && Math.hypot(mouse.x - drag.x, mouse.y - drag.y) < CLICK_SLOP) return;
      drag.moved = true;
      const layout = layoutUnder(drag.nodeId);
      const hit = layout ? nearestOnLayout(layout, camera, camera.centre, mouse.x, mouse.y) : null;
      if (layout && hit) {
        const nodes = vesselNodes();
        const i = nodes.findIndex((n) => n.id === (drag as { nodeId: string }).nodeId);
        // On a closed orbit the drag may carry on past the starting point into later orbits.
        const pl = layout.patches.find((p) => p.index === hit.patchIndex);
        const ut = i >= 0 && pl ? unwrapDragUt(hit.ut, nodes[i].ut, pl) : hit.ut;
        if (i >= 0) changeNode(nodes[i].id, { ut: clampNodeUt(ut, nodes, i, ctx.world.state.ut) - nodes[i].ut });
      }
    }
  }

  function onPointerUp(e: PointerEvent): void {
    if (!drag) return;
    const d = drag;
    drag = null;
    (e.target as Element).releasePointerCapture?.(e.pointerId);
    if (d.kind === 'add' && Math.hypot(e.offsetX - d.x, e.offsetY - d.y) < CLICK_SLOP) addNode(d.ut);
    if (d.kind === 'pan' && !d.moved && d.addUt !== null) addNode(d.addUt);
    refreshUi();
  }

  function onContextMenu(e: MouseEvent): void {
    e.preventDefault();
    const node = pickAt(e.offsetX, e.offsetY, ['node']);
    if (node) {
      removeNode(node.id);
      refreshUi();
    }
  }

  /** Per frame: a pulled handle keeps changing the burn; the wheel over a node is for the node. */
  function nodeFrame(dt: number, wheel: number): number {
    if (drag?.kind === 'handle' && drag.pull !== 0) {
      const { axis, sign } = handleAxis(drag.handle);
      changeNode(drag.nodeId, { [axis]: sign * pullRate(drag.pull) * dt });
    }
    if (wheel === 0) return 0;
    const handleKind = drag?.kind === 'handle' ? drag.handle : hoverHandle;
    if (handleKind && selectedId) {
      const { axis, sign } = handleAxis(handleKind);
      changeNode(selectedId, { [axis]: sign * wheelDeltaV(wheel) });
      return 0;
    }
    if (hoverNode) {
      changeNode(hoverNode, { ut: wheelSeconds(wheel) });
      return 0;
    }
    return wheel;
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
      syncNodes(activeVessel());
      refreshUi();
      render(<MapUI model={model} />, mount.ui);

      offs.push(ctx.input.on('toggleMap', () => ctx.scenes.goTo('flight')));
      offs.push(ctx.input.on('escape', () => ctx.scenes.goTo('flight')));
      offs.push(
        ctx.onSimEvent((e) => {
          if (e.type !== 'warpChanged' || e.reason === 'player') return;
          const text = warpMessage(e.warpIndex, e.reason);
          if (text) say(text);
        }),
      );

      const onKey = (e: KeyboardEvent): void => {
        if (e.ctrlKey || e.altKey || e.metaKey) return;
        const t = e.target as HTMLElement | null;
        if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
        if (e.code === 'Tab') {
          e.preventDefault();
          cycleFocus(e.shiftKey ? -1 : 1);
        } else if ((e.code === 'Delete' || e.code === 'Backspace') && selectedId) {
          e.preventDefault();
          removeNode(selectedId);
          refreshUi();
        }
      };
      window.addEventListener('keydown', onKey);
      offs.push(() => window.removeEventListener('keydown', onKey));

      const canvas = ctx.app.canvas;
      const onLeave = (): void => {
        if (!drag) mouse = null;
      };
      const onDouble = (e: MouseEvent): void => {
        const hit = pickAt(e.offsetX, e.offsetY, ['vessel', 'body']);
        if (hit && (hit.kind === 'body' || hit.kind === 'vessel')) setFocus({ kind: hit.kind, id: hit.id }, false);
      };
      canvas.addEventListener('pointerdown', onPointerDown);
      canvas.addEventListener('pointermove', onPointerMove);
      canvas.addEventListener('pointerup', onPointerUp);
      canvas.addEventListener('pointercancel', onPointerUp);
      canvas.addEventListener('pointerleave', onLeave);
      canvas.addEventListener('dblclick', onDouble);
      canvas.addEventListener('contextmenu', onContextMenu);
      offs.push(() => {
        canvas.removeEventListener('pointerdown', onPointerDown);
        canvas.removeEventListener('pointermove', onPointerMove);
        canvas.removeEventListener('pointerup', onPointerUp);
        canvas.removeEventListener('pointercancel', onPointerUp);
        canvas.removeEventListener('pointerleave', onLeave);
        canvas.removeEventListener('dblclick', onDouble);
        canvas.removeEventListener('contextmenu', onContextMenu);
      });

      const debug = {
        get camera() {
          return camera;
        },
        get layout() {
          return planLayout?.before ?? null;
        },
        get patches() {
          return prediction?.plan.current ?? null;
        },
        get plan() {
          return prediction?.plan ?? null;
        },
        get planLayout() {
          return planLayout;
        },
        get closest() {
          return closest;
        },
        get nodes() {
          return vesselNodes();
        },
        get selectedNode() {
          return selectedId;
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
        addNode(secondsFromNow: number, prograde = 0, radial = 0) {
          return addNode(ctx.world.state.ut + secondsFromNow, prograde, radial);
        },
        setNode(id: string, values: { prograde?: number; radial?: number; ut?: number }) {
          const n = vesselNodes().find((x) => x.id === id);
          if (!n) return null;
          changeNode(id, {
            prograde: values.prograde === undefined ? 0 : values.prograde - n.prograde,
            radial: values.radial === undefined ? 0 : values.radial - n.radial,
            ...(values.ut === undefined ? {} : { ut: values.ut - n.ut }),
          });
          return vesselNodes().find((x) => x.id === id) ?? null;
        },
        selectNode(id: string) {
          selectedId = id;
          return selectedId;
        },
        removeNode(id: string) {
          removeNode(id);
        },
        nodeScreen(id: string) {
          return nodeScreen(id);
        },
        handleScreen(kind: HandleKind) {
          const p = picks.find((pp) => pp.kind === 'handle' && pp.handle === kind);
          return p ? { x: p.x, y: p.y } : null;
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
      syncNodes(v);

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
      const wheel = nodeFrame(dt, ctx.input.consumeWheel());
      camera.resize(ctx.app.screen.width, ctx.app.screen.height);
      camera.update(target.pos, wheel, firstFrame ? 0 : dt);
      firstFrame = false;

      updatePrediction(v);
      planLayout = prediction ? layoutPlan(ctx.system, prediction.plan, state.ut, camera.frameBodyId) : null;
      updateClosest();
      markers = markerList(planLayout?.before ?? null, planLayout, closest);

      // Hover: handles and nodes first, then markers, then the trajectory (where a click adds a node).
      hoverClock += dt;
      if (mouse && !drag) {
        hoverHandle = pickAt(mouse.x, mouse.y, ['handle'])?.handle ?? null;
        hoverNode = hoverHandle ? null : (pickAt(mouse.x, mouse.y, ['node'])?.id ?? null);
        if (hoverHandle || hoverNode || pickAt(mouse.x, mouse.y, ['vessel', 'body'])) addHint = null;
        else if (mouseMoved || hoverClock >= HOVER_INTERVAL) addHint = findAddPoint(mouse.x, mouse.y);
        if (mouseMoved || hoverClock >= HOVER_INTERVAL) {
          mouseMoved = false;
          hoverClock = 0;
        }
      } else if (!mouse) {
        hoverHandle = null;
        hoverNode = null;
        addHint = null;
      }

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

      const hasNodes = !!planLayout && planLayout.nodes.length > 0;
      picks = renderer.draw({
        system: ctx.system,
        now: state.ut,
        camera,
        trajectory: planLayout?.before ?? null,
        nodes:
          planLayout && (hasNodes || addHint)
            ? {
                plan: planLayout,
                closest,
                selectedId,
                pulling: drag?.kind === 'handle' ? { kind: drag.handle, pull: drag.pull } : null,
                hoverHandle,
                hoverNodeId: hoverNode,
                addHint: drag?.kind === 'add' || !drag ? addHint : null,
              }
            : null,
        vessels: icons,
        focusId: focus.id,
        hoverMarker,
        avoid: panelBoxes,
      });
      const hit = mouse && !hoverHandle && !hoverNode ? pickAt(mouse.x, mouse.y, ['marker']) : null;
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
