import * as THREE from 'three';
import type { TrackingState } from '../core/types';
import { computeWorldAnchorMatrix } from './poseMath';
import type { TrackingFrame, TrackingProvider } from './trackerInterface';
import { WebXrCameraSampler } from './webxrCameraSampler';
import type { CameraRotMode, CameraSamplerDiagnostics } from './webxrCameraSampler';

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

  // Glowing 3D target reticle displayed before the user explicitly taps Lock Anchor.
  private reticleGroup = new THREE.Group();
  private reticleRingMat: THREE.MeshBasicMaterial;
  private reticleDisposables: Array<{ dispose: () => void }> = [];

  private tmpCamWorld = new THREE.Matrix4();
  private tmpCamPos = new THREE.Vector3();
  private tmpPos = new THREE.Vector3();
  private tmpQuat = new THREE.Quaternion();
  private tmpScale = new THREE.Vector3();
  private latestViewProj = new THREE.Matrix4();
  private hasViewProj = false;
  private cameraSampler: WebXrCameraSampler;
  private cameraAccessGranted = false;
  private onEndBound: () => void;

  constructor(opts: WebXrProviderOptions) {
    this.renderer = opts.renderer;
    this.scene = opts.scene;
    this.overlayRoot = opts.overlayRoot;
    this.onSessionEnd = opts.onSessionEnd;
    this.cameraSampler = new WebXrCameraSampler(opts.renderer);
    this.onEndBound = () => {
      this.cleanupSessionRefs();
      this.onSessionEnd?.();
    };

    const ringGeo = new THREE.RingGeometry(0.068, 0.084, 48);
    ringGeo.rotateX(-Math.PI / 2);
    this.reticleRingMat = new THREE.MeshBasicMaterial({
      color: 0x2eff9a,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    const innerGeo = new THREE.RingGeometry(0.025, 0.031, 32);
    innerGeo.rotateX(-Math.PI / 2);
    const innerMat = new THREE.MeshBasicMaterial({
      color: 0xf5a524,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    const dotGeo = new THREE.CircleGeometry(0.008, 20);
    dotGeo.rotateX(-Math.PI / 2);
    const dotMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    this.reticleGroup.add(
      new THREE.Mesh(ringGeo, this.reticleRingMat),
      new THREE.Mesh(innerGeo, innerMat),
      new THREE.Mesh(dotGeo, dotMat),
    );
    this.reticleGroup.matrixAutoUpdate = false;
    this.reticleGroup.visible = false;
    this.reticleDisposables.push(ringGeo, this.reticleRingMat, innerGeo, innerMat, dotGeo, dotMat);
    this.scene.add(this.reticleGroup);
  }

  async start(): Promise<void> {
    if (!navigator.xr) throw new Error('WebXR unavailable');
    this.state = 'INITIALIZING';

    try {
      const session = await navigator.xr.requestSession('immersive-ar', {
        requiredFeatures: ['local', 'hit-test'],
        optionalFeatures: ['dom-overlay', 'camera-access'],
        domOverlay: { root: this.overlayRoot },
      });
      this.session = session;
      const enabled = (session as XRSession & { enabledFeatures?: string[] }).enabledFeatures;
      this.cameraAccessGranted = Array.isArray(enabled) ? enabled.includes('camera-access') : false;

      // Match Three.js WebXRManager reference space strictly to our hit-test 'local' space.
      this.renderer.xr.enabled = true;
      this.renderer.xr.setReferenceSpaceType('local');
      await this.renderer.xr.setSession(session);

      this.refSpace = await session.requestReferenceSpace('local');
      const viewerSpace = await session.requestReferenceSpace('viewer');
      if (session.requestHitTestSource) {
        this.hitTestSource = (await session.requestHitTestSource({ space: viewerSpace })) ?? null;
      }

      session.addEventListener('end', this.onEndBound);
      this.state = 'SEARCHING_ANCHOR';
    } catch (err) {
      this.cleanupSessionRefs();
      throw err;
    }
  }

  setCurrentXRFrame(frame: XRFrame | undefined): void {
    this.latestFrame = frame ?? null;
    if (!frame || !this.refSpace) return;

    const viewerPose = frame.getViewerPose(this.refSpace);
    if (!viewerPose || viewerPose.views.length === 0) return;

    const primaryView = viewerPose.views[0];
    // Store pure projection matrix so elements[0]/[5] stay valid NDC focal scales at any head angle.
    this.latestViewProj.fromArray(primaryView.projectionMatrix);
    this.hasViewProj = true;

    if (!this.cameraAccessGranted) {
      for (let i = 0; i < viewerPose.views.length; i++) {
        if ((viewerPose.views[i] as XRView & { camera?: unknown }).camera) {
          this.cameraAccessGranted = true;
          break;
        }
      }
    }
  }

  hasCameraAccess(): boolean {
    return this.cameraAccessGranted;
  }

  /** Returns the primary XR view projection matrix (elements[0]/[5] = NDC focal scales) or null. */
  getLatestViewProjection(): THREE.Matrix4 | null {
    return this.hasViewProj ? this.latestViewProj : null;
  }

  setCameraRotationMode(mode: CameraRotMode): void {
    this.cameraSampler.setRotationMode(mode);
  }

  sampleCameraCanvas(nowMs: number, minIntervalMs = 80): HTMLCanvasElement | null {
    if (!this.session || !this.latestFrame || !this.refSpace || !this.cameraAccessGranted) {
      return null;
    }
    return this.cameraSampler.sample(this.session, this.latestFrame, this.refSpace, nowMs, minIntervalMs);
  }

  getCameraDiagnostics(): CameraSamplerDiagnostics {
    return this.cameraSampler.getDiagnostics();
  }

  getLastCameraCanvas(): HTMLCanvasElement | null {
    return this.cameraSampler.getLastCanvas();
  }

  isReadyToLock(): boolean {
    return this.hasReticleHit && !this.locked;
  }

  isLocked(): boolean {
    return this.locked;
  }

  lockToReticle(): boolean {
    if (!this.hasReticleHit || this.locked) return false;
    this.anchorMatrix.copy(computeWorldAnchorMatrix(new THREE.Matrix4(), this.reticleMatrix, true));
    this.locked = true;
    this.reticleGroup.visible = false;
    this.state = 'WORLD_EXPANDED';
    return true;
  }

  reanchor(): void {
    this.locked = false;
    this.hasReticleHit = false;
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
        this.hasReticleHit = false;
        this.reticleGroup.visible = false;
      }
    }

    if (this.reticleGroup.visible) {
      this.reticleRingMat.opacity = 0.72 + 0.24 * Math.sin(_nowMs * 0.006);
    }

    this.anchorMatrix.decompose(this.tmpPos, this.tmpQuat, this.tmpScale);
    this.tmpCamPos.setFromMatrixPosition(this.tmpCamWorld);

    return {
      tableMatrix: this.anchorMatrix,
      cameraMatrix: this.tmpCamWorld,
      state: this.locked ? 'WORLD_EXPANDED' : this.hasReticleHit ? 'ANCHOR_LOCKED' : 'SEARCHING_ANCHOR',
      visibleTags: 0,
      confidence: this.locked ? 0.96 : this.hasReticleHit ? 0.85 : 0,
      cameraDistanceM: this.tmpCamPos.distanceTo(this.tmpPos),
    };
  }

  private cleanupSessionRefs(): void {
    if (this.session) {
      this.session.removeEventListener('end', this.onEndBound);
      this.session = null;
    }
    this.hitTestSource = null;
    this.refSpace = null;
    this.latestFrame = null;
    this.hasViewProj = false;
    this.cameraAccessGranted = false;
    this.reticleGroup.visible = false;
    this.renderer.xr.enabled = false;
  }

  stop(): void {
    const active = this.session;
    this.cleanupSessionRefs();
    this.cameraSampler.dispose();
    if (active) {
      active.end().catch(() => undefined);
    }
    this.scene.remove(this.reticleGroup);
    for (const d of this.reticleDisposables) d.dispose();
    this.reticleDisposables = [];
  }
}
