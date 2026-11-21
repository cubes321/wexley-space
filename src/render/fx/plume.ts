/**
 * Engine plume shape, as numbers. Pure; `src/render/flight/vessels.ts` draws it.
 *
 * At sea level the exhaust is held in by the air: a short, tight, bright plume with a train of
 * shock diamonds. As the air thins the plume lengthens and fans out; in vacuum it is a broad,
 * faint bell with no diamonds.
 */

export interface PlumeShape {
  /** Length (m) from the nozzle exit. */
  length: number;
  /** Width (m) at the widest point of the outer layer. */
  spread: number;
  /** Opacity of the outer layer and of the wide vacuum bloom (0 at sea level). */
  outerAlpha: number;
  bloomAlpha: number;
  /** Shock diamonds: how many, spacing (m) and how bright (0..1). */
  diamonds: number;
  diamondSpacing: number;
  diamondAlpha: number;
}

/**
 * @param nozzle nozzle width (m), @param height engine part height (m), @param level throttle 0..1,
 * @param pressureAtm ambient pressure, @param solid a solid motor (denser, brighter, more diamonds).
 */
export function plumeShape(
  nozzle: number,
  height: number,
  level: number,
  pressureAtm: number,
  solid: boolean,
  out: PlumeShape = { length: 0, spread: 0, outerAlpha: 0, bloomAlpha: 0, diamonds: 0, diamondSpacing: 0, diamondAlpha: 0 },
): PlumeShape {
  const air = Math.min(1, Math.max(0, pressureAtm));
  const vac = 1 - air;
  const lv = Math.min(1, Math.max(0, level));
  out.length = height * (1.0 + 3.2 * lv) * (1 + 1.6 * vac) * (solid ? 1.25 : 1);
  out.spread = nozzle * (0.35 + 2.8 * vac * vac + 0.6 * vac) * (0.7 + 0.3 * lv);
  out.outerAlpha = 0.3 + 0.45 * air;
  out.bloomAlpha = 0.16 * vac * lv;
  // Diamonds appear only in thick air (fade out by ~0.35 atm) and at a decent throttle.
  const thick = Math.min(1, Math.max(0, (air - 0.35) / 0.5));
  out.diamonds = thick > 0 && lv > 0.15 ? Math.round((solid ? 3 : 4) + 2 * lv * thick) : 0;
  out.diamondSpacing = nozzle * (0.75 + 0.35 * lv);
  out.diamondAlpha = thick * (0.45 + 0.4 * lv);
  return out;
}
