import { useState } from 'preact/hooks';
import type { PartDef } from '../../core/types';
import type { BuilderStore } from '../../scenes/builder/store';
import { CATEGORY_LABELS, CATEGORY_ORDER, detailLines, fmtFunds, fmtTonnes, keyStat } from './format';
import { PartIcon } from './PartIcon';

/**
 * The part palette, grouped by category. Press on a card to pick the part up (then click on the
 * rocket to place it, or drag it straight there). Pressing on the palette while holding a part
 * throws it away.
 *
 * Career mode (S12): each card shows its price, and a part the career's tech module has not
 * unlocked is shown greyed with a padlock and cannot be picked up. In sandbox nothing changes.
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
  const career = store.career();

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
                {list.map((def) => {
                  const locked = career?.lockedReason(def.id) ?? null;
                  return (
                    <button
                      key={def.id}
                      type="button"
                      class={'wxb-card' + (heldDef === def.id && held?.fresh ? ' wxb-active' : '') + (locked ? ' wxb-locked' : '')}
                      data-part={def.id}
                      data-locked={locked ? 'true' : undefined}
                      title={locked ?? def.description}
                      onPointerDown={(e) => {
                        if (e.button !== 0) return;
                        e.stopPropagation();
                        e.preventDefault();
                        if (locked) {
                          store.message.value = { text: `${def.name}: ${locked}`, kind: 'error' };
                          return;
                        }
                        onGrab(def.id, e.clientX, e.clientY);
                      }}
                      onPointerEnter={() => setInfo(def)}
                      onPointerLeave={() => setInfo((cur) => (cur === def ? null : cur))}
                    >
                      <PartIcon def={def} size={40} />
                      <span class="wxb-card-text">
                        <span class="wxb-card-name">{def.name}</span>
                        <span class="wxb-card-stat">
                          {career && <span class="wxb-price" data-price={def.id}>{fmtFunds(career.partPrice(def))} · </span>}
                          {fmtTonnes(def.dryMass + (def.resources.liquid ?? 0) + (def.resources.solid ?? 0))} · {keyStat(def)}
                        </span>
                      </span>
                      {locked && <span class="wxb-lock" aria-label="Locked">🔒</span>}
                    </button>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
      <footer class="wxb-info">
        {info ? (
          <>
            <div class="wxb-info-name">{info.name}</div>
            {career && <div class="wxb-info-line wxb-price">Price {fmtFunds(career.partPrice(info))}{career.lockedReason(info.id) ? ' · locked' : ''}</div>}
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
