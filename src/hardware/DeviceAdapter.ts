export type AdapterConnectionState = 'disconnected' | 'connecting' | 'connected' | 'error';

export type DeviceCapability = 'Scalar / Vibrate' | 'Linear / Stroker';

export interface DeviceSummary {
  id: string;
  name: string;
  capabilities: DeviceCapability[];
}

export interface EngineOutputState {
  clampedIntensity: number;
  clampedBpm: number;
  clampedStroke: number;
  clampedStrokeMin: number;
  clampedStrokeMax: number;
  emergencyLocked: boolean;
}

export interface DeviceAdapter {
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  updateTick(state: EngineOutputState): Promise<void>;
  emergencyStopAll(): Promise<void>;
}
