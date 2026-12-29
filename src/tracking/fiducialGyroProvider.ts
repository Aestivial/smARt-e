import * as THREE from 'three';
import type { TrackingState } from '../core/types';
import { OneEuroQuaternion, OneEuroVec3 } from './oneEuroFilter';
import type { TrackingFrame, TrackingProvider } from './trackerInterface';
import type { WorkerDetectResponse } from './multiTagWorker';
import MultiTagWorker from './multiTagWorker?worker';

export interface FiducialTrackerOptions {
  videoEl: HTMLVideoElement;
  baseScreenWidthM: number;
  baseScreenAspect: number;
  /** Vertical FOV in degrees matching the Three.js PerspectiveCamera (mobile rear camera ≈ 54–62°). */
  fovDeg?: number;
}

const Q_SCREEN_OFFSET = new THREE.Quaternion().setFromAxisAngle(
  new THREE.Vector3(1, 0, 0),
  -Math.PI / 2,
);
const Z_AXIS = new THREE.Vector3(0, 0, 1);

/**
 * Computes W3C DeviceOrientation -> Three.js camera world orientation quaternion
 * with screen-orientation compensation.
 */
export function deviceOrientationToCameraQuat(
  alphaDeg: number,
  betaDeg: number,
  gammaDeg: number,
  screenAngleDeg: number,
  out = new THREE.Quaternion(),
): THREE.Quaternion {
  const alpha = THREE.MathUtils.degToRad(alphaDeg);
  const beta = THREE.MathUtils.degToRad(betaDeg);
  const gamma = THREE.MathUtils.degToRad(gammaDeg);
  const orient = THREE.MathUtils.degToRad(screenAngleDeg);

  // Intrinsic Z-X'-Y'' ('YXZ' in Three.js) per W3C DeviceOrientation spec.
  const euler = new THREE.Euler(beta, alpha, -gamma, 'YXZ');
  out.setFromEuler(euler);
  // Rotate camera out the back of the device (-Z) rather than screen normal.
  out.multiply(Q_SCREEN_OFFSET);
  // Compensate portrait / landscape screen rotation.
  const qScreen = new THREE.Quaternion().setFromAxisAngle(Z_AXIS, -orient);
  out.multiply(qScreen);
  return out;
}

/**
 * Computes effective focal length in pixels for the sampled video frame, accounting for
 * how CSS `object-fit: cover` scales the stream into the viewport.
 */
export function computeSampleFocalPx(
  sampleW: number,
  sampleH: number,
  viewportW: number,
  viewportH: number,
  verticalFovDeg: number,
): number {
  const vFovRad = THREE.MathUtils.degToRad(verticalFovDeg);
  const videoAspect = sampleW / Math.max(1, sampleH);
  const viewAspect = viewportW / Math.max(1, viewportH);

  // When viewport is narrower than video (portrait phone watching landscape camera),
  // object-fit: cover matches vertical height so vertical FOV matches directly.
  if (viewAspect <= videoAspect) {
    return (sampleH * 0.5) / Math.tan(vFovRad * 0.5);
  }
  // When viewport is wider than video, object-fit: cover matches horizontal width.
  const hFovHalf = Math.atan(Math.tan(vFovRad * 0.5) * viewAspect);
  return (sampleW * 0.5) / Math.tan(hFovHalf);
}

/**
 * Universal camera tracker (Android Chrome fallback, iOS Safari, Desktop webcam).
 * Runs 4-corner ARUCO_MIP_36h12 detection in a Web Worker, rejects single-frame outlier jumps,
 * smooths with One-Euro filters, and falls back smoothly to camera-space DeviceOrientation rotation.
 */
export class FiducialGyroProvider implements TrackingProvider {
  readonly name = 'Fiducial + Gyro (Universal)';
  private videoEl: HTMLVideoElement;
  private widthM: number;
  private aspect: number;
  private fovDeg: number;

  private stream: MediaStream | null = null;
  private worker: Worker | null = null;
  private workerBusy = false;
  private stopped = false;
  private sampleCanvas: HTMLCanvasElement;
  private sampleCtx: CanvasRenderingContext2D;
  private scanIntervalMs = 75;
  private refocusTimer: ReturnType<typeof setTimeout> | null = null;

