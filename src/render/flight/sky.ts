import { Container, Graphics } from 'pixi.js';
import { airDensity } from '../../core/bodies/atmosphere';
import type { AtmosphereDef, BodyDef, StarSystem } from '../../core/types';

/**
 * Sky background and stars.
 *
 * - Each world's sky follows its atmosphere: Brindle's blue; thick, high-pressure air (Veil,
 *   Bombast) glows with a deep warm haze towards the horizon; thin air (Ochre) gives a dimmer,
 *   dusty sky that darkens overhead; airless worlds have a hard black sky.
 *
 * - The sky colour blends from the body's sea-level atmosphere colour to space black by air
 *   density at the camera's altitude (`skyBrightness`). It also fades out as you zoom out far
 *   enough that the view is much larger than the atmosphere: then you are looking at the planet
 *   from "outside", and the atmosphere rim takes over (planet.ts).
 * - Stars sit at infinity: they turn with the camera but do not move with it. They fade in as
 *   the sky darkens.
 */

export const SPACE_COLOUR = 0x05070d;

const smoothstep = (t: number): number => {
  const c = t < 0 ? 0 : t > 1 ? 1 : t;
  return c * c * (3 - 2 * c);
};

/** Brightness of the sky (0 = black, 1 = sea-level colour) at an altitude. Pure. */
export function skyBrightness(body: BodyDef, altitude: number): number {
  const atm = body.atmosphere;
  if (!atm) return 0;
  const rel = airDensity(body, altitude) / atm.seaLevelDensity;
  if (rel <= 0) return 0;
  // A gentle curve so the sky stays blue through the lower atmosphere, then a soft cut-off
  // just below the top so there is no pop at the hard edge.
  const topFade = smoothstep((atm.height - altitude) / (0.15 * atm.height));
  return Math.min(1, Math.pow(rel, 0.35)) * topFade * pressureGlow(atm.seaLevelPressure);
}

/**
 * How bright a sky this much air can make (1 for one atmosphere or more): thin air scatters
 * less light, so Ochre's sky never gets as bright as Brindle's.
 */
export function pressureGlow(seaLevelPressure: number): number {
  return seaLevelPressure >= 1 ? 1 : 0.45 + 0.55 * Math.sqrt(Math.max(0, seaLevelPressure));
}

/** Haze towards the horizon for an atmosphere: colour and strength (1 = Brindle). Pure. */
export function hazeFor(atm: AtmosphereDef | null): { colour: number; strength: number; dust: number } {
  if (!atm) return { colour: 0xffffff, strength: 0, dust: 0 };
  const p = atm.seaLevelPressure;
  if (p > 2) {
    // Thick air: a heavy glow of the sky's own colour, stronger the denser it is.
    return { colour: mixColour(atm.colour, 0xfff0c8, 0.35), strength: Math.min(4, 1 + Math.log2(p)), dust: 0 };
  }
  if (p < 0.5) {
    // Thin, dusty air: a brownish haze low down and a sky that darkens overhead.
    return { colour: mixColour(atm.colour, 0xffe2c0, 0.25), strength: 2, dust: 1 - p };
  }
  return { colour: 0xffffff, strength: 1, dust: 0 };
}

/**
 * How much of the sky colour to keep at this zoom: 1 while the view is small compared with the
 * atmosphere's height, 0 once it is several atmospheres across.
 */
export function skyZoomFade(body: BodyDef, viewHalfHeight: number): number {
  const atm = body.atmosphere;
  if (!atm) return 0;
  const lo = atm.height * 0.5;
  const hi = atm.height * 4;
  if (viewHalfHeight <= lo) return 1;
  if (viewHalfHeight >= hi) return 0;
  return 1 - smoothstep(Math.log(viewHalfHeight / lo) / Math.log(hi / lo));
}

export function mixColour(a: number, b: number, t: number): number {
  const k = t < 0 ? 0 : t > 1 ? 1 : t;
  const ch = (shift: number) => Math.round(((a >> shift) & 255) * (1 - k) + ((b >> shift) & 255) * k);
  return (ch(16) << 16) | (ch(8) << 8) | ch(0);
}

/** Small deterministic generator for the star field (render-only; keeps screenshots stable). */
function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export class SkyRenderer {
  readonly container = new Container();
  private bg = new Graphics();
  private haze = new Graphics();
  private stars = new Graphics();
  private starsFor = '';
  /** Atmospheres by sky colour: `draw` is given only the colour, which identifies the world. */
  private atmospheres = new Map<number, AtmosphereDef>();

  constructor(system?: StarSystem) {
    this.container.addChild(this.bg, this.stars, this.haze);
    for (const b of Object.values(system?.bodies ?? {})) {
      if (b.atmosphere && !this.atmospheres.has(b.atmosphere.colour)) this.atmospheres.set(b.atmosphere.colour, b.atmosphere);
    }
  }

  /**
   * `brightness`: 0..1 sky colour amount (skyBrightness * skyZoomFade).
   * `screenRotation`: the camera's CCW world-to-screen rotation (stars turn with it).
   */
  draw(width: number, height: number, atmosphereColour: number, brightness: number, screenRotation: number): void {
    const colour = mixColour(SPACE_COLOUR, atmosphereColour, brightness);
    // Overdrawn by a margin: the whole scene layer is offset by camera shake.
    this.bg.clear().rect(-64, -64, width + 128, height + 128).fill(colour);

    // A brighter band towards the bottom of the screen, where the horizon usually is.
    this.haze.clear();
    if (brightness > 0.01) {
      const look = hazeFor(this.atmospheres.get(atmosphereColour) ?? null);
      const strength = look.strength || 1;
      const bands = 8;
      for (let i = 0; i < bands; i++) {
        const y = height * (0.45 + (0.55 * i) / bands);
        this.haze.rect(0, y, width, height - y).fill({ color: look.colour, alpha: 0.025 * strength * brightness });
      }
      // Thin air: the sky darkens towards the top of the screen.
      if (look.dust > 0) {
        for (let i = 0; i < bands; i++) {
          const y = height * (0.4 - (0.4 * i) / bands);
          this.haze.rect(0, 0, width, y).fill({ color: SPACE_COLOUR, alpha: 0.05 * look.dust * brightness });
        }
      }
    }

    const key = `${Math.round(width)}x${Math.round(height)}`;
    if (key !== this.starsFor) this.buildStars(width, height, key);
    this.stars.position.set(width / 2, height / 2);
    this.stars.rotation = -screenRotation;
    this.stars.alpha = Math.max(0, 1 - brightness * 2.2);
    this.stars.visible = this.stars.alpha > 0.01;
  }

  private buildStars(width: number, height: number, key: string): void {
    this.starsFor = key;
    const rand = lcg(20_260_521);
    const half = Math.hypot(width, height) / 2 + 4;
    const count = Math.round((4 * half * half) / 2600);
    this.stars.clear();
    for (let i = 0; i < count; i++) {
      const x = (rand() * 2 - 1) * half;
      const y = (rand() * 2 - 1) * half;
      const m = rand();
      const r = m > 0.97 ? 1.5 : m > 0.8 ? 1.0 : 0.65;
      const tint = rand() > 0.85 ? 0xffe2b8 : rand() > 0.7 ? 0xcfe0ff : 0xffffff;
      this.stars.circle(x, y, r).fill({ color: tint, alpha: 0.35 + 0.65 * rand() });
    }
  }
}
