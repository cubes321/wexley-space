import { Container, Graphics, Text } from 'pixi.js';
import type { Application } from 'pixi.js';
import type { PartCatalogue, Vec2 } from '../../core/types';
import { getPartDef, vesselBounds } from '../../core/vessel/massProps';
import { buildVesselContainer } from '../../render/parts';
import {
  mismatchedNodes,
  mirrorAssembly,
  orientFor,
  partAt,
  stackTargets,
  type Assembly,
  type Design,
  type SizeMismatch,
  type Snap,
} from './model';
import type { BuilderStore } from './store';

/**
 * The builder's Pixi workspace: a pannable, zoomable view of the rocket in metres, with the
 * ghost of the held part, the free attach nodes, and a ground line with a height ruler.
 * Pointer input is turned into store actions here; nothing in this file edits a design itself.
 */

/** Screen space taken by the UI panels, so the rocket is framed in the gap between them. */
export const PANEL_INSETS = { left: 272, right: 352, top: 60, bottom: 24 };

const MIN_PPM = 6;
const MAX_PPM = 160;
/** Pointer travel (px) that turns a press into a drag. */
const DRAG_THRESHOLD = 5;
/** Snap radius in pixels (converted to metres at the current zoom; never under SNAP_MIN_M). */
const SNAP_PX = 38;
const SNAP_MIN_M = 0.35;

const COLOURS = {
  grid: 0x1a2130,
  gridMajor: 0x232c3f,
  ground: 0x6b5a45,
  groundLine: 0xb59a74,
  ruler: 0x8d96a6,
  ok: 0x5fd08a,
  bad: 0xe0524f,
  node: 0x5fd08a,
  highlight: 0xf28c28,
  mismatch: 0x8d96a6,
  comLight: 0xf2f0ea,
  comDark: 0x15181f,
  cot: 0xf28c28,
};

export interface Workspace {
  frame(): void;
  /** Start dragging a fresh palette part (called by the palette on pointerdown). */
  beginPaletteDrag(defId: string, clientX: number, clientY: number): void;
  /** Re-frame the camera on the rocket. */
  fit(): void;
  /** Screen position (CSS px, canvas-relative) of a vessel-local point: for tests and tools. */
  toScreen(p: Vec2): Vec2;
  toWorld(sx: number, sy: number): Vec2;
  destroy(): void;
}