  private posFilter = new OneEuroVec3(1.8, 0.14);
  private quatFilter = new OneEuroQuaternion(1.5, 0.1);

  private state: TrackingState = 'INITIALIZING';
  private lastTableMatrix = new THREE.Matrix4().makeTranslation(0, -0.14, -0.52);
  private hasEverLocked = false;
  private lastLockMs = 0;
  private visibleTags = 0;
  private confidence = 0;
  private markerIds: number[] = [];
  private processMs = 0;
  private lastSampleMs = 0;

  // Outlier jump rejection state.
  private pendingOutlierPos: THREE.Vector3 | null = null;
  private lastAcceptedPos = new THREE.Vector3();

  // Inertial fallback orientation state.
  private currentGyroQuat = new THREE.Quaternion();
  private lockGyroQuat = new THREE.Quaternion();
  private lockTableMatrix = new THREE.Matrix4();
  private gyroAvailable = false;
  private onOrientationBound: (ev: DeviceOrientationEvent) => void;

  private tmpPos = new THREE.Vector3();
  private tmpQuat = new THREE.Quaternion();
  private tmpScale = new THREE.Vector3();
  private tmpDeltaQ = new THREE.Quaternion();
  private tmpInvCur = new THREE.Quaternion();
  private tmpOut = new THREE.Matrix4();

  constructor(opts: FiducialTrackerOptions) {
    this.videoEl = opts.videoEl;
    this.widthM = opts.baseScreenWidthM;
    this.aspect = opts.baseScreenAspect;
    this.fovDeg = opts.fovDeg ?? 58;

    this.sampleCanvas = document.createElement('canvas');
    this.sampleCanvas.width = 384;
    this.sampleCanvas.height = 216;
    const ctx = this.sampleCanvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('2D canvas context unavailable');
    this.sampleCtx = ctx;

    this.onOrientationBound = (ev: DeviceOrientationEvent) => this.handleOrientation(ev);
  }

  private getScreenAngle(): number {
    const orient = screen.orientation?.angle;
    if (typeof orient === 'number') return orient;
    const legacy = (window as Window & { orientation?: number }).orientation;
    return typeof legacy === 'number' ? legacy : 0;
  }

  private handleOrientation(ev: DeviceOrientationEvent): void {
    if (ev.alpha === null || ev.beta === null || ev.gamma === null) return;
    this.gyroAvailable = true;
    deviceOrientationToCameraQuat(
      ev.alpha,
      ev.beta,
      ev.gamma,
      this.getScreenAngle(),
      this.currentGyroQuat,
    );
  }

  async requestMotionPermission(): Promise<boolean> {
    const devOri = DeviceOrientationEvent as unknown as {
      requestPermission?: () => Promise<'granted' | 'denied'>;
    };
    if (typeof devOri?.requestPermission === 'function') {
      try {
        const res = await devOri.requestPermission();
        if (res === 'granted' && !this.stopped) {
          window.addEventListener('deviceorientation', this.onOrientationBound, true);
          return true;
        }
        return false;
      } catch {
        return false;
      }
    }
    if (!this.stopped) {
      window.addEventListener('deviceorientation', this.onOrientationBound, true);
    }
    return true;
  }

