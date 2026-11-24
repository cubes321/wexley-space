import { render } from 'preact';
import { useState } from 'preact/hooks';
import { DEFAULT_PROGRAMME_NAME, type ProgrammeMode } from '../core/save';
import { formatFunds, STARTING_FUNDS } from '../career';
import { Backdrop } from '../render/tracking/backdrop';
import type { GameContext, Scene, SceneMount } from './scene';
import type { Result } from './session';
import { SavesPanel } from './savesUI';
import { APP_CSS, Buttons } from './ui';

/**
 * The start screen (S5, programme flow by S11): "Continue" resumes the programme from its
 * autosave, "New programme" starts an empty one (asking first if there is one on file) in
 * Career or Sandbox mode (S12), and "Load or import" lists the save slots and takes an exported
 * file. "Flight training" is the guided first flight (`src/app/training`): Intern One on the pad
 * of a test world, with a card and a training officer's voice walking the player into orbit;
 * "Training: coming home" is its second lesson, from orbit back to the ground by parachute. Both
 * are outside any programme, and nothing about them is saved.
 * Behind it, a still picture of Brindle's limb under a starfield.
 */

/** Where to go once a programme is loaded: the vessel being flown, else the hub. */
export function sceneAfterLoad(ctx: GameContext): 'flight' | 'hub' {
  return ctx.world.state.activeVesselId ? 'flight' : 'hub';
}

function StartScreen({ ctx }: { ctx: GameContext }) {
  const [mode, setMode] = useState<'menu' | 'new' | 'load'>('menu');
  const [name, setName] = useState(DEFAULT_PROGRAMME_NAME);
  const [kind, setKind] = useState<ProgrammeMode>('career');
  const [error, setError] = useState<string | null>(null);
  void ctx.session.revision.value;
  const info = ctx.session.continueInfo();
  const onFile = info !== null && !('error' in info);

  const go = (r: Result) => ctx.scenes.goTo(sceneAfterLoad(ctx), { message: r.message });
  const cont = () => {
    const r = ctx.session.continueProgramme();
    if (r.ok) go(r);
    else setError(r.message);
  };
  const train = (lesson: number) => {
    ctx.session.startTraining(lesson);
    ctx.scenes.goTo('flight', { message: `Flight Training, lesson ${lesson}. Learning & Development will talk you through it.` });
  };
  const start = () => {
    ctx.session.newProgramme(name, kind);
    ctx.scenes.goTo('hub', {
      message:
        kind === 'career'
          ? `${ctx.session.programme?.name} is open for business with a budget of ${formatFunds(STARTING_FUNDS)}. Mission Control has contracts waiting.`
          : `${ctx.session.programme?.name} is open for business. The first rocket will not build itself.`,
    });
  };

  let body;
  if (mode === 'new') {
    body = (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          start();
        }}
      >
        <label class="wxa-small wxa-dim" for="wx-prog-name">
          Programme name
        </label>
        <input id="wx-prog-name" class="wxa-input" maxLength={60} value={name} ref={(el) => el?.focus()} onInput={(e) => setName((e.target as HTMLInputElement).value)} />
        <div class="wxa-small wxa-dim" style={{ marginTop: '12px' }} id="wx-prog-mode">
          Operating model
        </div>
        <div class="wxa-modes" role="radiogroup" aria-labelledby="wx-prog-mode">
          {(
            [
              ['career', 'Career', `A budget of ${formatFunds(STARTING_FUNDS)}, priced parts, and contracts from the board.`],
              ['sandbox', 'Sandbox', 'Every part, no budget, no board. Nobody is watching.'],
            ] as const
          ).map(([id, label, blurb]) => (
            <button key={id} type="button" role="radio" aria-checked={kind === id} data-mode={id} class={`wxa-mode ${kind === id ? 'wxa-on' : ''}`} onClick={() => setKind(id)}>
              <b>{label}</b>
              <span>{blurb}</span>
            </button>
          ))}
        </div>
        {info && (
          <p class="wxa-warn wxa-small" style={{ marginBottom: 0 }}>
            This replaces the autosave of {'error' in info ? 'the current programme' : `"${info.programmeName}"`}. Manual
            slots and exported files are kept.
          </p>
        )}
        <Buttons
          items={[
            { label: info ? 'Discard autosave and start' : 'Start the programme', primary: true, onClick: start },
            { label: 'Back', onClick: () => setMode('menu') },
          ]}
        />
      </form>
    );
  } else if (mode === 'load') {
    body = (
      <>
        <SavesPanel session={ctx.session} mode="start" onLoaded={go} />
        <Buttons items={[{ label: 'Back', onClick: () => setMode('menu') }]} />
      </>
    );
  } else {
    body = (
      <>
        <Buttons
          items={[
            {
              label: onFile ? `Continue: ${info.programmeName}` : 'Continue',
              primary: onFile,
              disabled: !onFile,
              title: onFile ? info.label : 'Nothing on file yet',
              onClick: cont,
            },
            { label: 'New programme', primary: !onFile, onClick: () => setMode('new') },
            { label: 'Flight training', title: 'Lesson 1: a guided first flight to orbit, with voice instructions. Nothing is saved.', onClick: () => train(1) },
            { label: 'Training: coming home', title: 'Lesson 2: from orbit back to the ground, by parachute, with voice instructions. Nothing is saved.', onClick: () => train(2) },
            { label: 'Load or import', onClick: () => setMode('load') },
          ]}
        />
        <div class="wxa-small wxa-dim" style={{ marginTop: '10px' }}>
          {info === null ? 'No programme on file. New here? Flight training talks you through your first trip to orbit.' : 'error' in info ? '' : `On file: ${info.label}`}
        </div>
        {info && 'error' in info && <div class="wxa-error">The autosave could not be read: {info.error}</div>}
      </>
    );
  }

  return (
    <div class="wxa">
      <style>{APP_CSS + MODE_CSS}</style>
      <div class="wxa-title-screen wxa-panel">
        <div class="wxa-logo">Wexley Space Corporation</div>
        <h1 class="wxa-game-title">
          Space Programme<span>.</span>
        </h1>
        <div class="wxa-tagline">Leveraging verticality since the last reorganisation.</div>
        {body}
        {error && <div class="wxa-error">{error}</div>}
      </div>
    </div>
  );
}

const MODE_CSS = `
.wxa-modes { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-top: 6px; }
.wxa-mode {
  font: inherit; color: var(--wx-ink); text-align: left; cursor: pointer; display: flex; flex-direction: column; gap: 3px;
  background: rgba(255,255,255,0.04); border: 1px solid var(--wx-edge); border-radius: 4px; padding: 9px 11px;
}
.wxa-mode span { font-size: 12px; color: var(--wx-dim); }
.wxa-mode:hover { border-color: var(--wx-orange); }
.wxa-mode.wxa-on { border-color: var(--wx-orange); background: rgba(242,140,40,0.14); box-shadow: inset 0 0 0 1px var(--wx-orange); }
`;

export function createStartScene(): Scene {
  let ctx: GameContext;
  let mount: SceneMount;
  let backdrop: Backdrop;

  return {
    simulates: false,
    enter(c: GameContext, m: SceneMount) {
      ctx = c;
      mount = m;
      backdrop = new Backdrop(ctx.system, 'limb');
      mount.layer.addChild(backdrop.graphics);
      backdrop.draw(ctx.app.screen.width, ctx.app.screen.height);
      render(<StartScreen ctx={ctx} />, mount.ui);
    },
    frame() {
      backdrop.draw(ctx.app.screen.width, ctx.app.screen.height);
    },
    exit() {
      render(null, mount.ui);
    },
  };
}
