import type { DeviceAdapter, EngineOutputState } from './DeviceAdapter';

export class ManualDialAdapter implements DeviceAdapter {
  private host: HTMLElement | null = null;
  private overlay: HTMLElement | null = null;
  private ring: HTMLElement | null = null;
  private guide: HTMLElement | null = null;
  private audioButton: HTMLButtonElement | null = null;
  private visible = false;
  private audioEnabled = false;
  private audioContext: AudioContext | null = null;
  private tickTimer = 0;
  private lastBpm = 0;
  private halted = false;

  mount(host: HTMLElement): void {
    this.host = host;
    this.ensureOverlay();
    this.syncVisibility();
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
    this.syncVisibility();
  }

  async connect(): Promise<void> {
    this.halted = false;
    this.ensureOverlay();
    this.syncVisibility();
  }

  async disconnect(): Promise<void> {
    this.stopTicks();
    this.visible = false;
    this.syncVisibility();
    if (this.overlay) {
      this.overlay.hidden = true;
    }
  }

  async updateTick(state: EngineOutputState): Promise<void> {
    if (this.halted || state.emergencyLocked) {
      this.applyState({ ...state, clampedBpm: 0, clampedIntensity: 0 });
      return;
    }
    this.applyState(state);
  }

  async emergencyStopAll(): Promise<void> {
    this.halted = true;
    this.stopTicks();
    this.applyState({
      clampedIntensity: 0,
      clampedBpm: 0,
      clampedStroke: 0,
      clampedStrokeMin: 0,
      clampedStrokeMax: 0,
      emergencyLocked: true,
    });
  }

  resumeAfterReset(): void {
    this.halted = false;
  }

  private ensureOverlay(): void {
    if (!this.host) {
      return;
    }
    const existing = this.host.querySelector<HTMLElement>('[data-manual-dial]');
    if (existing) {
      this.overlay = existing;
    } else {
      this.overlay = document.createElement('div');
      this.overlay.className = 'ngd-dial';
      this.overlay.dataset.manualDial = '';
      this.overlay.hidden = true;
      this.host.append(this.overlay);
    }
    this.ring = null;
    this.guide = null;
    this.audioButton = null;
  }

  private syncVisibility(): void {
    if (this.overlay) {
      this.overlay.hidden = true;
    }
  }

  isAudioEnabled(): boolean {
    return this.audioEnabled;
  }

  async toggleAudioTick(): Promise<boolean> {
    await this.toggleAudio();
    return this.audioEnabled;
  }

  private applyState(state: EngineOutputState): void {
    this.ensureOverlay();
    const bpm = Math.max(0, Math.round(state.clampedBpm));
    const intensity = Math.max(0, Math.round(state.clampedIntensity));
    if (this.guide) {
      this.guide.textContent = `Target Speed: ${bpm} BPM • Set Dial ~${intensity}%`;
    }
    if (this.ring) {
      const period = bpm > 0 ? 60000 / bpm : 0;
      this.ring.style.setProperty('--dial-period', period > 0 ? `${period}ms` : '0ms');
      this.ring.style.setProperty('--dial-opacity', String(Math.min(1, intensity / 100)));
      this.ring.classList.toggle('is-running', bpm > 0 && this.visible && !this.halted);
    }
    if (bpm !== this.lastBpm) {
      this.lastBpm = bpm;
      this.restartTicks(bpm);
    }
  }

  private restartTicks(bpm: number): void {
    this.stopTicks();
    if (!this.audioEnabled || bpm < 1 || this.halted || !this.visible) {
      return;
    }
    const period = 60000 / bpm;
    const tick = () => {
      this.playTick();
      this.tickTimer = window.setTimeout(tick, period);
    };
    this.tickTimer = window.setTimeout(tick, period);
  }

  private stopTicks(): void {
    window.clearTimeout(this.tickTimer);
    this.tickTimer = 0;
  }

  private async toggleAudio(): Promise<void> {
    this.audioEnabled = !this.audioEnabled;
    this.paintAudioButton();
    if (!this.audioEnabled) {
      this.stopTicks();
      return;
    }
    this.audioContext ??= new AudioContext();
    if (this.audioContext.state === 'suspended') {
      await this.audioContext.resume();
    }
    this.restartTicks(this.lastBpm);
  }

  private paintAudioButton(): void {
    if (this.audioButton) {
      this.audioButton.textContent = this.audioEnabled ? 'Audio tick on' : 'Audio tick off';
      this.audioButton.setAttribute('aria-pressed', this.audioEnabled ? 'true' : 'false');
    }
  }

  private playTick(): void {
    const context = this.audioContext;
    if (!context || !this.audioEnabled) {
      return;
    }
    const now = context.currentTime;
    const oscillator = context.createOscillator();
    const filter = context.createBiquadFilter();
    const gain = context.createGain();
    oscillator.type = 'sine';
    oscillator.frequency.setValueAtTime(220, now);
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(640, now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.08, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.07);
    oscillator.connect(filter);
    filter.connect(gain);
    gain.connect(context.destination);
    oscillator.start(now);
    oscillator.stop(now + 0.08);
  }
}
