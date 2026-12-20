import type { EngineSnapshot, SafetyEngine } from '../../core/SafetyEngine';
import type { ControlRouter } from '../../hardware/ControlRouter';
import type { IntifaceStatus } from '../../hardware/IntifaceAdapter';
import type { AppRoute, ControlMode, HudState, SafetyLimits } from '../../types/ngd';
import { ngdLockup } from '../assets/ngd-badge';

export interface TopHudBarOptions {
  route: AppRoute;
  hudVisible: boolean;
  hud: HudState;
  limits: SafetyLimits;
  engine: SafetyEngine;
  hardware: ControlRouter;
  onNavigate: (route: AppRoute) => void;
  onToggleHudPreview: () => void;
  onHudChange: (hud: HudState) => void;
  onEmergencyStop: () => void;
  gameActive: boolean;
  desktopCompanion: boolean;
  handsFree: boolean;
  onExitGame: () => void;
  onToggleHandsFree: () => void;
  onOpenSafetyLimits: () => void;
}

let rememberedSimulatorOpen = false;
let simulatorHeartbeat = 0;

function stopSimulatorHeartbeat(): void {
  window.clearInterval(simulatorHeartbeat);
  simulatorHeartbeat = 0;
}

function startSimulatorHeartbeat(engine: SafetyEngine): void {
  stopSimulatorHeartbeat();
  engine.suppressHeartbeat(false);
  engine.pingHeartbeat();
  simulatorHeartbeat = window.setInterval(() => {
    engine.pingHeartbeat();
  }, 400);
}

export class TopHudBar {
  private readonly host: HTMLElement;
  private options: TopHudBarOptions;
  private header: HTMLElement | null = null;
  private hud: HTMLElement | null = null;
  private simulator: HTMLElement | null = null;
  private unsubscribe: (() => void) | null = null;
  private unsubscribeHardware: (() => void) | null = null;
  private latest: EngineSnapshot | null = null;
  private simulatorOpen = rememberedSimulatorOpen;
  private devicesOpen = false;

  constructor(host: HTMLElement, options: TopHudBarOptions) {
    this.host = host;
    this.options = options;
  }

  mount(): void {
    this.header = document.createElement('header');
    this.header.className = 'ngd-header';
    this.hud = document.createElement('section');
    this.hud.className = 'ngd-hud';
    this.hud.setAttribute('aria-label', 'Gameplay HUD');
    this.simulator = document.createElement('div');
    this.simulator.className = 'ngd-sim';
    this.host.prepend(this.simulator);
    this.host.prepend(this.hud);
    this.host.prepend(this.header);
    this.render();
    this.unsubscribe = this.options.engine.onTick((snapshot) => {
      this.latest = snapshot;
      this.paintTelemetry(snapshot);
    });
    this.unsubscribeHardware = this.options.hardware.onIntifaceStatus((status) => {
      this.paintIntiface(status);
    });
  }

  destroy(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.unsubscribeHardware?.();
    this.unsubscribeHardware = null;
  }

  update(options: TopHudBarOptions): void {
    this.options = options;
    this.render();
  }

