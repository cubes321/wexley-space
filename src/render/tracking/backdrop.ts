import { Graphics } from 'pixi.js';
import { makeRng } from '../../core/math/rng';
import type { StarSystem } from '../../core/types';

/**
 * Still backdrops for the screens that are not a flight (S11): a starfield, optionally with the
 * home world's limb rising from the bottom (start screen, hub), or a plain starfield with a faint
 * plotting grid (tracking station). Redrawn only when the screen size changes.
 */
export class Backdrop {
  readonly graphics = new Graphics();
  private drawnFor = '';

  constructor(
    private readonly system: StarSystem,
    private readonly style: 'limb' | 'grid',
  ) {}

  draw(width: number, height: number): void {
    const key = `${width}x${height}`;
    if (key === this.drawnFor) return;
    this.drawnFor = key;
    const g = this.graphics;
    g.clear();
    const rng = makeRng(4242);
    for (let i = 0; i < 260; i++) {
      const x = rng() * width;
      const y = rng() * height;
      const r = rng() < 0.08 ? 1.6 : 0.9;
      g.circle(x, y, r).fill({ color: 0xe9e4d8, alpha: 0.25 + 0.6 * rng() });
    }
    if (this.style === 'grid') {
      const step = 64;
      for (let x = (width % step) / 2; x < width; x += step) g.moveTo(x, 0).lineTo(x, height);
      for (let y = (height % step) / 2; y < height; y += step) g.moveTo(0, y).lineTo(width, y);
      g.stroke({ width: 1, color: 0x6fb4e8, alpha: 0.06 });
      return;
    }
    const home = this.system.bodies[this.system.launchSite.bodyId];
    const R = Math.max(width, height) * 1.6;
    const cx = width * 0.62;
    const cy = height + R - height * 0.2;
    g.circle(cx, cy, R + 26).fill({ color: home.atmosphere?.colour ?? 0x6fb4e8, alpha: 0.18 });
    g.circle(cx, cy, R + 10).fill({ color: home.atmosphere?.colour ?? 0x6fb4e8, alpha: 0.3 });
    g.circle(cx, cy, R).fill(home.terrain?.colour ?? home.colour);
  }

  destroy(): void {
    this.graphics.destroy();
  }
}
