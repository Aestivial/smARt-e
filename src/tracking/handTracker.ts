import { HandGestureDetector } from './handGestures';
import type { HandFrameState, HandPoint } from './handGestures';

export type HandTrackerStatus = 'idle' | 'loading' | 'active' | 'unavailable' | 'error';

export interface HandTrackerOptions {
  videoEl?: HTMLVideoElement;
  mirror?: boolean;
  onFrame: (state: HandFrameState) => void;
  onStatus?: (status: HandTrackerStatus, detail?: string) => void;
}

const MEDIAPIPE_VISION_BUNDLE_URL = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.32/vision_bundle.mjs';
const MEDIAPIPE_WASM_URL = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.32/wasm';
const HAND_LANDMARKER_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/latest/hand_landmarker.task';

// Cap inference at ~24-30 Hz to keep thermal/GPU headroom on mobile and desktop.
const MIN_FRAME_INTERVAL_MS = 34;

interface MediaPipeCategory {
  categoryName?: string;
  displayName?: string;
  score?: number;
}

interface MediaPipeHandLandmarkerResult {
  landmarks?: HandPoint[][];
  handedness?: MediaPipeCategory[][];
}

interface MediaPipeHandLandmarker {
  detectForVideo(
    image: HTMLVideoElement | HTMLCanvasElement | ImageBitmap,
    timestampMs: number,
  ): MediaPipeHandLandmarkerResult;
  close(): void;
}

interface MediaPipeVisionModule {
  FilesetResolver: {
    forVisionTasks(basePath: string): Promise<unknown>;
  };
  HandLandmarker: {
    createFromOptions(
      fileset: unknown,
      options: {
        baseOptions: {
          modelAssetPath: string;
          delegate: 'GPU' | 'CPU';
        };
        runningMode: 'VIDEO';
        numHands: number;
        minHandDetectionConfidence?: number;
        minHandPresenceConfidence?: number;
        minTrackingConfidence?: number;
      },
    ): Promise<MediaPipeHandLandmarker>;
  };
}

function formatError(err: unknown): string {
  if (err instanceof Error && err.message) return err.message;
  return String(err);
}

function getSourceDimensions(source: HTMLVideoElement | HTMLCanvasElement | ImageBitmap): { w: number; h: number } {
  if (typeof HTMLVideoElement !== 'undefined' && source instanceof HTMLVideoElement) {
    return { w: source.videoWidth, h: source.videoHeight };
  }
  return { w: source.width, h: source.height };
}

function mapMediaError(err: unknown): { status: HandTrackerStatus; detail: string } {
  const name = err instanceof Error ? err.name : '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return { status: 'unavailable', detail: 'Camera permission denied.' };
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return { status: 'unavailable', detail: 'No camera device found.' };
  }
  if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError') {
    return {
      status: 'unavailable',
      detail: 'Camera is busy (WebXR AR may hold exclusive camera access). Try Snap Mic instead.',
    };
  }
  return { status: 'error', detail: formatError(err) };
}

/**
 * Lazy-loaded MediaPipe HandLandmarker wrapper with zero static bundle weight.
 * Dynamically imports `@mediapipe/tasks-vision` from jsDelivr ESM CDN on `start()`,
 * runs inference at a capped ~24-30 Hz loop, and converts 21-landmark results
 * into smoothed gesture states via `HandGestureDetector`.
 */
export class HandTracker {
  private readonly opts: HandTrackerOptions;
  private readonly mirror: boolean;
  private readonly detector = new HandGestureDetector();

  private status: HandTrackerStatus = 'idle';
  private active = false;
  private startEpoch = 0;

  private landmarker: MediaPipeHandLandmarker | null = null;
  private videoEl: HTMLVideoElement | null = null;
  private createdVideoEl = false;
  private ownedStream: MediaStream | null = null;
  private assignedExternalStream = false;

  private rafId: number | null = null;
  private lastProcessMs = 0;
  private lastDetectTsMs = -1;
  private lastVideoTime = -1;

  constructor(opts: HandTrackerOptions) {
    this.opts = opts;
    this.mirror = opts.mirror ?? false;
  }

  getStatus(): HandTrackerStatus {
    return this.status;
  }

  isActive(): boolean {
    return this.active;
  }