  async start(): Promise<void> {
    this.stopped = false;
    this.state = 'INITIALIZING';

    const stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: 1280 },
        height: { ideal: 720 },
        frameRate: { ideal: 60, min: 30 },
      },
      audio: false,
    });

    // Prevent leaked always-on camera tracks if user navigated away during permission prompt.
    if (this.stopped) {
      for (const track of stream.getTracks()) track.stop();
      return;
    }

    this.stream = stream;
    void this.applyCameraFocusDefaults();
    this.videoEl.srcObject = stream;
    this.videoEl.setAttribute('playsinline', 'true');
    this.videoEl.muted = true;
    await this.videoEl.play();

    if (this.stopped) {
      this.stop();
      return;
    }

    const devOri = DeviceOrientationEvent as unknown as { requestPermission?: unknown };
    if (typeof devOri?.requestPermission !== 'function') {
      window.addEventListener('deviceorientation', this.onOrientationBound, true);
    }

    this.worker = new MultiTagWorker();
    this.worker.onmessage = (ev: MessageEvent<WorkerDetectResponse>) => {
      this.workerBusy = false;
      this.handleWorkerResult(ev.data);
    };
    this.state = 'SEARCHING_ANCHOR';
  }

  private handleWorkerResult(res: WorkerDetectResponse): void {
    if (this.stopped) return;
    this.processMs = res.processMs;
    this.visibleTags = res.visibleTags;
    this.markerIds = res.markerIds;

    if (!res.found || !res.elements) return;

    const raw = new THREE.Matrix4().fromArray(res.elements);
    raw.decompose(this.tmpPos, this.tmpQuat, this.tmpScale);

    // Reject single-frame specular/glare jumps (> 0.35m) unless confirmed on a consecutive frame.
    if (this.hasEverLocked && res.ts - this.lastLockMs < 400) {
      const jumpDist = this.tmpPos.distanceTo(this.lastAcceptedPos);
      if (jumpDist > 0.35) {
        if (!this.pendingOutlierPos || this.tmpPos.distanceTo(this.pendingOutlierPos) > 0.12) {
          this.pendingOutlierPos = this.tmpPos.clone();
          return;
        }
      }
    }
    this.pendingOutlierPos = null;
    this.lastAcceptedPos.copy(this.tmpPos);

    const tSec = res.ts / 1000;
    const smoothPos = this.posFilter.filter(this.tmpPos, tSec);
    const smoothQuat = this.quatFilter.filter(this.tmpQuat, tSec);

    this.lastTableMatrix.compose(smoothPos, smoothQuat, new THREE.Vector3(1, 1, 1));
    this.lockTableMatrix.copy(this.lastTableMatrix);
    this.lockGyroQuat.copy(this.currentGyroQuat);
    this.hasEverLocked = true;
    this.lastLockMs = res.ts;
    this.confidence = res.confidence;
    this.state = 'ANCHOR_LOCKED';
  }

  private getVideoTrack(): MediaStreamTrack | null {
    return this.stream?.getVideoTracks?.()[0] ?? null;
  }

  private async applyCameraFocusDefaults(): Promise<void> {
    const track = this.getVideoTrack();
    if (!track || typeof track.applyConstraints !== 'function') return;
    try {
      const caps = (track.getCapabilities?.() ?? {}) as Record<string, unknown>;
      const adv: Record<string, unknown> = {};
      if (Array.isArray(caps.focusMode) && caps.focusMode.includes('continuous')) {
        adv.focusMode = 'continuous';
      }
      if (Array.isArray(caps.exposureMode) && caps.exposureMode.includes('continuous')) {
        adv.exposureMode = 'continuous';
      }
      if (Object.keys(adv).length > 0) {
        await track.applyConstraints({ advanced: [adv as MediaTrackConstraintSet] });
      }
    } catch {
      // Device does not support camera focus constraints.
    }
  }

  /**
   * Triggers a single-shot refocus pulse (optionally centered at normalized tap UV)
   * and returns to continuous autofocus when supported on Android Chrome.
   */
  async refocus(normX = 0.5, normY = 0.5): Promise<boolean> {
    const track = this.getVideoTrack();
    if (!track || typeof track.applyConstraints !== 'function') return false;
    try {
      const caps = (track.getCapabilities?.() ?? {}) as Record<string, unknown>;
      const adv: Record<string, unknown> = {};
      const supportsSingle = Array.isArray(caps.focusMode) && caps.focusMode.includes('single-shot');
      const supportsContinuous = Array.isArray(caps.focusMode) && caps.focusMode.includes('continuous');

      if (supportsSingle) adv.focusMode = 'single-shot';
      if ('pointsOfInterest' in caps) {
        adv.pointsOfInterest = [
          {
            x: Math.max(0.05, Math.min(0.95, normX)),
            y: Math.max(0.05, Math.min(0.95, normY)),
          },
        ];
      }
      if (Object.keys(adv).length === 0) return false;

      await track.applyConstraints({ advanced: [adv as MediaTrackConstraintSet] });
      if (this.refocusTimer) clearTimeout(this.refocusTimer);
      if (supportsContinuous) {
        this.refocusTimer = setTimeout(() => {
          if (!this.stopped) void this.applyCameraFocusDefaults();
        }, 750);
      }
      return true;
    } catch {
      return false;
    }
  }

  setScanIntervalMs(ms: number): void {
    this.scanIntervalMs = Math.max(45, Math.min(250, ms));
  }

  setBoardDimensions(widthM: number, aspect: number): void {
    this.widthM = widthM;
    this.aspect = aspect;
  }

  reanchor(): void {
    this.posFilter.reset();
    this.quatFilter.reset();
    this.pendingOutlierPos = null;
    this.hasEverLocked = false;
    this.confidence = 0;
    this.visibleTags = 0;
    this.markerIds = [];
    this.scanIntervalMs = 75;
    this.state = 'SEARCHING_ANCHOR';
  }

  update(nowMs: number): TrackingFrame | null {
    if (
      !this.stopped &&
      this.worker &&
      !this.workerBusy &&
      this.videoEl.readyState >= 2 &&
      nowMs - this.lastSampleMs > this.scanIntervalMs
    ) {
      const vw = this.videoEl.videoWidth || 640;
      const vh = this.videoEl.videoHeight || 360;
      const targetW = 384;
      const targetH = Math.max(160, Math.round((vh / vw) * targetW));
      if (this.sampleCanvas.width !== targetW || this.sampleCanvas.height !== targetH) {
        this.sampleCanvas.width = targetW;
        this.sampleCanvas.height = targetH;
      }

      this.sampleCtx.drawImage(this.videoEl, 0, 0, targetW, targetH);
      const img = this.sampleCtx.getImageData(0, 0, targetW, targetH);
      const focalPx = computeSampleFocalPx(
        targetW,
        targetH,
        window.innerWidth || targetW,
        window.innerHeight || targetH,
        this.fovDeg,
      );

      this.workerBusy = true;
      this.lastSampleMs = nowMs;
      this.worker.postMessage(
        {
          type: 'DETECT',
          width: targetW,
          height: targetH,
          buffer: img.data.buffer,
          baseScreenWidthM: this.widthM,
          baseScreenAspect: this.aspect,
          focalLengthPx: focalPx,
          ts: nowMs,
        },
        [img.data.buffer],
      );
    }

    if (!this.hasEverLocked) {
      return {
        tableMatrix: this.lastTableMatrix,
        state: this.state,
        visibleTags: 0,
        confidence: 0,
        cameraDistanceM: 0,
        processMs: this.processMs,
      };
    }

    const sinceLock = nowMs - this.lastLockMs;
    if (sinceLock > 350) {
      this.state = 'INERTIAL_FALLBACK';
      this.confidence = Math.max(0.15, Number((this.confidence * 0.985).toFixed(2)));
      if (this.gyroAvailable) {
        // Exact camera-frame transform: T_cam_cur = inv(q_cam_cur) * q_cam_lock * T_cam_lock
        this.tmpInvCur.copy(this.currentGyroQuat).invert();
        this.tmpDeltaQ.copy(this.tmpInvCur).multiply(this.lockGyroQuat);
        this.tmpOut.makeRotationFromQuaternion(this.tmpDeltaQ).multiply(this.lockTableMatrix);
        this.tmpOut.decompose(this.tmpPos, this.tmpQuat, this.tmpScale);
        return {
          tableMatrix: this.tmpOut,
          state: this.state,
          visibleTags: 0,
          confidence: this.confidence,
          cameraDistanceM: this.tmpPos.length(),
          markerIds: [],
          processMs: this.processMs,
        };
      }
    }

    this.lastTableMatrix.decompose(this.tmpPos, this.tmpQuat, this.tmpScale);
    return {
      tableMatrix: this.lastTableMatrix,
      state: this.state,
      visibleTags: this.visibleTags,
      confidence: this.confidence,
      cameraDistanceM: this.tmpPos.length(),
      markerIds: this.markerIds,
      processMs: this.processMs,
    };
  }

  stop(): void {
    this.stopped = true;
    if (this.refocusTimer) {
      clearTimeout(this.refocusTimer);
      this.refocusTimer = null;
    }
    window.removeEventListener('deviceorientation', this.onOrientationBound, true);
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    if (this.stream) {
      for (const track of this.stream.getTracks()) track.stop();
      this.stream = null;
    }
    this.videoEl.srcObject = null;
  }
}