  private render(): void {
    if (!this.header || !this.hud) {
      return;
    }

    const { route, hudVisible, hud, limits } = this.options;
    this.header.innerHTML = `
      ${ngdLockup('header')}
      <nav class="ngd-nav" aria-label="Primary">
        ${this.tab('library', 'Library', route)}
        ${this.tab('calibration', 'Safety Limits', route)}
        ${this.tab('about', 'About / Licenses', route)}
      </nav>
      <div class="ngd-header__actions">
        <button type="button" class="ngd-header__action ${hudVisible ? 'is-active' : ''}" data-hud-preview>
          ${hudVisible ? 'Hide Gameplay HUD' : 'Preview Gameplay HUD'}
        </button>
      </div>
    `;

    const stageLabel = hud.stage === 0 ? 'IDLE' : `STAGE ${hud.stage}`;
    const intensityPct = limits.maxIntensityCap === 0 ? 0 : (hud.intensity / limits.maxIntensityCap) * 100;
    const bpmPct = limits.maxBpmCap === 0 ? 0 : (hud.bpm / limits.maxBpmCap) * 100;

    this.hud.hidden = !hudVisible;
    this.hud.classList.toggle('is-collapsed', hud.collapsed);
    this.hud.innerHTML = `
      <span class="ngd-hud__pill-label">${ngdLockup('hud')}</span>
      <div class="ngd-hud__expanded">
        <span class="ngd-hud__stage" data-stage>${stageLabel}</span>
        ${this.options.desktopCompanion ? '<span class="ngd-hud__hotkeys">Desktop Hotkeys: Alt+1/2/3 Stages • Alt+0 Idle</span>' : ''}
        <div class="ngd-caps-readout" data-caps-readout tabindex="0">
          <div class="ngd-gauge">
            <span class="ngd-gauge__label">BPM</span>
            <span class="ngd-gauge__value" data-bpm>${hud.bpm}</span>
            <span class="ngd-gauge__cap" data-bpm-cap>/ ${limits.maxBpmCap}</span>
            <span class="ngd-gauge__meter"><span data-bpm-meter style="width:${bpmPct}%"></span></span>
          </div>
          <div class="ngd-gauge">
            <span class="ngd-gauge__label">INT</span>
            <span class="ngd-gauge__value" data-intensity>${hud.intensity}%</span>
            <span class="ngd-gauge__cap" data-intensity-cap>/ ${limits.maxIntensityCap}%</span>
            <span class="ngd-gauge__meter"><span data-intensity-meter style="width:${intensityPct}%"></span></span>
          </div>
          <div class="ngd-caps-pop" role="tooltip">
            <p>Max Intensity: ${limits.maxIntensityCap}%</p>
            <p>Max Speed: ${limits.maxBpmCap} BPM</p>
            <p>Stroke Range: ${limits.strokeMin}–${limits.strokeMax}%</p>
            <p data-dial-guide>Target Speed: ${hud.bpm} BPM · Set Dial ${hud.intensity}%</p>
            <button type="button" class="ngd-caps-pop__edit" data-open-limits>
              ${this.options.gameActive ? 'Pause and open Safety Limits' : 'Open Safety Limits'}
            </button>
          </div>
        </div>
        <div class="ngd-mode" role="group" aria-label="Control mode">
          <button type="button" data-mode="intiface" class="${hud.mode === 'intiface' ? 'is-active' : ''}">Intiface Auto</button>
          <button type="button" data-mode="manual-dial" class="${hud.mode === 'manual-dial' ? 'is-active' : ''}">Manual Dial</button>
        </div>
        <div class="ngd-intiface" data-intiface ${hud.mode === 'intiface' ? '' : 'hidden'}>
          <button type="button" class="ngd-intiface__button" data-intiface-status>
            <span class="ngd-intiface__dot" data-intiface-dot></span>
            <span data-intiface-label>Intiface</span>
          </button>
          <div class="ngd-device-pop" data-device-pop hidden>
            <p>Devices</p>
            <ul data-device-list></ul>
          </div>
        </div>
        ${this.options.desktopCompanion ? '' : `<label class="ngd-scroll">
          Auto-Scroll
          <input type="range" min="0" max="10" step="1" value="${hud.autoScrollSpeed}" data-scroll />
          <span class="ngd-readout">${hud.autoScrollSpeed}</span>
        </label>`}
        <button type="button" class="ngd-tick ${this.options.hardware.manualDialAudioEnabled() ? 'is-on' : ''}" data-tick title="Toggle metronome audio tick" aria-pressed="${this.options.hardware.manualDialAudioEnabled() ? 'true' : 'false'}">
          ${this.options.hardware.manualDialAudioEnabled() ? 'Audio Beat Tick On' : 'Audio Beat Tick Off'}
        </button>
        <span class="ngd-hud__spacer"></span>
        <button type="button" class="ngd-reset" data-reset hidden>Reset Safety Lock</button>
        <button type="button" class="ngd-sim__toggle ${this.simulatorOpen ? 'is-open' : ''}" data-sim-toggle ${this.options.gameActive ? 'hidden' : ''}>Sim</button>
        <button type="button" class="ngd-hands" data-hands ${this.options.gameActive && !this.options.desktopCompanion ? '' : 'hidden'}>
          Hands-Free ${this.options.handsFree ? 'On' : 'Off'}
        </button>
        <button type="button" class="ngd-exit" data-exit ${this.options.gameActive ? '' : 'hidden'}>Exit to Library</button>
        <button type="button" class="ngd-collapse" data-collapse>Collapse</button>
      </div>
      <button type="button" class="ngd-stop" data-stop>STOP</button>
    `;

    this.renderSimulator();
    this.bind();
    if (this.latest) {
      this.paintTelemetry(this.latest);
    }
    this.paintIntiface(this.options.hardware.intifaceStatus());
  }

