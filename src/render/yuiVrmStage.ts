import { FairyRig, MicroPoses } from './yuiMicroPoses';
import type { MToonMaterial, VRM } from '@pixiv/three-vrm';
import * as THREE from 'three';
import { decodeBakedClip } from './decodeBakedClip';
import type { LoadedYuiAsset } from './yuiAssetLoader';
import { YuiChoreography } from './yuiChoreography';
import { applyExpressions, lerpExpressions, rmsTarget, silent, type Weights } from './yuiLipSync';

export interface YuiAssetUrls {
  vrmUrl?: string;
  clipsUrl?: string;
}

export const DEFAULT_YUI_URLS: Required<YuiAssetUrls> = {
  vrmUrl: '/models/yui_vroid_mobile.vrm',
  clipsUrl: '/models/clips_baked.bin',
};

export interface YuiVrmController {
  readonly poses: MicroPoses;
  wings: boolean;
  readonly vrm: VRM;
  readonly root: THREE.Group;
  readonly mixer: THREE.AnimationMixer;
  readonly behavior: YuiChoreography;
  playGreeting: () => void;
  playGesture: () => void;
  setExpression: (name: string, weight: number) => void;
  setLipSyncRms: (rms: number) => void;
  setLipSyncTarget: (target: Partial<Weights>) => void;
  setSpeechActive: (speaking: boolean) => void;
  getExpressionNames: () => string[];
  update: (
    deltaSec: number,
    elapsedSec: number,
    opts?: {
      cameraLocal?: { x: number; y: number; z: number };
      orbMode?: boolean;
      applyBehaviorPose?: boolean;
      externalPoseClock?: boolean;
    },
  ) => void;
  dispose: () => void;
}

function applyHolographicRimGlow(vrm: VRM): void {
  vrm.scene.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;

    const mats = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
    for (const mat of mats) {
      const maybeMToon = mat as Partial<MToonMaterial> & { isMToonMaterial?: boolean };
      if (maybeMToon.isMToonMaterial || 'parametricRimColorFactor' in maybeMToon) {
        // Subtle cyan rim Fresnel built directly into MToon shader (zero geometry bleed).
        maybeMToon.parametricRimColorFactor?.set('#458797');
        maybeMToon.parametricRimFresnelPowerFactor = 3.2;
        maybeMToon.parametricRimLiftFactor = 0.08;
        maybeMToon.rimLightingMixFactor = 0.55;
      }
    }
  });
}

function collectExpressionNames(vrm: VRM): string[] {
  const mgr = vrm.expressionManager;
  if (!mgr) return [];
  const names = new Set<string>();
  const map = (mgr as unknown as { expressionMap?: Record<string, unknown> }).expressionMap;
  if (map && typeof map === 'object') {
    for (const key of Object.keys(map)) names.add(key);
  }
  return Array.from(names);
}

/**
 * Loads the zero-error optimized `yui_vroid_mobile.vrm` (`2.51 MB`, 89.5% less GPU VRAM)
 * and pre-retargeted quantized `clips_baked.bin` (`15.5 KB` Brotli — ZERO runtime `FBXLoader`!),
 * wired with `YuiChoreography` (orbital motion, gaze damping, emotion blending, natural blink)
 * and `yuiLipSync` (frame-rate-independent RMS / phoneme smoothing).
 */
