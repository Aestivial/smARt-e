import * as THREE from 'three';
import type { TrackingState } from '../core/types';
import { computeWorldAnchorMatrix } from './poseMath';
import type { TrackingFrame, TrackingProvider } from './trackerInterface';

export async function isWebXrArSupported(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !('xr' in navigator) || !navigator.xr) return false;
  try {
    return await navigator.xr.isSessionSupported('immersive-ar');
  } catch {
    return false;
  }
}

export interface WebXrProviderOptions {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  overlayRoot: HTMLElement;
  onSessionEnd?: () => void;
}

/**
 * Android Chrome WebXR immersive-ar provider with metric hit-test anchor placement.
 * Uses 'local' reference space for BOTH Three.js WebXRManager and hit-test poses
 * so hologram heights match the physical table surface accurately.
 */
export class WebXrHybridProvider implements TrackingProvider {
  readonly name = 'WebXR ARCore (Table SLAM)';
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private overlayRoot: HTMLElement;
  private onSessionEnd?: () => void;
  private session: XRSession | null = null;
  private refSpace: XRReferenceSpace | null = null;
  private hitTestSource: XRHitTestSource | null = null;
  private latestFrame: XRFrame | null = null;

  private anchorMatrix = new THREE.Matrix4().makeTranslation(0, -0.25, -0.55);
  private reticleMatrix = new THREE.Matrix4();
  private hasReticleHit = false;
  private locked = false;
  private state: TrackingState = 'INITIALIZING';

  // Glowing 3D target reticle displayed before the user taps to lock the table origin.
  private reticleGroup = new THREE.Group();
  private reticleDisposables: Array<{ dispose: () => void }> = [];

  private tmpCamWorld = new THREE.Matrix4();
  private tmpPos = new THREE.Vector3();
  private tmpQuat = new THREE.Quaternion();
  private tmpScale = new THREE.Vector3();
  private onSelectBound: () => void;
  private onEndBound: () => void;

  constructor(opts: WebXrProviderOptions) {
    this.renderer = opts.renderer;
    this.scene = opts.scene;
    this.overlayRoot = opts.overlayRoot;
    this.onSessionEnd = opts.onSessionEnd;
    this.onSelectBound = () => this.lockToReticle();
    this.onEndBound = () => {
      this.cleanupSessionRefs();
      this.onSessionEnd?.();
    };

    const ringGeo = new THREE.RingGeometry(0.055, 0.068, 40);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x38e8ff,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    const dotGeo = new THREE.CircleGeometry(0.01, 20);
    dotGeo.rotateX(-Math.PI / 2);
    const dotMat = new THREE.MeshBasicMaterial({
      color: 0xffb020,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    this.reticleGroup.add(new THREE.Mesh(ringGeo, ringMat), new THREE.Mesh(dotGeo, dotMat));
    this.reticleGroup.matrixAutoUpdate = false;
    this.reticleGroup.visible = false;
    this.reticleDisposables.push(ringGeo, ringMat, dotGeo, dotMat);
    this.scene.add(this.reticleGroup);
  }

  async start(): Promise<void> {
    if (!navigator.xr) throw new Error('WebXR unavailable');
    this.state = 'INITIALIZING';

    try {
      const session = await navigator.xr.requestSession('immersive-ar', {
        requiredFeatures: ['local', 'hit-test'],
        optionalFeatures: ['dom-overlay'],
        domOverlay: { root: this.overlayRoot },
      });
      this.session = session;

      // Match Three.js WebXRManager reference space strictly to our hit-test 'local' space.
      this.renderer.xr.enabled = true;
      this.renderer.xr.setReferenceSpaceType('local');
      await this.renderer.xr.setSession(session);

      this.refSpace = await session.requestReferenceSpace('local');
      const viewerSpace = await session.requestReferenceSpace('viewer');
      if (session.requestHitTestSource) {
        this.hitTestSource = (await session.requestHitTestSource({ space: viewerSpace })) ?? null;
      }

      session.addEventListener('select', this.onSelectBound);
      session.addEventListener('end', this.onEndBound);
      this.state = 'SEARCHING_ANCHOR';
    } catch (err) {
      this.cleanupSessionRefs();
      throw err;
    }
  }

  setCurrentXRFrame(frame: XRFrame | undefined): void {
    this.latestFrame = frame ?? null;
  }

  lockToReticle(): void {
    if (!this.hasReticleHit || this.locked) return;
    this.anchorMatrix.copy(computeWorldAnchorMatrix(new THREE.Matrix4(), this.reticleMatrix, true));
    this.locked = true;
    this.reticleGroup.visible = false;
    this.state = 'WORLD_EXPANDED';
  }

  reanchor(): void {
    this.locked = false;
    this.state = 'SEARCHING_ANCHOR';
  }

  setBoardDimensions(_widthM: number, _aspect: number): void {
    // WebXR operates directly in metric ARCore space.
  }

  update(_nowMs: number): TrackingFrame | null {
    const frame = this.latestFrame;
    if (!frame || !this.refSpace) {
      return {
        tableMatrix: this.anchorMatrix,
        state: this.state,
        visibleTags: 0,
        confidence: this.locked ? 0.92 : 0,
        cameraDistanceM: 0,
      };
    }

    const viewerPose = frame.getViewerPose(this.refSpace);
    if (viewerPose) {
      this.tmpCamWorld.fromArray(viewerPose.transform.matrix);
    }

    if (!this.locked && this.hitTestSource) {
      const hits = frame.getHitTestResults(this.hitTestSource);
      if (hits.length > 0) {
        const hitPose = hits[0].getPose(this.refSpace);
        if (hitPose) {
          this.reticleMatrix.fromArray(hitPose.transform.matrix);
          this.hasReticleHit = true;
          const leveled = computeWorldAnchorMatrix(new THREE.Matrix4(), this.reticleMatrix, true);
          this.anchorMatrix.copy(leveled);
          this.reticleGroup.matrix.copy(leveled);
          this.reticleGroup.visible = true;
        }
      } else {
        this.reticleGroup.visible = false;
      }
    }

    this.anchorMatrix.decompose(this.tmpPos, this.tmpQuat, this.tmpScale);
    const camPos = new THREE.Vector3().setFromMatrixPosition(this.tmpCamWorld);

    return {
      tableMatrix: this.anchorMatrix,
      cameraMatrix: this.tmpCamWorld,
      state: this.locked ? 'WORLD_EXPANDED' : this.hasReticleHit ? 'ANCHOR_LOCKED' : 'SEARCHING_ANCHOR',
      visibleTags: this.hasReticleHit ? 4 : 0,
      confidence: this.locked ? 0.96 : this.hasReticleHit ? 0.72 : 0,
      cameraDistanceM: camPos.distanceTo(this.tmpPos),
    };
  }

  private cleanupSessionRefs(): void {
    if (this.session) {
      this.session.removeEventListener('select', this.onSelectBound);
      this.session.removeEventListener('end', this.onEndBound);
      this.session = null;
    }
    this.hitTestSource = null;
    this.refSpace = null;
    this.latestFrame = null;
    this.reticleGroup.visible = false;
    this.renderer.xr.enabled = false;
  }

  stop(): void {
    const active = this.session;
    this.cleanupSessionRefs();
    if (active) {
      active.end().catch(() => undefined);
    }
    this.scene.remove(this.reticleGroup);
    for (const d of this.reticleDisposables) d.dispose();
    this.reticleDisposables = [];
  }
}
