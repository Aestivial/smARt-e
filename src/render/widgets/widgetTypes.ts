import * as THREE from 'three';
import type { HologramWidget, StyleConfig, TelemetrySnapshot } from '../../core/types';

export interface WidgetInstance {
  readonly id: string;
  readonly group: THREE.Group;
  update(dt: number, elapsedSec: number, style: StyleConfig, telemetry: TelemetrySnapshot): void;
  applyConfig(widget: HologramWidget, style: StyleConfig): void;
  setSelected(selected: boolean, style: StyleConfig): void;
  dispose(): void;
}