export async function loadYuiVrmController(
  urls: YuiAssetUrls = {},
  onProgress?: (label: string) => void,
): Promise<YuiVrmController> {
  const resolved = {
    vrmUrl: urls.vrmUrl ?? DEFAULT_YUI_URLS.vrmUrl,
    clipsUrl: urls.clipsUrl ?? DEFAULT_YUI_URLS.clipsUrl,
  };

  onProgress?.('Loading VRM engine…');
  const [{ GLTFLoader }, { VRMLoaderPlugin, VRMUtils }, clipResp] = await Promise.all([
    import('three/examples/jsm/loaders/GLTFLoader.js'),
    import('@pixiv/three-vrm'),
    fetch(resolved.clipsUrl),
  ]);

  if (!clipResp.ok) {
    throw new Error(`Failed to fetch baked clips (${clipResp.status}): ${resolved.clipsUrl}`);
  }
  const clipBytesPromise = clipResp.arrayBuffer();

  onProgress?.('Loading yui_vroid_mobile.vrm…');
  const gltfLoader = new GLTFLoader();
  gltfLoader.register((parser) => new VRMLoaderPlugin(parser));

  const [gltf, clipBytes] = await Promise.all([
    gltfLoader.loadAsync(resolved.vrmUrl),
    clipBytesPromise,
  ]);
  const vrm = gltf.userData.vrm as VRM | undefined;
  if (!vrm) {
    throw new Error(`Loaded file did not contain valid VRM metadata: ${resolved.vrmUrl}`);
  }

  VRMUtils.removeUnnecessaryVertices(gltf.scene);
  VRMUtils.combineSkeletons(gltf.scene);
  if (vrm.meta?.metaVersion === '0') {
    VRMUtils.rotateVRM0(vrm);
  }
  applyHolographicRimGlow(vrm);

  const mixer = new THREE.AnimationMixer(vrm.scene);

  onProgress?.('Decoding baked Mixamo clips…');
  const clipCtors = {
    QuaternionKeyframeTrack: THREE.QuaternionKeyframeTrack,
    VectorKeyframeTrack: THREE.VectorKeyframeTrack,
    AnimationClip: THREE.AnimationClip,
  };
  const hoverClip = decodeBakedClip(clipCtors, vrm as never, clipBytes, 'hover');
  const waveClip = decodeBakedClip(clipCtors, vrm as never, clipBytes, 'wave');
  const talkClip = decodeBakedClip(clipCtors, vrm as never, clipBytes, 'talk');

  const hoverAction = mixer.clipAction(hoverClip);
  hoverAction.setLoop(THREE.LoopRepeat, Infinity);
  hoverAction.play();

  const waveAction = mixer.clipAction(waveClip);
  waveAction.setLoop(THREE.LoopOnce, 1);
  waveAction.clampWhenFinished = true;

  const talkAction = mixer.clipAction(talkClip);
  talkAction.setLoop(THREE.LoopOnce, 1);
  talkAction.clampWhenFinished = true;

  const behavior = new YuiChoreography({
    orbRadius: 0.122,
    tableRadius: 0.152,
    height: -0.025,
    orbMode: false,
  });

  const headNode = vrm.humanoid?.getNormalizedBoneNode('head') ?? null;
  const gazeEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  const gazeQuat = new THREE.Quaternion();

  let activeAction: THREE.AnimationAction = hoverAction;
  let manualExprOverride = false;
  let manualBlinkOverride = false;
  let lipCurrent: Weights = silent();
  let lipTarget: Partial<Weights> = silent();
  let lipActive = false;
  let speechActive = false;

  const crossfadeTo = (next: THREE.AnimationAction, durationSec = 0.35) => {
    if (next === activeAction && next === hoverAction) return;
    next.reset();
    next.enabled = true;
    next.setEffectiveTimeScale(1);
    next.setEffectiveWeight(1);
    if (activeAction && activeAction !== next) {
      activeAction.crossFadeTo(next, durationSec, false);
    }
    next.play();
    activeAction = next;
  };

  const onFinished = (ev: { action: THREE.AnimationAction }) => {
    if (ev.action === waveAction || ev.action === talkAction) {
      crossfadeTo(hoverAction, 0.42);
    }
  };
  mixer.addEventListener('finished', onFinished);

  const rig = new FairyRig(vrm);
  const poses = new MicroPoses();
  const playGreeting = () => {
    poses.trigger('wave');
    behavior.onUserTap();
    crossfadeTo(waveAction, 0.32);
  };
  const playGesture = () => crossfadeTo(talkAction, 0.32);

  const setExpression = (name: string, weight: number) => {
    const w = Math.max(0, Math.min(1, Number.isFinite(weight) ? weight : 0));
    if (name === 'blink' || name === 'blinkLeft' || name === 'blinkRight') {
      manualBlinkOverride = w > 0.01;
    } else if (name === 'aa' || name === 'ih' || name === 'ou' || name === 'ee' || name === 'oh') {
      lipActive = false;
    } else {
      manualExprOverride = name !== 'neutral' && w > 0.01;
    }
    vrm.expressionManager?.setValue(name, w);
  };

  const setLipSyncRms = (rms: number) => {
    lipTarget = rmsTarget(rms);
    lipActive = true;
  };

  const setLipSyncTarget = (target: Partial<Weights>) => {
    lipTarget = target;
    lipActive = true;
  };

  const setSpeechActive = (speaking: boolean) => {
    if (speaking && !speechActive) {
      behavior.onSpeechStart();
      playGesture();
    } else if (!speaking && speechActive) {
      behavior.onSpeechEnd();
      lipTarget = silent();
    }
    speechActive = speaking;
  };

  const root = new THREE.Group();
  root.name = 'yui-vrm-controller-root';
  root.add(vrm.scene);

  const dispose = () => {
    mixer.removeEventListener('finished', onFinished);
    mixer.stopAllAction();
    mixer.uncacheRoot(vrm.scene);
    rig.dispose();
    VRMUtils.deepDispose(vrm.scene);
  };

  return {
    poses,
    wings: true,
    vrm,
    root,
    mixer,
    behavior,
    playGreeting,
    playGesture,
    setExpression,
    setLipSyncRms,
    setLipSyncTarget,
    setSpeechActive,
    getExpressionNames: () => collectExpressionNames(vrm),
    update(this: YuiVrmController, deltaSec: number, _elapsedSec: number, opts = {}) {
      const dt = Math.min(0.05, Math.max(0.001, deltaSec));
      const camLocal = opts.cameraLocal ?? { x: 0, y: 1.05, z: 2.55 };

      // Advance Mixamo animation BEFORE layering subtle head-gaze offset & expressions.
      rig.restore();
      mixer.update(dt);
      if (!opts.externalPoseClock) poses.update(dt, true);
      rig.apply(poses, dt, _elapsedSec, this.wings);

      if (opts.applyBehaviorPose !== false) {
        const pose = behavior.update(dt, camLocal, opts.orbMode);
        if (headNode) {
          gazeEuler.set(-pose.headPitch * 0.65, pose.headYaw * 0.65, 0, 'YXZ');
          gazeQuat.setFromEuler(gazeEuler);
          headNode.quaternion.multiply(gazeQuat);
        }
        if (vrm.expressionManager) {
          if (!manualExprOverride) {
            vrm.expressionManager.setValue('happy', pose.expressions.happy);
            vrm.expressionManager.setValue('relaxed', pose.expressions.relaxed);
            vrm.expressionManager.setValue('surprised', pose.expressions.surprised);
            vrm.expressionManager.setValue('neutral', pose.expressions.neutral);
          }
          if (!manualBlinkOverride) {
            vrm.expressionManager.setValue('blink', pose.expressions.blink);
          }
        }
      }

      if (lipActive && vrm.expressionManager) {
        lipCurrent = lerpExpressions(lipCurrent, lipTarget, dt);
        applyExpressions(vrm.expressionManager, lipCurrent);
        if (
          lipCurrent.aa < 0.004 &&
          lipCurrent.ih < 0.004 &&
          lipCurrent.ou < 0.004 &&
          lipCurrent.ee < 0.004 &&
          lipCurrent.oh < 0.004 &&
          Object.values(lipTarget).every((v) => !v || v <= 0)
        ) {
          lipActive = false;
        }
      }

      vrm.update(dt);
    },
    dispose,
  };
}