  async start(stream?: MediaStream): Promise<void> {
    if (this.active || this.status === 'loading') return;

    const epoch = ++this.startEpoch;
    this.setStatus('loading', 'Loading hand tracking model...');

    try {
      // 1) Resolve / attach camera stream before spinning up the model loop.
      const resolvedVideo = this.ensureVideoElement();
      let activeStream = stream ?? null;

      if (!activeStream && !this.hasLiveVideoSource(resolvedVideo)) {
        if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
          this.setStatus('unavailable', 'Camera API unavailable in this browser context.');
          return;
        }

        try {
          activeStream = await navigator.mediaDevices.getUserMedia({
            video: {
              facingMode: 'user',
              width: { ideal: 640 },
              height: { ideal: 480 },
            },
            audio: false,
          });
        } catch (err) {
          if (epoch !== this.startEpoch) return;
          const mapped = mapMediaError(err);
          this.cleanupVideoAndStream();
          this.setStatus(mapped.status, mapped.detail);
          return;
        }

        if (epoch !== this.startEpoch) {
          activeStream.getTracks().forEach((t) => t.stop());
          return;
        }
        this.ownedStream = activeStream;
      }

      if (activeStream) {
        if (resolvedVideo.srcObject !== activeStream) {
          resolvedVideo.srcObject = activeStream;
          this.assignedExternalStream = !this.ownedStream;
        }
        resolvedVideo.playsInline = true;
        resolvedVideo.muted = true;
        if (resolvedVideo.paused) {
          try {
            await resolvedVideo.play();
          } catch {
            // Some browsers resolve play on metadata load; the rAF loop guards on readyState >= 2.
          }
        }
      }

      if (epoch !== this.startEpoch) {
        this.cleanupVideoAndStream();
        return;
      }

      // 2) Dynamically load @mediapipe/tasks-vision from jsDelivr ESM CDN (zero npm dep).
      const mod = (await import(/* @vite-ignore */ MEDIAPIPE_VISION_BUNDLE_URL)) as MediaPipeVisionModule;
      if (epoch !== this.startEpoch) {
        this.cleanupVideoAndStream();
        return;
      }

      if (!mod?.FilesetResolver || !mod?.HandLandmarker) {
        throw new Error('MediaPipe Tasks Vision module missing HandLandmarker exports.');
      }

      const vision = await mod.FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_URL);
      if (epoch !== this.startEpoch) {
        this.cleanupVideoAndStream();
        return;
      }

