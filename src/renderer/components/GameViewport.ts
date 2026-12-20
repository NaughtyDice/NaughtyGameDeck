import type { GameGuestSignal, HudStage } from '../../types/ngd';
import type { NgdAPI } from '../../types/ngd-api';

interface GameWebview extends HTMLElement {
  src: string;
  preload: string;
}

interface FailLoadEvent extends Event {
  errorCode: number;
  errorDescription: string;
}

interface GuestIpcEvent extends Event {
  channel: string;
  args: unknown[];
}

export class GameViewport {
  profileId: string | null = null;
  private slot: HTMLElement | null = null;
  private alive = false;
  private readonly api: NgdAPI;
  private readonly onSignal: (signal: GameGuestSignal) => void;

  constructor(api: NgdAPI, onSignal: (signal: GameGuestSignal) => void) {
    this.api = api;
    this.onSignal = onSignal;
  }

  async mount(
    shell: HTMLElement,
    game: { profileId: string; handsFree: boolean; autoScrollSpeed: number },
  ): Promise<void> {
    this.destroyDom();
    this.alive = true;
    this.profileId = game.profileId;
    const slot = document.createElement('div');
    slot.className = 'ngd-game';
    slot.innerHTML = `
      <div class="ngd-game__loading">Loading game...</div>
      <p class="ngd-game__error" hidden></p>
    `;
    this.slot = slot;
    shell.append(slot);

    const launch = await this.api.openGameView(game.profileId, game.handsFree, game.autoScrollSpeed);
    if (!this.alive || this.slot !== slot) {
      return;
    }
    if (!launch.fileUrl || !launch.preloadUrl) {
      this.showError(-1, 'The local game file could not be opened.');
      return;
    }

    const view = document.createElement('webview') as GameWebview;
    view.className = 'ngd-game__view';
    view.setAttribute('nodeintegration', 'false');
    view.setAttribute('contextisolation', 'true');
    view.preload = launch.preloadUrl;
    view.addEventListener('ipc-message', (event) => {
      const message = event as GuestIpcEvent;
      const signal = readGuestSignal(message.channel, message.args[0]);
      if (signal) {
        this.onSignal(signal);
      }
    });
    view.addEventListener('did-start-loading', () => {
      this.setLoading(true);
    });
    view.addEventListener('did-finish-load', () => {
      this.setLoading(false);
      this.clearError();
    });
    view.addEventListener('did-fail-load', (event) => {
      const fail = event as FailLoadEvent;
      if (fail.errorCode === -3) {
        return;
      }
      this.setLoading(false);
      this.showError(fail.errorCode, fail.errorDescription);
    });
    slot.append(view);
    view.src = launch.fileUrl;
  }

  detach(): void {
    this.slot?.remove();
  }

  reattach(shell: HTMLElement): void {
    if (this.slot) {
      shell.append(this.slot);
    }
  }

  destroy(): void {
    this.alive = false;
    this.profileId = null;
    this.destroyDom();
    void this.api.closeGameView();
  }

  private destroyDom(): void {
    this.slot?.remove();
    this.slot = null;
  }

  private setLoading(active: boolean): void {
    const loading = this.slot?.querySelector<HTMLElement>('.ngd-game__loading');
    if (loading) {
      loading.hidden = !active;
    }
  }

  private clearError(): void {
    const error = this.slot?.querySelector<HTMLElement>('.ngd-game__error');
    if (error) {
      error.hidden = true;
      error.textContent = '';
    }
  }

  private showError(errorCode: number, errorDescription: string): void {
    const error = this.slot?.querySelector<HTMLElement>('.ngd-game__error');
    if (!error) {
      return;
    }
    const description = errorDescription || 'The game file did not load.';
    error.hidden = false;
    error.textContent = `Load failed (${errorCode}): ${description}`;
  }
}

function readGuestSignal(channel: string, payload: unknown): GameGuestSignal | null {
  if (channel === 'ngd:heartbeat') {
    return { type: 'heartbeat' };
  }
  if (channel === 'ngd:panic') {
    return { type: 'panic' };
  }
  if (channel !== 'ngd:stage' || !isHudStage(payload)) {
    return null;
  }
  return { type: 'stage', stage: payload };
}

function isHudStage(value: unknown): value is HudStage {
  return value === 0 || value === 1 || value === 2 || value === 3;
}