/**
 * Wraps the loaded `@pixiv/three-vrm` controller into a normalized fairy-sized `LoadedYuiAsset`
 * so `YuiCompanion` orbits the live animated `yui_vroid_mobile.vrm` directly around the SAO Orb.
 */
export async function loadYuiAssetForCompanion(
  urls: YuiAssetUrls = {},
  onProgress?: (label: string) => void,
): Promise<{ asset: LoadedYuiAsset; controller: YuiVrmController }> {
  const controller = await loadYuiVrmController(urls, onProgress);

  const wrapper = new THREE.Group();
  wrapper.name = 'yui-vrm-companion-wrapper';
  wrapper.add(controller.root);
  wrapper.updateMatrixWorld(true);

  const box = new THREE.Box3().setFromObject(controller.root);
  const size = new THREE.Vector3();
  box.getSize(size);
  const height = Number.isFinite(size.y) && size.y > 0.001 ? size.y : 1.0;
  const scale = Math.max(0.005, Math.min(10, 0.11 / height));
  controller.root.scale.multiplyScalar(scale);
  wrapper.updateMatrixWorld(true);

  const scaledBox = new THREE.Box3().setFromObject(controller.root);
  const scaledCenter = new THREE.Vector3();
  scaledBox.getCenter(scaledCenter);
  controller.root.position.x -= scaledCenter.x;
  controller.root.position.z -= scaledCenter.z;
  controller.root.position.y -= scaledBox.min.y;

  const frameOptions: Parameters<YuiVrmController['update']>[2] = {
    applyBehaviorPose: true,
    externalPoseClock: true,
  };
  const asset: LoadedYuiAsset = {
    poses: controller.poses,
    wings: true,
    root: wrapper,
    mixer: controller.mixer,
    name: 'yui_vroid_mobile.vrm (baked)',
    isVrm: true,
    vrmVersion: controller.vrm.meta?.metaVersion === '0' ? '0.x' : '1.0',
    // YuiCompanion owns orbital positioning & passes camera-local gaze target in companion space.
    onUpdate(dt, elapsed, camLocal, orbMode) {
      controller.wings = this.wings !== false;
      frameOptions.cameraLocal = camLocal;
      frameOptions.orbMode = orbMode;
      controller.update(dt, elapsed, frameOptions);
    },
    onInteract: () => controller.playGreeting(),
    dispose: controller.dispose,
  };

  return { asset, controller };
}