  private paintIntiface(status: IntifaceStatus): void {
    const wrap = this.hud?.querySelector<HTMLElement>('[data-intiface]');
    if (wrap) {
      wrap.hidden = this.options.hud.mode !== 'intiface';
    }
    const label = this.hud?.querySelector<HTMLElement>('[data-intiface-label]');
    if (label) {
      label.textContent = status.label;
    }
    const dot = this.hud?.querySelector<HTMLElement>('[data-intiface-dot]');
    if (dot) {
      dot.className = `ngd-intiface__dot is-${status.scanning ? 'scanning' : status.state}`;
    }
    const pop = this.hud?.querySelector<HTMLElement>('[data-device-pop]');
    const list = this.hud?.querySelector<HTMLElement>('[data-device-list]');
    if (pop) {
      pop.hidden = !this.devicesOpen || this.options.hud.mode !== 'intiface';
    }
    if (list) {
      if (status.devices.length === 0) {
        list.innerHTML = '<li>No devices reported yet.</li>';
      } else {
        list.innerHTML = status.devices
          .map((device) => {
            const caps = device.capabilities.length > 0 ? device.capabilities.join(' · ') : 'No output features';
            return `<li><strong>${escapeHtml(device.name)}</strong><span>${escapeHtml(caps)}</span></li>`;
          })
          .join('');
      }
    }
  }

  private renderSimulator(): void {
    if (!this.simulator) {
      return;
    }
    const preview = this.options.hudVisible && !this.options.gameActive && !this.options.hud.collapsed;
    if (this.options.gameActive) {
      this.simulatorOpen = false;
      rememberedSimulatorOpen = false;
      stopSimulatorHeartbeat();
    }
    this.simulator.hidden = !(preview && this.simulatorOpen);
    this.simulator.innerHTML = `
      <div class="ngd-sim__drawer">
        <p class="ngd-sim__status" data-sim-status>Idle</p>
        <div class="ngd-sim__actions">
          <button type="button" data-sim="idle">Idle</button>
          <button type="button" data-sim="stage-1">Stage 1 (Tease)</button>
          <button type="button" data-sim="stage-2">Stage 2 (Loop Latch)</button>
          <button type="button" data-sim="stage-3">Stage 3 (Peak)</button>
          <button type="button" data-sim="freeze">Simulate Freeze (Watchdog Test)</button>
        </div>
      </div>
    `;
  }

  private paintTick(): void {
    const button = this.hud?.querySelector<HTMLButtonElement>('[data-tick]');
    if (!button) {
      return;
    }
    const enabled = this.options.hardware.manualDialAudioEnabled();
    button.textContent = enabled ? 'Audio Beat Tick On' : 'Audio Beat Tick Off';
    button.classList.toggle('is-on', enabled);
    button.setAttribute('aria-pressed', enabled ? 'true' : 'false');
  }

