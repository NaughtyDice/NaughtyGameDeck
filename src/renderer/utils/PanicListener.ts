import type { SafetyEngine } from '../../core/SafetyEngine';

const SPACE_HOLD_MS = 600;

export function bindPanicListener(engine: SafetyEngine): () => void {
  let holdTimer = 0;
  let holdFired = false;

  const clearHold = () => {
    window.clearTimeout(holdTimer);
    holdTimer = 0;
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      engine.triggerEmergencyStop();
      return;
    }
    if (!isSpace(event) || event.repeat || holdTimer !== 0) {
      return;
    }
    holdFired = false;
    holdTimer = window.setTimeout(() => {
      holdTimer = 0;
      holdFired = true;
      engine.triggerEmergencyStop();
    }, SPACE_HOLD_MS);
  };

  const onKeyUp = (event: KeyboardEvent) => {
    if (!isSpace(event)) {
      return;
    }
    clearHold();
    if (holdFired) {
      event.preventDefault();
      holdFired = false;
    }
  };

  const onBlur = () => {
    clearHold();
  };

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onBlur);
  return () => {
    clearHold();
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('keyup', onKeyUp);
    window.removeEventListener('blur', onBlur);
  };
}

function isSpace(event: KeyboardEvent): boolean {
  return event.code === 'Space' || event.key === ' ';
}