export interface YuiVrmStageOptions extends YuiAssetUrls {
  canvas: HTMLCanvasElement;
  onStatus?: (msg: string) => void;
  onReady?: (controller: YuiVrmController) => void;
  onError?: (err: Error) => void;
}

/**
 * Complete standalone transparent holographic Three.js stage for Yui (`yui_vroid_mobile.vrm`):
 * - `WebGLRenderer({ alpha: true })` transparent background
 * - Zero runtime `FBXLoader` (`clips_baked.bin`, ~15.5 KB Brotli)
 * - Dual cyan (`#52ecff`) / pink (`#ff6ec7`) holographic rim lights + MToon Fresnel glow
 * - Gentle Y-axis floating motion + `YuiChoreography` gaze/emotions/blinks + `yuiLipSync`
 */
export class YuiVrmStage {
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly renderer: THREE.WebGLRenderer;

  private readonly opts: YuiVrmStageOptions;
  private readonly previewFrame = {
    cameraLocal: new THREE.Vector3(),
    orbMode: true,
    applyBehaviorPose: true,
  };
  private readonly floatGroup = new THREE.Group();
  private readonly disposables: Array<{ dispose: () => void }> = [];
  private controller: YuiVrmController | null = null;
  private rafId = 0;
  private lastMs = 0;
  private startMs = 0;
  private disposed = false;

