import {
  ButtplugBrowserWebsocketClientConnector,
  ButtplugClient,
  DeviceOutput,
  OutputType,
  type ButtplugClientDevice,
} from 'buttplug';
import type {
  AdapterConnectionState,
  DeviceAdapter,
  DeviceCapability,
  DeviceSummary,
  EngineOutputState,
} from './DeviceAdapter';

export const INTIFACE_URL = 'ws://127.0.0.1:12345';

function assertLoopbackIntifaceUrl(url: string): void {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error('Intiface connections are limited to ws://127.0.0.1:12345.');
  }
  if (
    parsed.protocol !== 'ws:' ||
    parsed.hostname !== '127.0.0.1' ||
    parsed.port !== '12345' ||
    parsed.username !== '' ||
    parsed.password !== '' ||
    (parsed.pathname !== '/' && parsed.pathname !== '')
  ) {
    throw new Error('Intiface connections are limited to ws://127.0.0.1:12345.');
  }
}
const SCALAR_INTERVAL_MS = 100;
const CONNECT_TIMEOUT_MS = 2500;
const SCAN_WINDOW_MS = 6000;

export interface IntifaceStatus {
  state: AdapterConnectionState;
  scanning: boolean;
  devices: DeviceSummary[];
  label: string;
}

type StatusListener = (status: IntifaceStatus) => void;

export class IntifaceAdapter implements DeviceAdapter {
  private client: ButtplugClient | null = null;
  private state: AdapterConnectionState = 'disconnected';
  private scanning = false;
  private devices: DeviceSummary[] = [];
  private readonly listeners = new Set<StatusListener>();
  private connectGeneration = 0;
  private outputGeneration = 0;
  private lastScalarAt = 0;
  private lastScalarPercent = -1;
  private scalarInFlight = false;
  private lastStrokeAt = 0;
  private strokeTowardMax = true;
  private strokeInFlight = false;
  private scanTimer = 0;
  private halted = false;

  onStatus(listener: StatusListener): () => void {
    this.listeners.add(listener);
    listener(this.status());
    return () => {
      this.listeners.delete(listener);
    };
  }

  status(): IntifaceStatus {
    return {
      state: this.state,
      scanning: this.scanning,
      devices: this.devices,
      label: this.label(),
    };
  }

  async connect(): Promise<void> {
    if (this.state === 'connecting' || this.state === 'connected') {
      return;
    }
    const generation = ++this.connectGeneration;
    this.halted = false;
    this.state = 'connecting';
    this.scanning = false;
    this.publish();

    assertLoopbackIntifaceUrl(INTIFACE_URL);
    const client = new ButtplugClient('NaughtyGameDeck');
    const connector = new ButtplugBrowserWebsocketClientConnector(INTIFACE_URL);
    try {
      await withTimeout(client.connect(connector), CONNECT_TIMEOUT_MS);
      if (generation !== this.connectGeneration) {
        await client.disconnect();
        return;
      }
      this.client = client;
      this.bindClient(client);
      this.state = 'connected';
      this.refreshDevices();
      this.scanning = true;
      this.publish();
      await client.startScanning();
      window.clearTimeout(this.scanTimer);
      this.scanTimer = window.setTimeout(() => {
        void this.finishScan();
      }, SCAN_WINDOW_MS);
    } catch {
      if (generation !== this.connectGeneration) {
        return;
      }
      this.client = null;
      this.state = 'error';
      this.scanning = false;
      this.devices = [];
      this.publish();
      try {
        await client.disconnect();
      } catch {
        // The socket never opened, or it already closed.
      }
    }
  }

  async disconnect(): Promise<void> {
    this.connectGeneration += 1;
    window.clearTimeout(this.scanTimer);
    this.scanTimer = 0;
    const client = this.client;
    this.client = null;
    this.scanning = false;
    this.devices = [];
    this.state = 'disconnected';
    this.publish();
    if (!client) {
      return;
    }
    try {
      if (client.connected) {
        await client.stopAllDevices();
        if (client.isScanning) {
          await client.stopScanning();
        }
        await client.disconnect();
      }
    } catch {
      // Intiface may already be gone. Local state is already disconnected.
    }
  }

  async updateTick(state: EngineOutputState): Promise<void> {
    if (this.halted || state.emergencyLocked || this.state !== 'connected' || !this.client) {
      return;
    }
    const generation = this.outputGeneration;
    await this.sendScalar(state, generation);
    if (generation !== this.outputGeneration || this.halted) {
      return;
    }
    await this.sendStroke(state, generation);
  }

  async emergencyStopAll(): Promise<void> {
    this.halted = true;
    this.outputGeneration += 1;
    this.lastScalarPercent = -1;
    this.lastStrokeAt = 0;
    const client = this.client;
    if (!client?.connected) {
      return;
    }
    await client.stopAllDevices();
  }

  resumeAfterReset(): void {
    this.halted = false;
  }

  private bindClient(client: ButtplugClient): void {
    client.on('deviceadded', () => {
      this.refreshDevices();
      this.publish();
    });
    client.on('deviceremoved', () => {
      this.refreshDevices();
      this.publish();
    });
    client.on('scanningfinished', () => {
      this.scanning = false;
      this.refreshDevices();
      this.publish();
    });
    client.on('disconnect', () => {
      if (this.client !== client) {
        return;
      }
      this.client = null;
      this.state = 'disconnected';
      this.scanning = false;
      this.devices = [];
      this.publish();
    });
  }

