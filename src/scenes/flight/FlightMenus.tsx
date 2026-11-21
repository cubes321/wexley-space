import type { Signal } from '@preact/signals';
import type { Memo } from '../../app/flightRecord';
import { FlightSettings } from '../../audio/FlightSettings';
import { APP_CSS, Buttons, MemoBody, Panel, type MenuItem } from '../../app/ui';

/**
 * The flight scene's own overlays (S5): the Esc menu, the flight-ended panel, and a hint to
 * recover a vessel that has landed back home. The scene owns the state; these only draw it.
 */

export interface FlightMenuModel {
  /** Esc menu open (the world is paused while it is). */
  menuOpen: Signal<boolean>;
  /** The flight has ended (vessel lost): memo, or null for "no vessel" with no record. */
  ended: Signal<{ memo: Memo | null } | null>;
  /** Show the "recover" hint (landed back on the home world after a flight). */
  recoverHint: Signal<string | null>;
}

export interface FlightMenuActions {
  resume(): void;
  quicksave(): void;
  quickload(): void;
  revertToLaunch(): void;
  revertToBuilder(): void;
  recover(): void;
  mainMenu(): void;
  /** Go to the builder without reverting (the world keeps whatever is in it). */
  toBuilder(): void;
  canRevertToLaunch: () => boolean;
  canRevertToBuilder: () => boolean;
  canRecover: () => boolean;
}

export function FlightMenus({ model, actions }: { model: FlightMenuModel; actions: FlightMenuActions }) {
  const ended = model.ended.value;
  const open = model.menuOpen.value;
  const hint = model.recoverHint.value;

  let body = null;
  if (ended) {
    const items: MenuItem[] = [
      { label: 'Revert to launch', primary: true, disabled: !actions.canRevertToLaunch(), onClick: actions.revertToLaunch },
      actions.canRevertToBuilder()
        ? { label: 'Revert to builder', onClick: actions.revertToBuilder }
        : { label: 'Back to builder', onClick: actions.toBuilder },
      { label: 'Main menu', onClick: actions.mainMenu },
    ];
    body = (
      <div class="wxa-backdrop">
        <Panel kicker="Flight ended" heading={ended.memo ? ended.memo.title : 'No vessel under management'}>
          {ended.memo ? (
            <MemoBody memo={ended.memo} />
          ) : (
            <p class="wxa-dim">There is nothing here to fly. The board suggests building something.</p>
          )}
          <Buttons items={items} />
          <FlightSettings />
        </Panel>
      </div>
    );
  } else if (open) {
    const items: MenuItem[] = [
      { label: 'Resume', key: 'Esc', primary: true, onClick: actions.resume },
      { label: 'Quicksave', key: 'F5', onClick: actions.quicksave },
      { label: 'Quickload', key: 'F9', onClick: actions.quickload },
      {
        label: 'Recover vessel',
        disabled: !actions.canRecover(),
        title: actions.canRecover() ? undefined : 'Only a vessel landed on Brindle can be recovered',
        onClick: actions.recover,
      },
      { label: 'Revert to launch', disabled: !actions.canRevertToLaunch(), onClick: actions.revertToLaunch },
      { label: 'Revert to builder', disabled: !actions.canRevertToBuilder(), onClick: actions.revertToBuilder },
      { label: 'Main menu', onClick: actions.mainMenu },
    ];
    body = (
      <div class="wxa-backdrop" onClick={(e) => e.target === e.currentTarget && actions.resume()}>
        <Panel kicker="Paused · Flight Operations" heading="Options under review">
          <Buttons items={items} />
        </Panel>
      </div>
    );
  } else if (hint) {
    body = (
      <div class="wxa-hint">
        <span>{hint}</span>
        <Buttons row items={[{ label: 'Recover vessel', primary: true, onClick: actions.recover }]} />
      </div>
    );
  }
  if (!body) return null;
  return (
    <div class="wxa" style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
      <style>{APP_CSS}</style>
      {body}
    </div>
  );
}
