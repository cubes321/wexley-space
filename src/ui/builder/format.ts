import type { PartCategory, PartDef } from '../../core/types';

/** Number formatting for the builder panels. */

const int = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 0 });

export const fmtInt = (v: number) => int.format(Math.round(v));
export const fmtKg = (kg: number) => `${fmtInt(kg)} kg`;
export const fmtTonnes = (kg: number) => `${(kg / 1000).toFixed(kg < 10_000 ? 2 : 1)} t`;
export const fmtMs = (v: number) => `${fmtInt(v)} m/s`;
export const fmtKn = (n: number) => `${fmtInt(n / 1000)} kN`;
export const fmtTwr = (v: number) => v.toFixed(2);
export const fmtM = (v: number) => `${v.toFixed(1)} m`;

export function fmtTime(s: number): string {
  if (!isFinite(s) || s <= 0) return '–';
  const m = Math.floor(s / 60);
  const sec = Math.round(s - m * 60);
  return m > 0 ? `${m}m ${String(sec).padStart(2, '0')}s` : `${sec}s`;
}

export const CATEGORY_LABELS: Record<PartCategory, string> = {
  command: 'Command & Oversight',
  tank: 'Propellant Reserves',
  engine: 'Propulsion',
  decoupler: 'Restructuring',
  structural: 'Structural',
  aero: 'Aerodynamics',
  landing: 'Landing',
  utility: 'Utility',
};

export const CATEGORY_ORDER: PartCategory[] = [
  'command', 'tank', 'engine', 'decoupler', 'structural', 'aero', 'landing', 'utility',
];

/** One short line of the most useful numbers for a palette card. */
export function keyStat(def: PartDef): string {
  if (def.engine) {
    const e = def.engine;
    return `${fmtKn(e.thrustVac)} · Isp ${e.ispSL}/${e.ispVac} s${e.propellant === 'solid' ? ' · solid' : ''}`;
  }
  const fuel = (def.resources.liquid ?? 0) + (def.resources.solid ?? 0);
  if (fuel > 0) return `${fmtInt(fuel)} kg propellant`;
  if (def.parachute) return `Parachute · safe below ${def.parachute.maxSafeSpeed} m/s`;
  if (def.landingLeg) return `Landing leg · touchdown up to ${def.landingLeg.maxTouchdownSpeed} m/s`;
  if (def.decoupler) return def.radialAttachable ? 'Radial separation' : 'Stack separation';
  if (def.reactionWheel) return `Torque ${fmtInt(def.reactionWheel.torque / 1000)} kN·m`;
  if (def.radialAttachable) return 'Side-mounted';
  return `${def.size.w.toFixed(1)} m wide`;
}

/** 'S', 'M', or 'M above, S below' for a part with differently sized nodes. */
export function stackSizeLabel(def: PartDef): string {
  const top = def.attachNodes.find((n) => n.pos.y > 0)?.size ?? (def.attachNodes.some((n) => n.pos.y > 0) ? 'S' : null);
  const bottom = def.attachNodes.find((n) => n.pos.y < 0)?.size ?? (def.attachNodes.some((n) => n.pos.y < 0) ? 'S' : null);
  if (top && bottom && top !== bottom) return `${top} above, ${bottom} below`;
  return `size ${top ?? bottom ?? 'S'}`;
}

/** Detailed stat lines for the palette's info box. */
export function detailLines(def: PartDef): string[] {
  const lines = [`Mass ${fmtKg(def.dryMass + (def.resources.liquid ?? 0) + (def.resources.solid ?? 0))}` +
    (def.resources.liquid || def.resources.solid ? ` (dry ${fmtKg(def.dryMass)})` : ''),
    `Size ${def.size.w} × ${def.size.h} m · crash ${def.crashTolerance} m/s`];
  if (def.engine) {
    const e = def.engine;
    lines.push(`Thrust ${fmtKn(e.thrustVac)} vac · Isp ${e.ispSL} s SL / ${e.ispVac} s vac`);
    lines.push(e.throttleable ? `Throttleable · gimbal ${((e.gimbal * 180) / Math.PI).toFixed(0)}°` : 'Not throttleable: burns until empty');
  }
  if (def.reactionWheel) lines.push(`Reaction wheel ${fmtInt(def.reactionWheel.torque)} N·m`);
  if (def.parachute) lines.push(`Deployed drag area ${def.parachute.deployedCdA} m²`);
  if (def.landingLeg) {
    lines.push(`Deploys with its stage in ${def.landingLeg.deployTime} s · absorbs ${def.landingLeg.maxTouchdownSpeed} m/s touchdowns`);
  }
  const attach: string[] = [];
  if (def.attachNodes.length) attach.push(`stacks (${stackSizeLabel(def)})`);
  if (def.radialAttachable) attach.push('mounts on sides');
  if (def.acceptsRadial) attach.push('takes side-mounted parts');
  if (attach.length) lines.push(attach.join(' · '));
  return lines;
}

/** Career money in the house style ("§19,900"). (S12) */
export { formatFunds as fmtFunds } from '../../career/economy';
