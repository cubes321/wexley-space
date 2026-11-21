import { describe, expect, it } from 'vitest';
import { drawFace, faceOf, FACE_BOX, hashId, shade } from './face';

describe('staff-ID portraits', () => {
  it('the same id always gives the same face and the same drawing', () => {
    for (const id of ['crew-1', 'crew-2', 'crew-77']) {
      expect(faceOf(id)).toEqual(faceOf(id));
      expect(JSON.stringify(drawFace(faceOf(id)))).toBe(JSON.stringify(drawFace(faceOf(id))));
    }
  });

  it('different ids give different faces, with variety in every feature', () => {
    const faces = Array.from({ length: 60 }, (_, i) => faceOf(`crew-${i + 1}`));
    expect(new Set(faces.map((f) => JSON.stringify(f))).size).toBe(60);
    // Neighbouring ids differ (the founding crew are crew-1 .. crew-4).
    for (let i = 1; i < 4; i++) expect(faceOf(`crew-${i}`)).not.toEqual(faceOf(`crew-${i + 1}`));
    for (const k of ['head', 'hair', 'skin', 'glasses', 'mouth', 'lanyard'] as const) expect(new Set(faces.map((f) => f[k])).size, k).toBeGreaterThan(2);
    expect(faces.some((f) => f.vest !== null)).toBe(true);
    expect(faces.some((f) => f.vest === null)).toBe(true);
    expect(faces.some((f) => f.facialHair !== 'none')).toBe(true);
  });

  it('draws plain shapes inside the box with valid colours', () => {
    const colour = /^#[0-9a-f]{6}$/;
    for (let i = 0; i < 40; i++) {
      const shapes = drawFace(faceOf(`crew-${i}`));
      expect(shapes[0]).toMatchObject({ kind: 'rect', x: 0, y: 0, w: FACE_BOX.w, h: FACE_BOX.h });
      for (const s of shapes) {
        if (s.fill) expect(s.fill).toMatch(colour);
        if (s.stroke) expect(s.stroke).toMatch(colour);
        if (s.kind === 'path') expect(s.d).not.toMatch(/NaN|undefined/);
        if (s.kind === 'ellipse') expect(Number.isFinite(s.cx + s.cy + s.rx + s.ry)).toBe(true);
      }
    }
  });

  it('helpers: a stable hash and a colour shade', () => {
    expect(hashId('crew-1')).toBe(hashId('crew-1'));
    expect(hashId('crew-1')).not.toBe(hashId('crew-2'));
    expect(shade('#808080', 0.5)).toBe('#404040');
    expect(shade('#ffffff', 2)).toBe('#ffffff');
  });
});
