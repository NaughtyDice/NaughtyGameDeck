import { clampNumber, type HudStage, type SafetyLimits } from '../types/ngd';

export const CONTROL_TICK_MS = 50;
export const SLEW_TIME_CONSTANT_MS = 2000;
export const PEAK_EXIT_RAMP_MS = 3000;
export const WATCHDOG_TIMEOUT_MS = 2000;
export const WATCHDOG_RAMP_MS = 2000;

export type EnginePhase = 'idle' | 'slew' | 'peak-ramp' | 'watchdog-ramp' | 'locked';

export interface HardwareStopAdapter {
  stopAllDevices(): void;
}

export interface EngineSnapshot {
  stage: HudStage;
  stageLabel: 'IDLE' | 'STAGE 1' | 'STAGE 2' | 'STAGE 3' | 'STOPPED';
  bpm: number;
  intensity: number;
  stroke: number;
  loopLatchActive: boolean;
  emergencyLocked: boolean;
  heartbeatSuppressed: boolean;
  phase: EnginePhase;
}

export interface StageCommand {
  arousal?: number;
  loopLatch?: boolean;
  source?: 'explicit' | 'passage';
}

interface Ramp {
  kind: 'peak' | 'watchdog';
  fromBpm: number;
  fromIntensity: number;
  fromStroke: number;
  elapsed: number;
  duration: number;
  resumeStage: 0 | 1 | null;
}

const STAGE_BANDS = {
  1: { arousalMin: 0, arousalMax: 35, bpmMin: 45, bpmMax: 75, intensityMin: 20, intensityMax: 35 },
  2: { arousalMin: 35, arousalMax: 80, bpmMin: 75, bpmMax: 115, intensityMin: 40, intensityMax: 60 },
  3: { arousalMin: 80, arousalMax: 100, bpmMin: 115, bpmMax: 140, intensityMin: 60, intensityMax: 75 },
} as const;

export class SafetyEngine extends EventTarget {
  private limits: SafetyLimits;
  private readonly stopAdapter: HardwareStopAdapter;
  private readonly listeners = new Set<(snapshot: EngineSnapshot) => void>();
  private timer = 0;

  private commandedStage: HudStage = 0;
  private loopLatchActive = false;
  private emergencyLocked = false;
  private heartbeatSuppressed = false;
  private lastHeartbeatTimestamp = Date.now();
  private watchdogLatched = false;
  private ramp: Ramp | null = null;
  private exiting = false;
  private exitPromise: Promise<void> | null = null;
  private exitWaiters: Array<() => void> = [];

  private targetBpm = 0;
  private targetIntensity = 0;
  private targetStroke = 0;
  private currentBpm = 0;
  private currentIntensity = 0;
  private currentStroke = 0;

  constructor(limits: SafetyLimits, stopAdapter: HardwareStopAdapter = { stopAllDevices() {} }) {
    super();
    this.limits = limits;
    this.stopAdapter = stopAdapter;
    this.targetStroke = limits.strokeMin;
    this.currentStroke = limits.strokeMin;
  }

  start(): void {
    if (this.timer !== 0) {
      return;
    }
    this.lastHeartbeatTimestamp = Date.now();
    this.timer = window.setInterval(() => {
      this.tick(CONTROL_TICK_MS);
    }, CONTROL_TICK_MS);
  }

  stop(): void {
    window.clearInterval(this.timer);
    this.timer = 0;
  }

  setLimits(limits: SafetyLimits): void {
    this.limits = limits;
    this.applyCommandTargets();
    this.publish();
  }