export function createWorkspace(app: Application, layer: Container, store: BuilderStore): Workspace {
  const catalogue: PartCatalogue = store.catalogue;
  const cam = { x: 0, y: -4, ppm: 40 };

  const grid = new Graphics();
  const ground = new Graphics();
  const world = new Container();
  const overlay = new Graphics(); // highlight boxes and node markers, in metres
  const ghostLayer = new Container();
  const rulerLabels = new Container();
  const markers = new Graphics(); // centre of mass and centre of thrust, in metres
  const hint = new Text({
    text: '',
    style: { fill: 0xff8a80, fontSize: 12, fontWeight: '600', fontFamily: 'system-ui, sans-serif', stroke: { color: 0x0b0e15, width: 4 } },
  });
  hint.anchor.set(0, 1);
  hint.visible = false;
  layer.addChild(grid, ground, rulerLabels, world, hint);
  world.addChild(ghostLayer, overlay, markers);

  let rocket: Container | null = null;
  let drawnDesign: Design | null = null;
  let ghostKey = '';
  let pointer: { x: number; y: number; inside: boolean } = { x: -1, y: -1, inside: false };
  let grab: { sx: number; sy: number; moved: boolean } | null = null;
  let pan: { sx: number; sy: number; camX: number; camY: number } | null = null;
  let lastFit = -1;

  const view = () => {
    const { width, height } = app.screen;
    const left = Math.min(PANEL_INSETS.left, width * 0.3);
    const right = Math.min(PANEL_INSETS.right, width * 0.35);
    return {
      width,
      height,
      cx: left + (width - left - right) / 2,
      cy: PANEL_INSETS.top + (height - PANEL_INSETS.top - PANEL_INSETS.bottom) / 2,
      usableW: Math.max(width - left - right, 100),
      usableH: Math.max(height - PANEL_INSETS.top - PANEL_INSETS.bottom, 100),
    };
  };

  const toScreen = (p: Vec2): Vec2 => {
    const v = view();
    return { x: v.cx + (p.x - cam.x) * cam.ppm, y: v.cy - (p.y - cam.y) * cam.ppm };
  };
  const toWorld = (sx: number, sy: number): Vec2 => {
    const v = view();
    return { x: cam.x + (sx - v.cx) / cam.ppm, y: cam.y - (sy - v.cy) / cam.ppm };
  };
  const snapDist = () => Math.max(SNAP_MIN_M, SNAP_PX / cam.ppm);

  const fit = () => {
    const d = store.design.value;
    const v = view();
    if (d.parts.length === 0) {
      cam.x = 0;
      cam.y = -3;
      cam.ppm = 40;
      return;
    }
    const b = vesselBounds(d.parts, catalogue);
    const w = b.maxX - b.minX + 2;
    const h = b.maxY - b.minY + 3;
    cam.ppm = clamp(Math.min(v.usableW / w, v.usableH / h), MIN_PPM, 60);
    cam.x = (b.minX + b.maxX) / 2;
    cam.y = (b.minY + b.maxY) / 2;
  };

  // --- Pointer input ----------------------------------------------------------------------------
  const canvas = app.canvas;
  const local = (e: PointerEvent | WheelEvent) => {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const onPointerDown = (e: PointerEvent) => {
    const p = local(e);
    pointer = { ...p, inside: true };
    if (e.button === 1) {
      pan = { sx: p.x, sy: p.y, camX: cam.x, camY: cam.y };
      return;
    }
    if (e.button === 2) {
      store.cancelHeld();
      return;
    }
    if (e.button !== 0) return;
    const w = toWorld(p.x, p.y);
    if (store.held.value) {
      store.dropAt(w, snapDist());
      return;
    }
    const hit = partAt(store.design.value, catalogue, w);
    if (hit) {
      store.pickUpPart(hit);
      grab = { sx: p.x, sy: p.y, moved: false };
    } else {
      pan = { sx: p.x, sy: p.y, camX: cam.x, camY: cam.y };
    }
  };

  const onPointerMove = (e: PointerEvent) => {
    const p = local(e);
    pointer = { ...p, inside: e.target === canvas };
    if (grab && Math.hypot(p.x - grab.sx, p.y - grab.sy) > DRAG_THRESHOLD) grab.moved = true;
    if (pan) {
      cam.x = pan.camX - (p.x - pan.sx) / cam.ppm;
      cam.y = pan.camY + (p.y - pan.sy) / cam.ppm;
    }
  };

  const onPointerUp = (e: PointerEvent) => {
    pan = null;
    const g = grab;
    grab = null;
    if (!g || !g.moved || !store.held.value) return; // a click: keep holding the part
    if (e.target === canvas) {
      const p = local(e);
      store.dropAt(toWorld(p.x, p.y), snapDist());
    } else {
      store.discardHeld(); // dropped on a panel (the palette, say): delete it
    }
  };

  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const p = local(e);
    const before = toWorld(p.x, p.y);
    cam.ppm = clamp(cam.ppm * Math.exp(-e.deltaY * 0.0015), MIN_PPM, MAX_PPM);
    const after = toWorld(p.x, p.y);
    cam.x += before.x - after.x;
    cam.y += before.y - after.y;
  };

  const onContextMenu = (e: Event) => e.preventDefault();
  const onLeave = () => {
    pointer.inside = false;
  };

  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('wheel', onWheel, { passive: false });
  canvas.addEventListener('contextmenu', onContextMenu);
  canvas.addEventListener('pointerleave', onLeave);
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);

  // --- Drawing ------------------------------------------------------------------------------------
  const drawGrid = () => {
    const v = view();
    grid.clear();
    // 1 m minor lines when they are far enough apart, 5 m major lines.
    const steps = cam.ppm >= 14 ? [1, 5] : [5, 25];
    for (const [i, step] of steps.entries()) {
      const colour = i === 0 ? COLOURS.grid : COLOURS.gridMajor;
      const tl = toWorld(0, 0);
      const br = toWorld(v.width, v.height);
      for (let x = Math.floor(tl.x / step) * step; x <= br.x; x += step) {
        const sx = toScreen({ x, y: 0 }).x;
        grid.moveTo(sx, 0).lineTo(sx, v.height);
      }
      for (let y = Math.floor(br.y / step) * step; y <= tl.y; y += step) {
        const sy = toScreen({ x: 0, y }).y;
        grid.moveTo(0, sy).lineTo(v.width, sy);
      }
      grid.stroke({ width: 1, color: colour });
    }
  };

  const labelPool: Text[] = [];
  const drawGround = () => {
    const v = view();
    const d = store.design.value;
    ground.clear();
    const b = d.parts.length ? vesselBounds(d.parts, catalogue) : { minX: -1, maxX: 1, minY: -6, maxY: 0 };
    const gy = toScreen({ x: 0, y: b.minY }).y;
    ground.rect(0, gy, v.width, Math.max(v.height - gy, 0)).fill({ color: COLOURS.ground, alpha: 0.35 });
    ground.moveTo(0, gy).lineTo(v.width, gy).stroke({ width: 2, color: COLOURS.groundLine });

    // Height ruler beside the rocket: a tick every metre, a label every 5 m (or 10 m zoomed out).
    const rx = toScreen({ x: b.minX - 1.2, y: 0 }).x;
    const top = Math.max(b.maxY - b.minY, 5);
    const labelEvery = cam.ppm >= 20 ? 5 : 10;
    let used = 0;
    for (let h = 0; h <= top + 0.001; h += 1) {
      const sy = toScreen({ x: 0, y: b.minY + h }).y;
      const major = h % labelEvery === 0;
      ground.moveTo(rx - (major ? 10 : 5), sy).lineTo(rx, sy);
      if (major) {
        let t = labelPool[used];
        if (!t) {
          t = new Text({ text: '', style: { fill: COLOURS.ruler, fontSize: 11, fontFamily: 'system-ui, sans-serif' } });
          t.anchor.set(1, 0.5);
          labelPool.push(t);
          rulerLabels.addChild(t);
        }
        t.text = `${h} m`;
        t.position.set(rx - 13, sy);
        t.visible = true;
        used++;
      }
    }
    ground.moveTo(rx, gy).lineTo(rx, toScreen({ x: 0, y: b.minY + top }).y);
    ground.stroke({ width: 1, color: COLOURS.ruler });
    for (let i = used; i < labelPool.length; i++) labelPool[i].visible = false;
  };

  const boxPath = (g: Graphics, defId: string, pos: Vec2) => {
    const { w, h } = getPartDef(catalogue, defId).size;
    g.rect(pos.x - w / 2, -(pos.y + h / 2), w, h);
  };

  const ghostPlacement = (): {
    snap: Snap | null;
    at: Vec2;
    ok: boolean;
    asm: Assembly;
    mismatch: SizeMismatch | null;
  } | null => {
    const asm = store.held.value;
    if (!asm || !pointer.inside) return null;
    const w = toWorld(pointer.x, pointer.y);
    if (store.design.value.parts.length === 0) {
      const ok = store.canStart();
      return { snap: null, at: ok ? { x: 0, y: 0 } : w, ok, asm, mismatch: null };
    }
    const snap = store.snapFor(w, snapDist());
    // Near a node it would fit but for its size: show it there, in red, with the reason.
    const mismatch = snap ? null : store.mismatchFor(w, snapDist());
    return { snap, at: snap ? snap.pos : (mismatch?.pos ?? w), ok: !!snap, asm, mismatch };
  };

  const drawGhost = () => {
    const g = ghostPlacement();
    const copies: { asm: Assembly; at: Vec2 }[] = [];
    if (g) {
      copies.push({ asm: g.snap ? orientFor(g.asm, g.snap.attach) : g.asm, at: g.at });
      if (g.snap?.mirror) copies.push({ asm: orientFor(mirrorAssembly(g.asm), g.snap.mirror.attach), at: g.snap.mirror.pos });
    }
    const key = g ? `${copies.map((c) => c.asm.parts.map((p) => p.defId + p.flip).join()).join('|')}:${g.ok}` : '';
    if (key !== ghostKey) {
      ghostKey = key;
      for (const c of ghostLayer.removeChildren()) c.destroy({ children: true });
      for (const c of copies) ghostLayer.addChild(buildVesselContainer(c.asm.parts, catalogue, { x: 0, y: 0 }, { alpha: g!.ok ? 0.8 : 0.45 }));
    }
    copies.forEach((c, i) => ghostLayer.children[i]?.position.set(c.at.x, -c.at.y));
    if (g) {
      for (const c of copies) for (const p of c.asm.parts) boxPath(overlay, p.defId, { x: c.at.x + p.pos.x, y: c.at.y + p.pos.y });
      overlay
        .fill({ color: g.ok ? COLOURS.ok : COLOURS.bad, alpha: 0.18 })
        .stroke({ width: 2.5 / cam.ppm, color: g.ok ? COLOURS.ok : COLOURS.bad, alpha: 0.95 });
    }
    if (g?.mismatch || g?.snap?.insert) {
      const m = g.mismatch;
      hint.text = m ? `Wrong size: this part is ${m.partSize}, the node is ${m.nodeSize}. Fit an adapter.` : 'Slots in between: the parts beyond it move out to make room.';
      hint.style.fill = m ? 0xff8a80 : COLOURS.ok;
      // Centred above the pointer, kept in the gap between the two panels.
      const vw = view().width;
      const left = Math.min(PANEL_INSETS.left, vw * 0.3) + 8;
      const right = vw - Math.min(PANEL_INSETS.right, vw * 0.35) - 8;
      const x = Math.max(left, Math.min(pointer.x - hint.width / 2, right - hint.width));
      hint.anchor.set(0, 1);
      hint.position.set(x, Math.max(pointer.y - 28, PANEL_INSETS.top + 16));
      hint.visible = true;
    } else {
      hint.visible = false;
    }
  };

  /** Centre-of-mass marker (quartered disc) and the liftoff centre of thrust with its thrust line. */
  const drawMarkers = () => {
    markers.clear();
    const report = store.report.value;
    if (!report.com) return;
    const r = 8 / cam.ppm;
    const { x, y } = report.com;
    markers.circle(x, -y, r).fill({ color: COLOURS.comLight }).stroke({ width: 1.5 / cam.ppm, color: COLOURS.comDark });
    for (const a0 of [0, Math.PI]) {
      markers.moveTo(x, -y).arc(x, -y, r, a0, a0 + Math.PI / 2).closePath().fill({ color: COLOURS.comDark });
    }
    const b = report.balance.find((s) => s.stage === 0) ?? report.balance[0];
    if (!b) return;
    const off = Math.abs(b.offset) > 0.05;
    const colour = off ? COLOURS.bad : COLOURS.cot;
    // The thrust line, drawn from the centre of thrust up past the centre of mass.
    const top = Math.max(b.com.y, b.cot.y) + 1;
    markers.moveTo(b.cot.x, -b.cot.y).lineTo(b.cot.x, -top).stroke({ width: 2 / cam.ppm, color: colour, alpha: 0.8 });
    const s = 7 / cam.ppm;
    markers
      .poly([b.cot.x, -b.cot.y - s * 1.2, b.cot.x + s, -b.cot.y + s * 0.6, b.cot.x - s, -b.cot.y + s * 0.6], true)
      .fill({ color: colour })
      .stroke({ width: 1.5 / cam.ppm, color: COLOURS.comDark });
  };

  const drawOverlay = () => {
    overlay.clear();
    const d = store.design.value;
    const held = store.held.value;
    // Free stack nodes the held part could use.
    if (held) {
      const byId = new Map(d.parts.map((p) => [p.id, p]));
      const r = 4 / cam.ppm;
      for (const t of stackTargets(d, catalogue, held)) {
        if (t.attach.kind !== 'stack') continue;
        const parent = byId.get(t.parentId)!;
        const node = getPartDef(catalogue, parent.defId).attachNodes.find((n) => n.id === (t.attach as { parentNode: string }).parentNode)!;
        overlay.circle(parent.pos.x + node.pos.x, -(parent.pos.y + node.pos.y), r);
      }
      overlay.fill({ color: COLOURS.node, alpha: 0.85 });
      // Free nodes of the wrong size: hollow, grey.
      for (const n of mismatchedNodes(d, catalogue, held)) overlay.circle(n.x, -n.y, r);
      overlay.stroke({ width: 1.5 / cam.ppm, color: COLOURS.mismatch, alpha: 0.9 });
    }
    // Hovered part (what a click would pick up) and parts highlighted from the staging list.
    const ids = new Set(store.highlight.value);
    if (!held && pointer.inside && !pan) {
      const hit = partAt(d, catalogue, toWorld(pointer.x, pointer.y));
      if (hit) ids.add(hit);
    }
    if (ids.size) {
      for (const p of d.parts) if (ids.has(p.id)) boxPath(overlay, p.defId, p.pos);
      overlay.stroke({ width: 2 / cam.ppm, color: COLOURS.highlight });
    }
    drawGhost();
  };

  const frame = () => {
    if (store.fitRequest.value !== lastFit) {
      lastFit = store.fitRequest.value;
      fit();
    }
    const d = store.design.value;
    if (d !== drawnDesign) {
      drawnDesign = d;
      rocket?.destroy({ children: true });
      rocket = buildVesselContainer(d.parts, catalogue);
      world.addChildAt(rocket, 0);
    }
    const origin = toScreen({ x: 0, y: 0 });
    world.position.set(origin.x, origin.y);
    world.scale.set(cam.ppm);
    drawGrid();
    drawGround();
    drawOverlay();
    drawMarkers();
    canvas.style.cursor = pan ? 'grabbing' : store.held.value ? 'copy' : 'default';
  };

  return {
    frame,
    beginPaletteDrag(defId, clientX, clientY) {
      store.pickFromPalette(defId);
      const r = canvas.getBoundingClientRect();
      grab = { sx: clientX - r.left, sy: clientY - r.top, moved: false };
    },
    fit,
    toScreen,
    toWorld,
    destroy() {
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('contextmenu', onContextMenu);
      canvas.removeEventListener('pointerleave', onLeave);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      canvas.style.cursor = 'default';
    },
  };
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}
