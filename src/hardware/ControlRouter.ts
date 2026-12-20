import type { EngineSnapshot, SafetyEngine } from '../core/SafetyEngine';
import type { ControlMode, SafetyLimits } from '../types/ngd';
import type { DeviceAdapter, EngineOutputState } from './DeviceAdapter';
import { IntifaceAdapter, type IntifaceStatus } from './IntifaceAdapter';
import { ManualDialAdapter } from './ManualDialAdapter';

export class ControlRouter {
  readonly intiface = new IntifaceAdapter();
  readonly manualDial = new ManualDialAdapter();
  private mode: ControlMode = 'intiface';
  private limits: SafetyLimits;
  private latest: EngineSnapshot | null = null;
  private switching = false;
  private readonly engine: SafetyEngine;

  constructor(engine: SafetyEngine, limits: SafetyLimits) {
    this.engine = engine;
    this.limits = limits;
    this.engine.onTick((snapshot) => {
      this.latest = snapshot;
      void this.pushTick(snapshot);
    });
  }

  setLimits(limits: SafetyLimits): void {
    this.limits = limits;
  }

  currentMode(): ControlMode {
    return this.mode;
  }

  intifaceStatus(): IntifaceStatus {
    return this.intiface.status();
  }

  onIntifaceStatus(listener: (status: IntifaceStatus) => void): () => void {
    return this.intiface.onStatus(listener);
  }

  mount(host: HTMLElement, hudVisible: boolean, collapsed: boolean): void {
    this.manualDial.mount(host);
    this.manualDial.setVisible(this.mode === 'manual-dial' && hudVisible && !collapsed);
  }

  manualDialAudioEnabled(): boolean {
    return this.manualDial.isAudioEnabled();
  }

  toggleManualDialAudio(): Promise<boolean> {
    return this.manualDial.toggleAudioTick();
  }

  async setMode(mode: ControlMode): Promise<void> {
    if (this.switching) {
      return;
    }
    this.switching = true;
    this.mode = mode;
    try {
      if (mode === 'manual-dial') {
        await this.intiface.emergencyStopAll();
        await this.intiface.disconnect();
        await this.manualDial.connect();
      } else {
        await this.manualDial.disconnect();
        await this.intiface.connect();
      }
      if (this.latest) {
        await this.pushTick(this.latest);
      }
    } finally {
      this.switching = false;
    }
  }

  async retryIntiface(): Promise<void> {
    if (this.mode !== 'intiface') {
      return;
    }
    await this.intiface.disconnect();
    await this.intiface.connect();
  }

  async emergencyStopAll(): Promise<void> {
    await Promise.all([this.intiface.emergencyStopAll(), this.manualDial.emergencyStopAll()]);
  }

  resumeAfterReset(): void {
    this.intiface.resumeAfterReset();
    this.manualDial.resumeAfterReset();
  }

  private activeAdapter(): DeviceAdapter {
    return this.mode === 'manual-dial' ? this.manualDial : this.intiface;
  }

  private async pushTick(snapshot: EngineSnapshot): Promise<void> {
    const state = toOutputState(snapshot, this.limits);
    if (snapshot.emergencyLocked) {
      return;
    }
    if (snapshot.bpm === 0 && snapshot.intensity === 0) {
      this.resumeAfterReset();
    }
    await this.activeAdapter().updateTick(state);
  }
}

function toOutputState(snapshot: EngineSnapshot, limits: SafetyLimits): EngineOutputState {
  return {
    clampedIntensity: snapshot.intensity,
    clampedBpm: snapshot.bpm,
    clampedStroke: snapshot.stroke,
    clampedStrokeMin: limits.strokeMin,
    clampedStrokeMax: limits.strokeMax,
    emergencyLocked: snapshot.emergencyLocked,
  };
}
