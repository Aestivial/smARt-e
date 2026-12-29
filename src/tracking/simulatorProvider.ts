import * as THREE from 'three';
import type { TrackingFrame, TrackingProvider } from './trackerInterface';

/**
 * Deterministic tabletop tracking provider for #sim desktop sandbox mode.
 * Reports TableRoot fixed at world origin (0, 0, 0) while OrbitControls simulate walking around the table.
 */
export class SimulatorProvider implements TrackingProvider {
  readonly name = 'Desktop Table Simulator';
  private tableMatrix = new THREE.Matrix4().identity();
  private getCameraPos: () => THREE.Vector3;
  private anchorVisible = true;

  constructor(getCameraPos: () => THREE.Vector3) {
    this.getCameraPos = getCameraPos;
  }

  async start(): Promise<void> {
    this.tableMatrix.identity();
  }

  setAnchorVisible(visible: boolean): void {
    this.anchorVisible = visible;
  }

  setBoardDimensions(_widthM: number, _aspect: number): void {
    // Simulator scene dynamically resizes the virtual Base Phone slab separately.
  }

  reanchor(): void {
    this.anchorVisible = true;
  }

  update(_nowMs: number): TrackingFrame {
    const camDist = this.getCameraPos().length();
    return {
      tableMatrix: this.tableMatrix,
      state: this.anchorVisible ? 'ANCHOR_LOCKED' : 'WORLD_EXPANDED',
      visibleTags: this.anchorVisible ? 4 : 0,
      confidence: this.anchorVisible ? 0.99 : 0.94,
      cameraDistanceM: Number(camDist.toFixed(2)),
      markerIds: this.anchorVisible ? [0, 1, 2, 3] : [],
      processMs: 0.4,
    };
  }

  stop(): void {
    // No hardware resources to release.
  }
}