  onTick(listener: (snapshot: EngineSnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.snapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  pingHeartbeat(): void {
    if (this.heartbeatSuppressed || this.emergencyLocked) {
      return;
    }
    this.lastHeartbeatTimestamp = Date.now();
    this.watchdogLatched = false;
  }

  suppressHeartbeat(suppressed: boolean): void {
    this.heartbeatSuppressed = suppressed;
    this.publish();
  }

  setStage(stage: HudStage, command: StageCommand = {}): void {
    if (this.emergencyLocked || this.exiting) {
      return;
    }
    const source = command.source ?? 'explicit';
    if (this.loopLatchActive && source === 'passage' && (stage === 0 || stage === 1) && command.loopLatch !== false) {
      return;
    }

    const leavingPeak =
      this.commandedStage === 3 && (stage === 0 || stage === 1) && this.ramp?.kind !== 'peak';
    this.commandedStage = stage;
    this.loopLatchActive = stage === 2 && command.loopLatch === true;
    if (leavingPeak && (stage === 0 || stage === 1)) {
      this.armRamp('peak', stage, PEAK_EXIT_RAMP_MS);
    } else if (this.ramp?.kind === 'peak') {
      this.ramp = null;
    }
    if (this.ramp?.kind === 'watchdog' && source === 'explicit') {
      this.ramp = null;
      this.watchdogLatched = false;
    }
    this.applyCommandTargets(command.arousal);
    if (!this.heartbeatSuppressed) {
      this.pingHeartbeat();
    }
    this.publish();
  }

  triggerEmergencyStop(): void {
    this.ramp = null;
    this.commandedStage = 0;
    this.loopLatchActive = false;
    this.heartbeatSuppressed = false;
    this.watchdogLatched = false;
    this.targetBpm = 0;
    this.targetIntensity = 0;
    this.targetStroke = 0;
    this.currentBpm = 0;
    this.currentIntensity = 0;
    this.currentStroke = 0;
    this.emergencyLocked = true;
    this.stopAdapter.stopAllDevices();
    this.finishExit();
    this.dispatchEvent(new Event('engine:emergency-stop'));
    this.publish();
  }

  requestSafeExit(): Promise<void> {
    if (this.exitPromise) {
      return this.exitPromise;
    }
    if (this.emergencyLocked) {
      return Promise.resolve();
    }
    this.exiting = true;
    this.commandedStage = 0;
    this.loopLatchActive = false;
    this.heartbeatSuppressed = false;
    const output = this.clampedOutput();
    if (output.bpm < 0.5 && output.intensity < 0.5) {
      this.exiting = false;
      this.targetBpm = 0;
      this.targetIntensity = 0;
      this.targetStroke = this.limits.strokeMin;
      this.publish();
      return Promise.resolve();
    }
    this.armRamp('peak', 0, PEAK_EXIT_RAMP_MS);
    this.publish();
    this.exitPromise = new Promise((resolve) => {
      this.exitWaiters.push(() => {
        this.exitPromise = null;
        resolve();
      });
    });
    return this.exitPromise;
  }

  resetSafetyLock(): void {
    if (!this.emergencyLocked) {
      return;
    }
    this.emergencyLocked = false;
    this.commandedStage = 0;
    this.lastHeartbeatTimestamp = Date.now();
    this.applyCommandTargets();
    this.publish();
  }

  snapshot(): EngineSnapshot {
    const output = this.clampedOutput();
    return {
      stage: this.displayStage(),
      stageLabel: this.stageLabel(),
      bpm: Math.round(output.bpm),
      intensity: Math.round(output.intensity),
      stroke: Math.round(output.stroke),
      loopLatchActive: this.loopLatchActive,
      emergencyLocked: this.emergencyLocked,
      heartbeatSuppressed: this.heartbeatSuppressed,
      phase: this.phase(),
    };
  }

  private tick(dt: number): void {
    if (!this.emergencyLocked) {
      this.watchWatchdog();
      if (this.ramp) {
        this.advanceRamp(dt);
      } else {
        const alpha = 1 - Math.exp(-dt / SLEW_TIME_CONSTANT_MS);
        this.currentBpm = approach(this.currentBpm, this.targetBpm, alpha);
        this.currentIntensity = approach(this.currentIntensity, this.targetIntensity, alpha);
        this.currentStroke = approach(this.currentStroke, this.targetStroke, alpha);
      }
    }
    const clamped = this.clampedOutput();
    this.currentBpm = clamped.bpm;
    this.currentIntensity = clamped.intensity;
    this.currentStroke = clamped.stroke;
    this.publish();
  }

  private watchWatchdog(): void {
    if (this.commandedStage === 0 || this.ramp?.kind === 'watchdog' || this.watchdogLatched) {
      return;
    }
    if (Date.now() - this.lastHeartbeatTimestamp <= WATCHDOG_TIMEOUT_MS) {
      return;
    }
    this.watchdogLatched = true;
    this.commandedStage = 0;
    this.loopLatchActive = false;
    this.targetBpm = 0;
    this.targetIntensity = 0;
    this.targetStroke = 0;
    this.armRamp('watchdog', null, WATCHDOG_RAMP_MS);
    this.stopAdapter.stopAllDevices();
  }

  private armRamp(kind: Ramp['kind'], resumeStage: 0 | 1 | null, duration: number): void {
    this.ramp = {
      kind,
      fromBpm: this.currentBpm,
      fromIntensity: this.currentIntensity,
      fromStroke: this.currentStroke,
      elapsed: 0,
      duration,
      resumeStage,
    };
  }

  private advanceRamp(dt: number): void {
    if (!this.ramp) {
      return;
    }
    this.ramp.elapsed += dt;
    const progress = Math.min(1, this.ramp.elapsed / this.ramp.duration);
    this.currentBpm = this.ramp.fromBpm * (1 - progress);
    this.currentIntensity = this.ramp.fromIntensity * (1 - progress);
    this.currentStroke = this.ramp.fromStroke + (this.limits.strokeMin - this.ramp.fromStroke) * progress;
    this.targetBpm = 0;
    this.targetIntensity = 0;
    this.targetStroke = this.limits.strokeMin;
    if (progress < 1) {
      return;
    }
    const resume = this.ramp.resumeStage;
    this.ramp = null;
    this.currentBpm = 0;
    this.currentIntensity = 0;
    this.currentStroke = 0;
    if (resume === 1) {
      this.commandedStage = 1;
      this.applyCommandTargets();
    } else {
      this.commandedStage = 0;
      this.applyCommandTargets();
    }
    this.finishExit();
  }

  private finishExit(): void {
    this.exiting = false;
    const waiters = this.exitWaiters;
    this.exitWaiters = [];
    for (const waiter of waiters) {
      waiter();
    }
  }

  private applyCommandTargets(arousal?: number): void {
    if (this.ramp) {
      return;
    }
    if (this.commandedStage === 0) {
      this.targetBpm = 0;
      this.targetIntensity = 0;
      this.targetStroke = this.limits.strokeMin;
      return;
    }
    const band = STAGE_BANDS[this.commandedStage];
    const level = arousal ?? (band.arousalMin + band.arousalMax) / 2;
    this.targetBpm = mapRange(level, band.arousalMin, band.arousalMax, band.bpmMin, band.bpmMax);
    this.targetIntensity = mapRange(level, band.arousalMin, band.arousalMax, band.intensityMin, band.intensityMax);
    this.targetStroke = mapRange(level, 0, 100, this.limits.strokeMin, this.limits.strokeMax);
    this.targetBpm = Math.min(this.targetBpm, this.limits.maxBpmCap);
    this.targetIntensity = Math.min(this.targetIntensity, this.limits.maxIntensityCap);
    this.targetStroke = clampNumber(this.targetStroke, this.limits.strokeMin, this.limits.strokeMax);
  }

  private clampedOutput(): { bpm: number; intensity: number; stroke: number } {
    if (this.emergencyLocked) {
      return { bpm: 0, intensity: 0, stroke: 0 };
    }
    return {
      bpm: Math.min(this.currentBpm, this.limits.maxBpmCap),
      intensity: Math.min(this.currentIntensity, this.limits.maxIntensityCap),
      stroke: clampNumber(this.currentStroke, this.limits.strokeMin, this.limits.strokeMax),
    };
  }

  private displayStage(): HudStage {
    if (this.emergencyLocked) {
      return 0;
    }
    if (this.ramp?.kind === 'peak') {
      return 3;
    }
    return this.commandedStage;
  }

  private stageLabel(): EngineSnapshot['stageLabel'] {
    if (this.emergencyLocked) {
      return 'STOPPED';
    }
    if (this.ramp?.kind === 'peak') {
      return 'STAGE 3';
    }
    if (this.commandedStage === 0) {
      return 'IDLE';
    }
    if (this.commandedStage === 1) {
      return 'STAGE 1';
    }
    if (this.commandedStage === 2) {
      return 'STAGE 2';
    }
    return 'STAGE 3';
  }

  private phase(): EnginePhase {
    if (this.emergencyLocked) {
      return 'locked';
    }
    if (this.ramp?.kind === 'peak') {
      return 'peak-ramp';
    }
    if (this.ramp?.kind === 'watchdog') {
      return 'watchdog-ramp';
    }
    if (this.commandedStage === 0 && this.currentBpm < 0.5 && this.currentIntensity < 0.5) {
      return 'idle';
    }
    return 'slew';
  }

  private publish(): void {
    const snapshot = this.snapshot();
    for (const listener of this.listeners) {
      listener(snapshot);
    }
  }
}

function approach(current: number, target: number, alpha: number): number {
  const next = current + (target - current) * alpha;
  return Math.abs(target - next) < 0.05 ? target : next;
}

function mapRange(value: number, inMin: number, inMax: number, outMin: number, outMax: number): number {
  if (inMax === inMin) {
    return outMin;
  }
  const t = clampNumber((value - inMin) / (inMax - inMin), 0, 1);
  return outMin + (outMax - outMin) * t;
}
