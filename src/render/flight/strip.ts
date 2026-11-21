import { Mesh, MeshGeometry, Texture } from 'pixi.js';

/**
 * A band between two polylines with the same number of points ("outer" and "inner"), drawn as
 * one mesh of quads. Used for the terrain fill and the atmosphere rim.
 *
 * Why a mesh: a Graphics polygon is re-triangulated (earcut) on every change, which for a
 * thousand-point limb redrawn every frame costs several milliseconds per polygon. Here the
 * triangles are fixed (quad k joins points k and k+1 of both edges), so a frame only rewrites
 * vertex positions in place.
 *
 * UVs: u runs 0..1 along the band, v is `vOuter` on the outer edge and `vInner` on the inner,
 * so a 1D gradient texture shades across the band.
 */
export class StripMesh {
  readonly mesh: Mesh;
  private geometry: MeshGeometry;
  private count = -1;
  private vOuter = NaN;
  private vInner = NaN;

  constructor(texture: Texture = Texture.WHITE) {
    this.geometry = new MeshGeometry({
      positions: new Float32Array(8),
      uvs: new Float32Array(8),
      indices: new Uint32Array(6),
    });
    this.mesh = new Mesh({ geometry: this.geometry, texture });
  }

  /** `outer` and `inner` are flat [x0, y0, x1, y1, ...] screen-space arrays of equal length. */
  set(outer: ArrayLike<number>, inner: ArrayLike<number>, vOuter = 0, vInner = 1): void {
    const n = Math.min(outer.length, inner.length) >> 1;
    if (n < 2) {
      this.mesh.visible = false;
      return;
    }
    this.mesh.visible = true;
    const g = this.geometry;
    if (n !== this.count) {
      this.count = n;
      const idx = new Uint32Array((n - 1) * 6);
      for (let k = 0; k < n - 1; k++) {
        const o = 2 * k;
        idx.set([o, o + 1, o + 2, o + 1, o + 3, o + 2], 6 * k);
      }
      g.positions = new Float32Array(n * 4);
      g.uvs = new Float32Array(n * 4);
      g.indices = idx;
      this.vOuter = NaN; // force the UVs to be written below
    }
    if (vOuter !== this.vOuter || vInner !== this.vInner) {
      this.vOuter = vOuter;
      this.vInner = vInner;
      const uvs = g.uvs;
      for (let k = 0; k < n; k++) {
        const u = k / (n - 1);
        uvs[4 * k] = u;
        uvs[4 * k + 1] = vOuter;
        uvs[4 * k + 2] = u;
        uvs[4 * k + 3] = vInner;
      }
      g.attributes.aUV.buffer.update();
    }
    const pos = g.positions;
    for (let k = 0; k < n; k++) {
      pos[4 * k] = outer[2 * k];
      pos[4 * k + 1] = outer[2 * k + 1];
      pos[4 * k + 2] = inner[2 * k];
      pos[4 * k + 3] = inner[2 * k + 1];
    }
    g.attributes.aPosition.buffer.update();
  }

  hide(): void {
    this.mesh.visible = false;
  }
}

/**
 * A 1 x N gradient texture, white with alpha = profile(v) for v in 0..1 (v = 0 at the top row).
 * Tint the mesh to colour it.
 */
export function gradientTexture(profile: (v: number) => number, size = 128): Texture {
  const canvas = document.createElement('canvas');
  canvas.width = 1;
  canvas.height = size;
  const c2d = canvas.getContext('2d')!;
  const img = c2d.createImageData(1, size);
  for (let i = 0; i < size; i++) {
    const a = Math.max(0, Math.min(1, profile(i / (size - 1))));
    img.data.set([255, 255, 255, Math.round(a * 255)], i * 4);
  }
  c2d.putImageData(img, 0, 0);
  return Texture.from(canvas);
}