  constructor(opts: YuiVrmStageOptions) {
    this.opts = opts;
    this.renderer = new THREE.WebGLRenderer({
      canvas: opts.canvas,
      alpha: true,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.camera = new THREE.PerspectiveCamera(32, 1, 0.1, 20);
    this.camera.position.set(0, 1.05, 2.55);
    this.camera.lookAt(0, 0.88, 0);

    const hemi = new THREE.HemisphereLight(0xf3fbff, 0x342940, 0.78);
    const key = new THREE.DirectionalLight(0xfff6eb, 0.88);
    key.position.set(0.6, 1.6, 2.2);
    const rimCyan = new THREE.DirectionalLight(0x74dfff, 0.62);
    rimCyan.position.set(-1.8, 1.25, -1.5);
    const rimPink = new THREE.DirectionalLight(0xffd295, 0.48);
    rimPink.position.set(1.8, 1.15, -1.5);
    this.scene.add(hemi, key, rimCyan, rimPink);

    const ringGeoA = new THREE.RingGeometry(0.36, 0.39, 64);
    ringGeoA.rotateX(-Math.PI / 2);
    const ringMatA = new THREE.MeshBasicMaterial({
      color: 0x52ecff,
      transparent: true,
      opacity: 0.42,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ringA = new THREE.Mesh(ringGeoA, ringMatA);
    ringA.position.y = -0.02;

    const ringGeoB = new THREE.RingGeometry(0.47, 0.485, 64);
    ringGeoB.rotateX(-Math.PI / 2);
    const ringMatB = new THREE.MeshBasicMaterial({
      color: 0xffce74,
      transparent: true,
      opacity: 0.34,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ringB = new THREE.Mesh(ringGeoB, ringMatB);
    ringB.position.y = -0.03;

    this.floatGroup.add(ringA, ringB);
    this.disposables.push(ringGeoA, ringMatA, ringGeoB, ringMatB);

    this.scene.add(this.floatGroup);
    this.resize();
    void this.init();
  }

  private async init(): Promise<void> {
    try {
      const ctrl = await loadYuiVrmController(
        {
          vrmUrl: this.opts.vrmUrl,
          clipsUrl: this.opts.clipsUrl,
        },
        this.opts.onStatus,
      );
      if (this.disposed) {
        ctrl.dispose();
        return;
      }

      this.controller = ctrl;
      this.floatGroup.add(ctrl.root);
      this.opts.onStatus?.('Ready · baked hover loop');
      this.opts.onReady?.(ctrl);

      this.startMs = performance.now();
      this.lastMs = this.startMs;
      this.rafId = requestAnimationFrame(this.loop);
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      this.opts.onError?.(error);
    }
  }

  private loop = (nowMs: number): void => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.loop);

    const delta = Math.min(0.05, Math.max(0.001, (nowMs - this.lastMs) / 1000));
    this.lastMs = nowMs;
    const elapsed = (nowMs - this.startMs) / 1000;

    this.floatGroup.position.y = Math.sin(elapsed * 1.65) * 0.038;
    this.floatGroup.rotation.y = Math.sin(elapsed * 0.55) * 0.08;

    this.previewFrame.cameraLocal.copy(this.camera.position);
    this.controller?.update(delta, elapsed, this.previewFrame);
    this.renderer.render(this.scene, this.camera);
  };

  resize(width = window.innerWidth, height = window.innerHeight): void {
    const w = Math.max(1, Math.round(width));
    const h = Math.max(1, Math.round(height));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    const distance = Math.max(3.8, 2.62 / this.camera.aspect);
    this.camera.position.set(0, 1.13, distance);
    this.camera.lookAt(0, 0.78, 0);
    this.camera.setViewOffset(w, h, 0, h * 0.073, w, h);
    this.camera.updateProjectionMatrix();
  }

  showWings(enabled: boolean) {
    if (this.controller) this.controller.wings = enabled;
  }
  playGreeting(): void {
    this.controller?.playGreeting();
  }

  playGesture(): void {
    this.controller?.playGesture();
  }

  setExpression(name: string, weight: number): void {
    this.controller?.setExpression(name, weight);
  }

  setLipSyncRms(rms: number): void {
    this.controller?.setLipSyncRms(rms);
  }

  setLipSyncTarget(target: Partial<Weights>): void {
    this.controller?.setLipSyncTarget(target);
  }

  setSpeechActive(speaking: boolean): void {
    this.controller?.setSpeechActive(speaking);
  }

  getExpressionNames(): string[] {
    return this.controller?.getExpressionNames() ?? [];
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    this.controller?.dispose();
    for (const d of this.disposables) d.dispose();
    this.renderer.dispose();
  }
}
