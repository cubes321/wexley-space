import { drawFace, faceOf, FACE_BOX, type Shape } from '../../portraits/face';

/**
 * A crew member's staff-ID photo as SVG (S15). The face is data from `src/career/portraits`; this
 * only turns its shapes into SVG elements. `muted` greys it out (the memorial wall).
 */
export function Portrait({ id, size = 64, muted = false, title }: { id: string; size?: number; muted?: boolean; title?: string }) {
  const shapes = drawFace(faceOf(id));
  return (
    <svg
      class="wxs-portrait"
      data-portrait={id}
      width={size}
      height={(size * FACE_BOX.h) / FACE_BOX.w}
      viewBox={`0 0 ${FACE_BOX.w} ${FACE_BOX.h}`}
      role="img"
      aria-label={title ?? 'Staff photo'}
      style={muted ? { filter: 'grayscale(1) contrast(0.9)', opacity: 0.85 } : undefined}
    >
      {shapes.map((s, i) => shape(s, i))}
    </svg>
  );
}

function shape(s: Shape, key: number) {
  const paint = {
    fill: s.fill ?? 'none',
    stroke: s.stroke,
    'stroke-width': s.width,
    'stroke-linecap': 'round' as const,
    'stroke-linejoin': 'round' as const,
    opacity: s.opacity,
  };
  switch (s.kind) {
    case 'rect':
      return <rect key={key} x={s.x} y={s.y} width={s.w} height={s.h} rx={s.r} {...paint} />;
    case 'ellipse':
      return <ellipse key={key} cx={s.cx} cy={s.cy} rx={s.rx} ry={s.ry} {...paint} />;
    case 'path':
      return <path key={key} d={s.d} {...paint} />;
  }
}