  private paintTelemetry(snapshot: EngineSnapshot): void {
    const stage = this.hud?.querySelector<HTMLElement>('[data-stage]');
    if (stage) {
      stage.textContent = snapshot.stageLabel;
      stage.classList.toggle('is-stopped', snapshot.emergencyLocked);
    }
    const bpm = this.hud?.querySelector<HTMLElement>('[data-bpm]');
    const intensity = this.hud?.querySelector<HTMLElement>('[data-intensity]');
    if (bpm) {
      bpm.textContent = String(snapshot.bpm);
    }
    if (intensity) {
      intensity.textContent = `${snapshot.intensity}%`;
    }
    const bpmMeter = this.hud?.querySelector<HTMLElement>('[data-bpm-meter]');
    const intensityMeter = this.hud?.querySelector<HTMLElement>('[data-intensity-meter]');
    const bpmWidth = this.options.limits.maxBpmCap === 0 ? 0 : (snapshot.bpm / this.options.limits.maxBpmCap) * 100;
    const intensityWidth =
      this.options.limits.maxIntensityCap === 0 ? 0 : (snapshot.intensity / this.options.limits.maxIntensityCap) * 100;
    if (bpmMeter) {
      bpmMeter.style.width = `${Math.min(100, bpmWidth)}%`;
    }
    if (intensityMeter) {
      intensityMeter.style.width = `${Math.min(100, intensityWidth)}%`;
    }
    const dialGuide = this.hud?.querySelector<HTMLElement>('[data-dial-guide]');
    if (dialGuide) {
      dialGuide.textContent = `Target Speed: ${snapshot.bpm} BPM · Set Dial ${snapshot.intensity}%`;
    }
    const reset = this.hud?.querySelector<HTMLButtonElement>('[data-reset]');
    if (reset) {
      reset.hidden = !snapshot.emergencyLocked;
    }
    const status = this.simulator?.querySelector<HTMLElement>('[data-sim-status]');
    if (status) {
      status.textContent = phaseLabel(snapshot);
    }
  }

  private tab(route: AppRoute, label: string, current: AppRoute): string {
    if (route === 'calibration') {
      const { limits } = this.options;
      const title = `Max intensity ${limits.maxIntensityCap}% · Max ${limits.maxBpmCap} BPM · Stroke ${limits.strokeMin}–${limits.strokeMax}% — click to edit`;
      return `<button type="button" class="ngd-nav__tab ngd-nav__tab--limits ${current === route ? 'is-active' : ''}" data-route="${route}" title="${title}">${label}<span class="ngd-nav__caps">${limits.maxIntensityCap}% · ${limits.maxBpmCap} BPM</span></button>`;
    }
    return `<button type="button" class="ngd-nav__tab ${current === route ? 'is-active' : ''}" data-route="${route}">${label}</button>`;
  }

  private bind(): void {
    this.header?.querySelectorAll<HTMLButtonElement>('[data-route]').forEach((button) => {
      button.addEventListener('click', () => {
        const route = button.dataset.route;
        if (route === 'library' || route === 'calibration' || route === 'about') {
          this.options.onNavigate(route);
        }
      });
    });

    this.header?.querySelector('[data-hud-preview]')?.addEventListener('click', () => {
      this.options.onToggleHudPreview();
    });

    this.hud?.querySelector('[data-open-limits]')?.addEventListener('click', (event) => {
      event.stopPropagation();
      this.options.onOpenSafetyLimits();
    });

    const capsReadout = this.hud?.querySelector<HTMLElement>('[data-caps-readout]');
    capsReadout?.addEventListener('mouseenter', () => {
      capsReadout.classList.add('is-open');
    });
    capsReadout?.addEventListener('mouseleave', () => {
      capsReadout.classList.remove('is-open');
    });
    capsReadout?.addEventListener('focusin', () => {
      capsReadout.classList.add('is-open');
    });
    capsReadout?.addEventListener('focusout', (event) => {
      const next = event.relatedTarget;
      if (!(next instanceof Node) || !capsReadout.contains(next)) {
        capsReadout.classList.remove('is-open');
      }
    });

    this.hud?.querySelector('[data-stop]')?.addEventListener('click', () => {
      this.options.onEmergencyStop();
    });

    this.hud?.querySelector('[data-exit]')?.addEventListener('click', () => {
      this.options.onExitGame();
    });

    this.hud?.querySelector('[data-hands]')?.addEventListener('click', () => {
      this.options.onToggleHandsFree();
    });

    this.hud?.querySelector('[data-reset]')?.addEventListener('click', () => {
      this.options.engine.resetSafetyLock();
      this.options.hardware.resumeAfterReset();
    });

    this.hud?.querySelector('[data-intiface-status]')?.addEventListener('click', () => {
      const status = this.options.hardware.intifaceStatus();
      if (status.state === 'error' || status.state === 'disconnected') {
        void this.options.hardware.retryIntiface();
        return;
      }
      this.devicesOpen = !this.devicesOpen;
      this.paintIntiface(status);
    });

    this.hud?.querySelector('[data-collapse]')?.addEventListener('click', () => {
      this.options.onHudChange({
        ...this.options.hud,
        collapsed: !this.options.hud.collapsed,
      });
    });

    this.hud?.querySelector('.ngd-hud__pill-label')?.addEventListener('click', () => {
      if (this.options.hud.collapsed) {
        this.options.onHudChange({
          ...this.options.hud,
          collapsed: false,
        });
      }
    });

    this.hud?.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((button) => {
      button.addEventListener('click', () => {
        const mode = button.dataset.mode;
        if (mode === 'intiface' || mode === 'manual-dial') {
          this.options.onHudChange({
            ...this.options.hud,
            mode: mode satisfies ControlMode,
          });
        }
      });
    });

    this.hud?.querySelector<HTMLInputElement>('[data-scroll]')?.addEventListener('input', (event) => {
      const input = event.currentTarget as HTMLInputElement;
      this.options.onHudChange({
        ...this.options.hud,
        autoScrollSpeed: Number(input.value),
      });
    });

    this.hud?.querySelector<HTMLButtonElement>('[data-tick]')?.addEventListener('click', () => {
      void this.options.hardware.toggleManualDialAudio().then(() => {
        this.paintTick();
      });
    });

    this.bindSimulator();
  }

