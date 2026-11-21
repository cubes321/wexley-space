import type { PartDef } from '../../core/types';

const hex = (c: number) => '#' + c.toString(16).padStart(6, '0');

/** A part's picture as inline SVG, drawn from the same polygons the Pixi renderer uses. */
export function PartIcon(props: { def: PartDef; size?: number; flip?: boolean }) {
  const { def, size = 44, flip = false } = props;
  const { w, h } = def.size;
  const pad = Math.max(w, h) * 0.08;
  const span = Math.max(w, h) + pad * 2;
  const sx = flip ? -1 : 1;
  return (
    <svg
      width={size}
      height={size}
      viewBox={`${-span / 2} ${-span / 2} ${span} ${span}`}
      aria-hidden="true"
      style={{ display: 'block', flex: 'none' }}
    >
      {def.shape.polys.map((poly, i) => {
        const pts: string[] = [];
        for (let k = 0; k < poly.points.length; k += 2) {
          pts.push(`${(poly.points[k] * sx).toFixed(3)},${(-poly.points[k + 1]).toFixed(3)}`);
        }
        return (
          <polygon
            key={i}
            points={pts.join(' ')}
            fill={hex(poly.fill)}
            stroke="#15181f"
            stroke-width={1}
            stroke-linejoin="round"
            vector-effect="non-scaling-stroke"
          />
        );
      })}
    </svg>
  );
}
