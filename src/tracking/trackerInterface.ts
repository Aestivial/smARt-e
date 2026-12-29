import type * as THREE from 'three';
import type { TrackingState } from '../core/types';

export interface TrackingFrame {
  /** World-space matrix for TableRoot (origin = Base Phone center, +Y = straight up). */
  tableMatrix: THREE.Matrix4;
  /** Optional world-space camera pose (null if camera stays at origin in marker-only mode). */
  cameraMatrix?: THREE.Matrix4;
  /** Optional projection matrix override (e.g. WebXR calibrated camera projection). */
  projectionMatrix?: THREE.Matrix4;
  state: TrackingState;
  visibleTags: number;
  confidence: number;
  cameraDistanceM: number;
  markerIds?: number[];
  processMs?: number;
}

export interface TrackingProvider {
  readonly name: string;
  start(): Promise<void>;
  update(nowMs: number): TrackingFrame | null;
  reanchor(): void;
  setBoardDimensions(widthM: number, aspect: number): void;
  requestMotionPermission?(): Promise<boolean>;
  stop(): void;
}
