import { useEffect, useState } from 'preact/hooks';
import type { SceneName } from './scene';

/**
 * Measuring the flight scene's HUD from outside it (S15; shared with Flight Training): the app's
 * overlay cards place themselves around the HUD's panels rather than reaching into the HUD.
 */

export type Box = { left: number; top: number; right: number; bottom: number };

/**
 * Rectangles of the scene's HUD panels (`[data-scene=…] <selector>`; a `doc:` prefix looks in the
 * whole page), re-measured every animation frame and handed back only when they change. The HUD
 * belongs to the flight and map scenes, so the app looks at it rather than reaching into it: the
 * overlay places itself around the panels.
 */
export function useHudBoxes(scene: SceneName | null, selectors: string[]): Record<string, Box | null> {
  const [boxes, setBoxes] = useState<Record<string, Box | null>>({});
  const key = selectors.join('|');
  useEffect(() => {
    let raf = 0;
    let last = '';
    const tick = () => {
      const out: Record<string, Box | null> = {};
      for (const s of selectors) {
        const el = !scene ? null : s.startsWith('doc:') ? document.querySelector(s.slice(4)) : document.querySelector(`[data-scene="${scene}"] ${s}`);
        const r = el && getComputedStyle(el).display !== 'none' ? el.getBoundingClientRect() : null;
        out[s] = r && r.width > 0 ? { left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom) } : null;
      }
      const sig = JSON.stringify(out);
      if (sig !== last) {
        last = sig;
        setBoxes(out);
      }
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [scene, key]);
  return boxes;
}

/**
 * What an onboarding card keeps clear of: the top-left readouts, the bottom-left key help, the
 * navball, the flight scene's own recover prompt (`.wxa-hint`); and it hides under any dialog
 * (`.wxa-backdrop`: the Esc menu, the incident report, the post-flight memo, the launch prompts).
 */
export const HINT_AVOID = ['.wx-telemetry', '.wx-keys', '.wx-instruments', '.wxa-hint', 'doc:.wxa-backdrop'];

/**
 * Where an onboarding card sits over the flight and map scenes: bottom left, above the key help
 * (shown on large windows), below the telemetry panel, left of the navball; the toasts are bottom
 * right. At 800 x 450 that is x 12-302, y 225-438 (telemetry ends at 215, the navball starts at 314).
 */
export function hintPlace(b: Record<string, Box | null>): Record<string, string> {
  const h = window.innerHeight;
  const keys = b['.wx-keys'];
  const bottom = keys ? h - keys.top + 8 : 12;
  const navLeft = b['.wx-instruments']?.left ?? window.innerWidth / 2 - 86;
  const teleBottom = b['.wx-telemetry']?.bottom ?? 0;
  let width = Math.max(180, Math.min(300, navLeft - 12 - 12));
  // The recover prompt is centred 150 px up and can be wide: stay left of it.
  const prompt = b['.wxa-hint'];
  if (prompt && prompt.left < 12 + width + 8) width = Math.max(160, prompt.left - 12 - 10);
  const maxHeight = Math.max(140, h - bottom - teleBottom - 10);
  return { left: '12px', bottom: `${bottom}px`, width: `${width}px`, maxHeight: `${maxHeight}px`, overflowY: 'auto', ...(width < 240 ? { fontSize: '11.5px', lineHeight: '1.3' } : {}) };
}
