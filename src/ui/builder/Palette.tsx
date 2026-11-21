import { useState } from 'preact/hooks';
import type { PartDef } from '../../core/types';
import type { BuilderStore } from '../../scenes/builder/store';
import { CATEGORY_LABELS, CATEGORY_ORDER, detailLines, fmtTonnes, keyStat } from './format';
import { PartIcon } from './PartIcon';

/**
 * The part palette, grouped by category. Press on a card to pick the part up (then click on the
 * rocket to place it, or drag it straight there). Pressing on the palette while holding a part
 * throws it away.
 */
export function Palette(props: {
  store: BuilderStore;
  parts: PartDef[];
  onGrab: (defId: string, clientX: number, clientY: number) => void;
}) {
  const { store, parts, onGrab } = props;
  const [info, setInfo] = useState<PartDef | null>(null);
  const held = store.held.value;
  const heldDef = held ? held.parts[0].defId : null;

  const discard = (e: PointerEvent) => {
    if (e.button === 0 && store.held.value) store.discardHeld();
  };

  return (
    <aside class="wxb-panel wxb-palette" onPointerDown={discard}>
      <header class="wxb-title">Parts Requisition</header>
      <div class="wxb-scroll">
        {CATEGORY_ORDER.map((cat) => {
          const list = parts.filter((p) => p.category === cat);
          if (!list.length) return null;
          return (
            <section key={cat}>
              <div class="wxb-cat">{CATEGORY_LABELS[cat]}</div>
              <div class="wxb-cards">
                {list.map((def) => (
                  <button
                    key={def.id}
                    type="button"
                    class={'wxb-card' + (heldDef === def.id && held?.fresh ? ' wxb-active' : '')}
                    data-part={def.id}
                    title={def.description}
                    onPointerDown={(e) => {
                      if (e.button !== 0) return;
                      e.stopPropagation();
                      e.preventDefault();
                      onGrab(def.id, e.clientX, e.clientY);
                    }}
                    onPointerEnter={() => setInfo(def)}
                    onPointerLeave={() => setInfo((cur) => (cur === def ? null : cur))}
                  >
                    <PartIcon def={def} size={40} />
                    <span class="wxb-card-text">
                      <span class="wxb-card-name">{def.name}</span>
                      <span class="wxb-card-stat">
                        {fmtTonnes(def.dryMass + (def.resources.liquid ?? 0) + (def.resources.solid ?? 0))} · {keyStat(def)}
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            </section>
          );
        })}
      </div>
      <footer class="wxb-info">
        {info ? (
          <>
            <div class="wxb-info-name">{info.name}</div>
            <div class="wxb-info-desc">{info.description}</div>
            {detailLines(info).map((l) => (
              <div key={l} class="wxb-info-line">{l}</div>
            ))}
          </>
        ) : held ? (
          <div class="wxb-info-desc">Holding a part. Click the rocket to attach it, or click here to bin it.</div>
        ) : (
          <div class="wxb-info-desc">Hover over a part for its specification sheet.</div>
        )}
      </footer>
    </aside>
  );
}