  private async finishScan(): Promise<void> {
    const client = this.client;
    if (!client?.connected || !client.isScanning) {
      this.scanning = false;
      this.publish();
      return;
    }
    try {
      await client.stopScanning();
    } catch {
      // Scanning may already have finished.
    }
    this.scanning = false;
    this.refreshDevices();
    this.publish();
  }

  private refreshDevices(): void {
    const client = this.client;
    if (!client) {
      this.devices = [];
      return;
    }
    this.devices = [...client.devices.values()].map((device) => summarizeDevice(device));
  }

  private async sendScalar(state: EngineOutputState, generation: number): Promise<void> {
    const client = this.client;
    if (!client) {
      return;
    }
    const percent = clamp01(state.clampedIntensity / 100);
    const now = Date.now();
    const due = now - this.lastScalarAt >= SCALAR_INTERVAL_MS;
    if (!due && percent === this.lastScalarPercent) {
      return;
    }
    if (!due && percent !== 0) {
      return;
    }
    if (this.scalarInFlight) {
      return;
    }
    this.scalarInFlight = true;
    this.lastScalarAt = now;
    this.lastScalarPercent = percent;
    try {
      for (const device of client.devices.values()) {
        for (const feature of device.features.values()) {
          const output = scalarOutput(feature);
          if (!output) {
            continue;
          }
          await feature.runOutput(output.percent(percent));
          if (generation !== this.outputGeneration) {
            return;
          }
        }
      }
    } catch {
      this.state = client.connected ? this.state : 'error';
      this.publish();
    } finally {
      this.scalarInFlight = false;
    }
  }

  private async sendStroke(state: EngineOutputState, generation: number): Promise<void> {
    const client = this.client;
    if (!client || state.clampedBpm < 1) {
      return;
    }
    const duration = Math.round(60000 / (state.clampedBpm * 2));
    const now = Date.now();
    if (this.strokeInFlight || now - this.lastStrokeAt < duration) {
      return;
    }
    const min = clamp01(state.clampedStrokeMin / 100);
    const max = clamp01(state.clampedStrokeMax / 100);
    const position = this.strokeTowardMax ? max : min;
    this.strokeTowardMax = !this.strokeTowardMax;
    this.lastStrokeAt = now;
    this.strokeInFlight = true;
    try {
      for (const device of client.devices.values()) {
        for (const feature of device.features.values()) {
          if (feature.hasOutput(OutputType.HwPositionWithDuration)) {
            await feature.runOutput(DeviceOutput.HwPositionWithDuration.percent(position, duration));
          } else if (feature.hasOutput(OutputType.Position)) {
            await feature.runOutput(DeviceOutput.Position.percent(position));
          }
          if (generation !== this.outputGeneration) {
            return;
          }
        }
      }
    } catch {
      this.publish();
    } finally {
      this.strokeInFlight = false;
    }
  }

  private label(): string {
    if (this.state === 'connecting' || this.scanning) {
      return 'Scanning...';
    }
    if (this.state === 'connected') {
      const count = this.devices.length;
      return `Connected (${count} device${count === 1 ? '' : 's'})`;
    }
    if (this.state === 'error' || this.state === 'disconnected') {
      return 'Intiface Not Found — Click to Retry';
    }
    return 'Intiface Not Found — Click to Retry';
  }

  private publish(): void {
    const status = this.status();
    for (const listener of this.listeners) {
      listener(status);
    }
  }
}

function summarizeDevice(device: ButtplugClientDevice): DeviceSummary {
  const capabilities: DeviceCapability[] = [];
  let scalar = false;
  let linear = false;
  for (const feature of device.features.values()) {
    if (isScalarFeature(feature) || feature.hasOutput(OutputType.Vibrate)) {
      scalar = true;
    }
    if (feature.hasOutput(OutputType.HwPositionWithDuration) || feature.hasOutput(OutputType.Position)) {
      linear = true;
    }
  }
  if (scalar) {
    capabilities.push('Scalar / Vibrate');
  }
  if (linear) {
    capabilities.push('Linear / Stroker');
  }
  return {
    id: String(device.index),
    name: device.displayName || device.name,
    capabilities,
  };
}

function isScalarFeature(feature: { hasOutput(type: OutputType): boolean }): boolean {
  return (
    feature.hasOutput(OutputType.Vibrate) ||
    feature.hasOutput(OutputType.Oscillate) ||
    feature.hasOutput(OutputType.Rotate) ||
    feature.hasOutput(OutputType.Constrict)
  );
}

function scalarOutput(feature: { hasOutput(type: OutputType): boolean }) {
  if (feature.hasOutput(OutputType.Vibrate)) {
    return DeviceOutput.Vibrate;
  }
  if (feature.hasOutput(OutputType.Oscillate)) {
    return DeviceOutput.Oscillate;
  }
  if (feature.hasOutput(OutputType.Rotate)) {
    return DeviceOutput.Rotate;
  }
  if (feature.hasOutput(OutputType.Constrict)) {
    return DeviceOutput.Constrict;
  }
  return null;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.min(1, Math.max(0, value));
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      reject(new Error('Intiface connection timed out.'));
    }, ms);
    promise.then(
      (value) => {
        window.clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        window.clearTimeout(timer);
        reject(error);
      },
    );
  });
}