      // 3) Prefer GPU delegate; fall back cleanly to CPU delegate if WebGL/GPU init fails.
      let landmarker: MediaPipeHandLandmarker;
      let delegateUsed: 'GPU' | 'CPU' = 'GPU';
      try {
        landmarker = await mod.HandLandmarker.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: HAND_LANDMARKER_MODEL_URL,
            delegate: 'GPU',
          },
          runningMode: 'VIDEO',
          numHands: 2,
          minHandDetectionConfidence: 0.55,
          minHandPresenceConfidence: 0.55,
          minTrackingConfidence: 0.5,
        });
      } catch {
        delegateUsed = 'CPU';
        landmarker = await mod.HandLandmarker.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: HAND_LANDMARKER_MODEL_URL,
            delegate: 'CPU',
          },
          runningMode: 'VIDEO',
          numHands: 2,
          minHandDetectionConfidence: 0.55,
          minHandPresenceConfidence: 0.55,
          minTrackingConfidence: 0.5,
        });
      }

      if (epoch !== this.startEpoch) {
        try {
          landmarker.close();
        } catch {
          // Ignore close errors during cancellation.
        }
        this.cleanupVideoAndStream();
        return;
      }

      this.landmarker = landmarker;
      this.detector.reset();
      this.lastProcessMs = 0;
      this.lastDetectTsMs = -1;
      this.lastVideoTime = -1;
      this.active = true;
      this.setStatus('active', delegateUsed === 'CPU' ? 'Hand tracking active (CPU fallback).' : 'Hand tracking active.');

      this.scheduleLoop();
    } catch (err) {
      if (epoch !== this.startEpoch) return;
      this.cleanupAll();
      this.setStatus('error', formatError(err));
    }
  }

  stop(): void {
    this.startEpoch += 1;
    const hadActivity = this.active || this.status === 'loading' || this.landmarker !== null || this.ownedStream !== null;
    this.cleanupAll();
    if (hadActivity || this.status !== 'idle') {
      this.setStatus('idle');
    }
  }

  processFrame(source: HTMLVideoElement | HTMLCanvasElement | ImageBitmap, tsMs: number): void {
    if (!this.landmarker) return;

    if (typeof HTMLVideoElement !== 'undefined' && source instanceof HTMLVideoElement && source.readyState < 2) {
      return;
    }

    const { w, h } = getSourceDimensions(source);
    if (w <= 0 || h <= 0) return;

    // MediaPipe HandLandmarker VIDEO mode requires strictly increasing integer timestamps.
    const rawTs = Math.round(Number.isFinite(tsMs) ? tsMs : performance.now());
    const monotonicTs = Math.max(this.lastDetectTsMs + 1, rawTs);
    this.lastDetectTsMs = monotonicTs;

    let result: MediaPipeHandLandmarkerResult;
    try {
      result = this.landmarker.detectForVideo(source, monotonicTs);
    } catch (err) {
      this.setStatus('error', `Hand detection error: ${formatError(err)}`);
      return;
    }

    const rawLandmarks = result.landmarks ?? [];
    const landmarks: HandPoint[][] = this.mirror
      ? rawLandmarks.map((hand) => hand.map((p) => ({ x: 1 - p.x, y: p.y, z: p.z })))
      : rawLandmarks.map((hand) => hand.map((p) => ({ x: p.x, y: p.y, z: p.z })));

    const handedness = (result.handedness ?? []).map((cats) => cats[0]?.categoryName ?? cats[0]?.displayName ?? '');

    const frameState = this.detector.update(landmarks, handedness, monotonicTs);
    this.opts.onFrame(frameState);
  }

  private scheduleLoop(): void {
    if (!this.active || typeof requestAnimationFrame === 'undefined') return;
    this.rafId = requestAnimationFrame((nowMs) => {
      this.rafId = null;
      if (!this.active) return;

      const video = this.videoEl;
      if (video && video.readyState >= 2 && nowMs - this.lastProcessMs >= MIN_FRAME_INTERVAL_MS) {
        if (video.currentTime !== this.lastVideoTime) {
          this.lastVideoTime = video.currentTime;
          this.lastProcessMs = nowMs;
          this.processFrame(video, nowMs);
        }
      }

      this.scheduleLoop();
    });
  }

  private ensureVideoElement(): HTMLVideoElement {
    if (this.opts.videoEl) {
      this.videoEl = this.opts.videoEl;
      this.createdVideoEl = false;
      return this.opts.videoEl;
    }
    if (this.videoEl) return this.videoEl;

    const el = document.createElement('video');
    el.playsInline = true;
    el.muted = true;
    el.autoplay = true;
    this.videoEl = el;
    this.createdVideoEl = true;
    return el;
  }

  private hasLiveVideoSource(video: HTMLVideoElement): boolean {
    if (video.srcObject) {
      const tracks = typeof (video.srcObject as MediaStream).getVideoTracks === 'function'
        ? (video.srcObject as MediaStream).getVideoTracks()
        : [];
      return tracks.some((t) => t.readyState === 'live');
    }
    return video.readyState >= 2 && Boolean(video.currentSrc);
  }

  private cleanupVideoAndStream(): void {
    if (this.ownedStream) {
      this.ownedStream.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // Ignore track stop errors.
        }
      });
      if (this.videoEl && this.videoEl.srcObject === this.ownedStream) {
        this.videoEl.srcObject = null;
      }
      this.ownedStream = null;
    } else if (this.assignedExternalStream && this.createdVideoEl && this.videoEl) {
      this.videoEl.srcObject = null;
    }
    this.assignedExternalStream = false;

    if (this.createdVideoEl && this.videoEl) {
      this.videoEl.srcObject = null;
      this.videoEl = null;
      this.createdVideoEl = false;
    }
  }

  private cleanupAll(): void {
    this.active = false;
    if (this.rafId !== null) {
      if (typeof cancelAnimationFrame !== 'undefined') {
        cancelAnimationFrame(this.rafId);
      }
      this.rafId = null;
    }

    if (this.landmarker) {
      try {
        this.landmarker.close();
      } catch {
        // Ignore WASM teardown errors.
      }
      this.landmarker = null;
    }

    this.cleanupVideoAndStream();
    this.detector.reset();
    this.lastProcessMs = 0;
    this.lastDetectTsMs = -1;
    this.lastVideoTime = -1;
  }

  private setStatus(status: HandTrackerStatus, detail?: string): void {
    this.status = status;
    this.opts.onStatus?.(status, detail);
  }
}
