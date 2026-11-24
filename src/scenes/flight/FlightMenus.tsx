import type { Signal } from '@preact/signals';
import type { Memo } from '../../app/flightRecord';
import { FlightSettings } from '../../audio/FlightSettings';
import { APP_CSS, Buttons, MemoBody, Panel, type MenuItem } from '../../app/ui';

/**
 * The flight scene's own overlays (S5, S11): the Esc menu, the flight-ended panel, the
 * "leave it behind?" question, and a hint to recover a vessel that has landed back home. The
 * scene owns the state; these only draw it. During Flight Training the Esc menu and the
 * flight-ended panel offer only Restart training and Main menu.
 */

export type LeaveTarget = 'hub' | 'tracking' | 'start';

export interface FlightMenuModel {
  /** Esc menu open (the world is paused while it is). */
  menuOpen: Signal<boolean>;
  /** The flight has ended (vessel lost): memo, or null for "no vessel" with no record. */
  ended: Signal<{ memo: Memo | null } | null>;
  /** Show the "recover" hint (landed back on the home world after a flight). */
  recoverHint: Signal<string | null>;
  /** Leaving would lose the vessel: ask first. */
  leaving: Signal<{ to: LeaveTarget; vesselName: string; reason: string } | null>;
}

export interface FlightMenuActions {
  resume(): void;
  quicksave(): void;
  quickload(): void;
  revertToLaunch(): void;
  revertToBuilder(): void;
  recover(): void;
  /** Leave the flight (the vessel stays in the world if it is stable; asks first if not). */
  leave(to: LeaveTarget): void;
  /** Leave anyway after the warning. */
  abandon(): void;
  cancelLeave(): void;
  canRevertToLaunch: () => boolean;
  canRevertToBuilder: () => boolean;
  canRecover: () => boolean;
  /** What "Revert to launch" will bring back, or null when it is not available. */
  revertNote: () => string | null;
  /** Flight Training is running: the menus offer only Restart training and Main menu. */
  training: () => boolean;
  /** Where Restart puts the player ("Back on the pad", "Back in orbit"). */
  trainingRestartPlace: () => string;
  restartTraining(): void;
}

export function FlightMenus({ model, actions }: { model: FlightMenuModel; actions: FlightMenuActions }) {
  const ended = model.ended.value;
  const open = model.menuOpen.value;
  const hint = model.recoverHint.value;
  const leaving = model.leaving.value;
  const revertNote = actions.revertNote();

  const training = actions.training();
  let body = null;
  if (training && (ended || open)) {
    const items: MenuItem[] = [
      ...(ended ? [] : [{ label: 'Resume', key: 'Esc', primary: true, onClick: actions.resume }]),
      { label: 'Restart training', primary: !!ended, onClick: actions.restartTraining },
      { label: 'Main menu', onClick: () => actions.leave('start') },
    ];
    body = (
      <div class="wxa-backdrop" onClick={(e) => !ended && e.target === e.currentTarget && actions.resume()}>
        <Panel kicker={ended ? 'Flight Training · Flight ended' : 'Paused · Flight Training'} heading={ended ? 'Training vehicle lost' : 'Options under review'}>
          <p class={ended ? undefined : 'wxa-note'}>
            {ended
              ? 'Intern One did not survive the lesson. Learning & Development has several more; restart and the instructions pick up from the first control.'
              : `Flight Training is a practice run: nothing is saved or charged. Restart puts Intern One ${actions.trainingRestartPlace().replace(/^Back /, 'back ')}.`}
          </p>
          <Buttons items={items} />
          <FlightSettings />
        </Panel>
      </div>
    );
  } else if (leaving) {
    const items: MenuItem[] = [
      { label: `Abandon ${leaving.vesselName} and leave`, primary: true, onClick: actions.abandon },
      ...(actions.canRevertToLaunch() ? [{ label: 'Revert to launch instead', onClick: actions.revertToLaunch }] : []),
      { label: 'Stay with it', key: 'Esc', onClick: actions.cancelLeave },
    ];
    body = (
      <div class="wxa-backdrop" onClick={(e) => e.target === e.currentTarget && actions.cancelLeave()}>
        <Panel kicker="Flight Operations · Duty of care" heading={`Leave ${leaving.vesselName} behind?`}>
          <p>
            If you leave now, {leaving.vesselName} will be lost: {leaving.reason}. Unattended vessels are kept only
            when landed or in a stable orbit.
          </p>
          <Buttons items={items} />
        </Panel>
      </div>
    );
  } else if (ended) {
    const items: MenuItem[] = [
      { label: 'Revert to launch', primary: true, disabled: !actions.canRevertToLaunch(), onClick: actions.revertToLaunch },
      ...(actions.canRevertToBuilder() ? [{ label: 'Revert to builder', onClick: actions.revertToBuilder }] : []),
      { label: 'Return to hub', primary: !actions.canRevertToLaunch(), onClick: () => actions.leave('hub') },
      { label: 'Main menu', onClick: () => actions.leave('start') },
    ];
    body = (
      <div class="wxa-backdrop">
        <Panel kicker="Flight ended" heading={ended.memo ? ended.memo.title : 'No vessel under management'}>
          {ended.memo ? (
            <MemoBody memo={ended.memo} />
          ) : (
            <p class="wxa-dim">There is nothing here to fly. The board suggests building something, or visiting the tracking station.</p>
          )}
          {revertNote && <p class="wxa-note">{revertNote}</p>}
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
      {
        label: 'Revert to launch',
        disabled: !actions.canRevertToLaunch(),
        title: revertNote ?? 'No launch on file for this vessel: flights resumed from the tracking station are final',
        onClick: actions.revertToLaunch,
      },
      { label: 'Revert to builder', disabled: !actions.canRevertToBuilder(), onClick: actions.revertToBuilder },
      { label: 'Tracking station', onClick: () => actions.leave('tracking') },
      { label: 'Return to hub', onClick: () => actions.leave('hub') },
      { label: 'Main menu', onClick: () => actions.leave('start') },
    ];
    body = (
      <div class="wxa-backdrop" onClick={(e) => e.target === e.currentTarget && actions.resume()}>
        <Panel kicker="Paused · Flight Operations" heading="Options under review">
          <Buttons items={items} />
          <p class="wxa-note" style={{ marginTop: '10px' }}>
            {revertNote ?? 'Revert to launch is not available: this flight was resumed from the tracking station.'} Leaving
            for the hub keeps a landed or orbiting vessel where it is.
          </p>
          <FlightSettings />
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
