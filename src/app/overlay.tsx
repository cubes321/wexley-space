import type { Signal } from '@preact/signals';
import type { SceneName } from './scene';
import type { GameSession } from './session';
import { APP_CSS, Buttons, MemoOverlay, PadPrompt, type PadPromptState } from './ui';

/**
 * Everything the app draws above the scenes (S11): the post-flight memo, the "pad occupied"
 * question when launching, and a way back to the hub from the Vehicle Assembly building (the
 * builder scene is another session's and has no exit of its own).
 */
export function AppOverlay({
  session,
  scene,
  padPrompt,
  onPadChoice,
  toHub,
}: {
  session: GameSession;
  scene: Signal<SceneName | null>;
  padPrompt: Signal<PadPromptState | null>;
  onPadChoice: (choice: 'recover' | 'scrap' | 'cancel') => void;
  toHub: () => void;
}) {
  const prompt = padPrompt.value;
  return (
    <>
      {scene.value === 'builder' && !prompt && (
        <div class="wxa">
          <style>{APP_CSS}</style>
          <div class="wxa-corner">
            <Buttons items={[{ label: '‹ Programme hub', title: 'Leave the Vehicle Assembly building (the design is kept)', onClick: toHub }]} />
          </div>
        </div>
      )}
      {prompt && (
        <PadPrompt
          prompt={prompt}
          onRecover={() => onPadChoice('recover')}
          onScrap={() => onPadChoice('scrap')}
          onCancel={() => onPadChoice('cancel')}
        />
      )}
      <MemoOverlay session={session} />
    </>
  );
}
