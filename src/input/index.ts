import type { ControlInput, WarpToKind } from '../core/types';
import { NEUTRAL_INPUT } from '../core/types';

/**
 * Keyboard and mouse-wheel input. Owned by Session 0 (not edited during Wave 1).
 *
 * Flight controls become a ControlInput via sample(), which the game loop calls once per
 * physics tick. Everything else (map toggle, escape) is delivered as a UI action.
 *
 *   W      throttle up          Z  full throttle       A  rotate counter-clockwise
 *   S      throttle down        X  cut throttle        D  rotate clockwise
 *   Space  stage                T  cycle SAS           ,  .   time warp down / up
 *   M      toggle map           Esc  back / menu       wheel  zoom (scenes read it)
 *   [  ]   previous / next vessel within 2 km (S11; a UI action, the scene asks the world)
 *
 * Ctrl and Alt are deliberately unused: Ctrl+W / Ctrl+T / Ctrl+D belong to the browser.
 * Keys pressed with Ctrl, Alt or Meta held are ignored.
 */

export type UiAction = 'toggleMap' | 'escape' | 'prevVessel' | 'nextVessel';

const isTyping = (e: KeyboardEvent): boolean => {
  const t = e.target as HTMLElement | null;
  return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
};

export class InputManager {
  private down = new Set<string>();
  private edges = new Set<string>();
  private wheel = 0;
  /** Warp steps requested by on-screen buttons, delivered with the next sample. */
  private queuedWarp = 0;
  /** A warp-to request from an on-screen button (null cancels), delivered with the next sample. */
  private queuedWarpTo: WarpToKind | null | undefined = undefined;
  private listeners = new Map<UiAction, Set<() => void>>();
  private cleanup: (() => void)[] = [];

  constructor(target: Window = window) {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isTyping(e) || e.ctrlKey || e.altKey || e.metaKey) return;
      if (e.code === 'Space') e.preventDefault();
      if (!e.repeat) {
        this.edges.add(e.code);
        if (e.code === 'KeyM') this.emit('toggleMap');
        if (e.code === 'Escape') this.emit('escape');
        if (e.code === 'BracketLeft') this.emit('prevVessel');
        if (e.code === 'BracketRight') this.emit('nextVessel');
      }
      this.down.add(e.code);
    };
    const onKeyUp = (e: KeyboardEvent) => this.down.delete(e.code);
    const onBlur = () => this.down.clear();
    const onWheel = (e: WheelEvent) => {
      this.wheel += e.deltaY;
    };
    target.addEventListener('keydown', onKeyDown);
    target.addEventListener('keyup', onKeyUp);
    target.addEventListener('blur', onBlur);
    target.addEventListener('wheel', onWheel, { passive: true });
    this.cleanup.push(
      () => target.removeEventListener('keydown', onKeyDown),
      () => target.removeEventListener('keyup', onKeyUp),
      () => target.removeEventListener('blur', onBlur),
      () => target.removeEventListener('wheel', onWheel),
    );
  }

  /** Is a key (KeyboardEvent.code) currently held? */
  isDown(code: string): boolean {
    return this.down.has(code);
  }

  /**
   * Flight controls for one physics tick. Held keys are reported every call; edge-triggered
   * actions (stage, SAS cycle, warp, throttle snap) are reported once and then cleared.
   */
  sample(): ControlInput {
    const held = (...codes: string[]) => codes.some((c) => this.down.has(c));
    const edge = (code: string) => this.edges.has(code);
    const up = held('KeyW');
    const downKey = held('KeyS');
    const input: ControlInput = {
      rotate: (held('KeyA') ? 1 : 0) - (held('KeyD') ? 1 : 0),
      throttleRate: (up ? 1 : 0) - (downKey ? 1 : 0),
      throttleSet: edge('KeyZ') ? 1 : edge('KeyX') ? 0 : null,
      stage: edge('Space'),
      sasCycle: edge('KeyT'),
      sasMode: null,
      warpStep: this.takeWarp(edge('Period') ? 1 : edge('Comma') ? -1 : 0),
    };
    if (this.queuedWarpTo !== undefined) {
      input.warpTo = this.queuedWarpTo;
      this.queuedWarpTo = undefined;
    }
    this.edges.clear();
    return input;
  }

  /**
   * Input for scenes where the player is not flying (hub, tracking station): neutral flight
   * controls, only the time-warp request (keys and on-screen buttons) gets through.
   */
  sampleWarpOnly(): ControlInput {
    const step = this.edges.has('Period') ? 1 : this.edges.has('Comma') ? -1 : 0;
    this.edges.clear();
    return { ...NEUTRAL_INPUT, warpStep: this.takeWarp(step) };
  }

  /** Ask for a warp step (+1 faster, -1 slower) from a button; delivered with the next sample. */
  queueWarp(step: 1 | -1): void {
    this.queuedWarp += step;
  }

  /** Ask to warp to just before the next apoapsis, periapsis or node burn (null: stop warping to it). */
  queueWarpTo(kind: WarpToKind | null): void {
    this.queuedWarpTo = kind;
  }

  /** The key's warp step plus one queued step (the world takes one step per tick). */
  private takeWarp(keyStep: -1 | 0 | 1): -1 | 0 | 1 {
    if (keyStep !== 0) return keyStep;
    if (this.queuedWarp === 0) return 0;
    const step = this.queuedWarp > 0 ? 1 : -1;
    this.queuedWarp -= step;
    return step;
  }

  /**
   * Forget pending edge-triggered presses. The app calls this every frame in which the world
   * is not being stepped (builder, paused), so a Space pressed there cannot fire a stage later.
   */
  drain(): void {
    this.edges.clear();
    this.queuedWarp = 0;
    this.queuedWarpTo = undefined;
  }

  /** Accumulated wheel movement since the last call (positive = scroll down = zoom out). */
  consumeWheel(): number {
    const w = this.wheel;
    this.wheel = 0;
    return w;
  }

  /** Subscribe to a UI action. Returns an unsubscribe function. */
  on(action: UiAction, cb: () => void): () => void {
    let set = this.listeners.get(action);
    if (!set) this.listeners.set(action, (set = new Set()));
    set.add(cb);
    return () => set.delete(cb);
  }

  private emit(action: UiAction): void {
    // Copy first: a handler may switch scene, which unsubscribes and subscribes listeners.
    for (const cb of [...(this.listeners.get(action) ?? [])]) cb();
  }

  dispose(): void {
    for (const fn of this.cleanup) fn();
    this.cleanup = [];
  }
}