  private bindSimulator(): void {
    this.hud?.querySelector('[data-sim-toggle]')?.addEventListener('click', () => {
      this.simulatorOpen = !this.simulatorOpen;
      rememberedSimulatorOpen = this.simulatorOpen;
      this.renderSimulator();
      this.bindSimulatorActions();
      if (this.latest) {
        this.paintTelemetry(this.latest);
      }
    });
    this.bindSimulatorActions();
  }

  private bindSimulatorActions(): void {
    this.simulator?.querySelectorAll<HTMLButtonElement>('[data-sim]').forEach((button) => {
      button.addEventListener('click', () => {
        const action = button.dataset.sim;
        const engine = this.options.engine;
        if (action === 'freeze') {
          stopSimulatorHeartbeat();
          engine.suppressHeartbeat(true);
          return;
        }
        if (action === 'idle') {
          stopSimulatorHeartbeat();
          engine.suppressHeartbeat(false);
          engine.setStage(0, { source: 'explicit' });
          return;
        }
        startSimulatorHeartbeat(engine);
        if (action === 'stage-1') {
          engine.setStage(1, { source: 'explicit', arousal: 18 });
        } else if (action === 'stage-2') {
          engine.setStage(2, { source: 'explicit', loopLatch: true, arousal: 57 });
        } else if (action === 'stage-3') {
          engine.setStage(3, { source: 'explicit', arousal: 90 });
        }
      });
    });
  }

}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function phaseLabel(snapshot: EngineSnapshot): string {
  if (snapshot.phase === 'locked') {
    return 'Safety lock. Press Reset Safety Lock to resume.';
  }
  if (snapshot.phase === 'peak-ramp') {
    return 'Peak exit ramp, 3.0s to zero.';
  }
  if (snapshot.phase === 'watchdog-ramp') {
    return 'Watchdog ramp-down. StopAllDevices was called.';
  }
  if (snapshot.heartbeatSuppressed) {
    return snapshot.stage === 0
      ? 'Heartbeat frozen. Enter Stage 1–3 to test the watchdog.'
      : 'Heartbeat frozen. Watchdog trips after 2.0s.';
  }
  if (snapshot.phase === 'slew') {
    return snapshot.loopLatchActive ? 'Soft-start slew. Stage 2 loop latch is on.' : 'Soft-start slew, 2.0s time constant.';
  }
  return 'Idle.';
}
