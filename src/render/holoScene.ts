import { SaoAmbientFx, CrystalPulse } from './widgets/saoAmbientFx';
import { QualityGovernor } from './qualityGovernor';
import type { YuiEmotion } from './yuiMicroPoses';
import * as THREE from 'three';
import { getDeckEligibleWidgets } from '../core/store';
import type { HologramWidget, LayoutMode, SceneState, StyleConfig, TelemetrySnapshot } from '../core/types';
import { Hand3DOccluder, type OccluderLandmark } from './hand3DOccluder';
import { createShockwaveMaterial } from './shaders/holoShader';
import { STYLE_PRESETS } from './styles';
import { ArcCoreWidget } from './widgets/arcCoreWidget';
import { BlueprintWidget } from './widgets/blueprintWidget';
import { ClockWidget } from './widgets/clockWidget';
import { GlobeWidget } from './widgets/globeWidget';
import { NoteWidget } from './widgets/noteWidget';
import { ORB_CENTER_Y, ORB_WIDGET_ID, OrbCore } from './widgets/orbCore';
import { RadarGridWidget } from './widgets/radarGridWidget';
import { TelemetryWidget } from './widgets/telemetryWidget';
import type { WidgetInstance } from './widgets/widgetTypes';
import { YUI_COMPANION_ID, YuiCompanion } from './widgets/yuiCompanion';
import type { LoadedYuiAsset } from './yuiAssetLoader';

export { ORB_WIDGET_ID, YUI_COMPANION_ID };

const TETHER_CURVE_SEGS = 8;
const SWIRL_TOTAL_RAD = 2.45;

function createWidgetInstance(widget: HologramWidget, style: StyleConfig): WidgetInstance {
  switch (widget.type) {
    case 'arc-core':
      return new ArcCoreWidget(widget, style);
    case 'radar-grid':
      return new RadarGridWidget(widget, style);
    case 'clock':
      return new ClockWidget(widget, style);
    case 'telemetry':
      return new TelemetryWidget(widget, style);
    case 'note':
      return new NoteWidget(widget, style);
    case 'blueprint':
      return new BlueprintWidget(widget, style);
    case 'globe':
      return new GlobeWidget(widget, style);
  }
}

function getHandleExtents(type: HologramWidget['type']): [number, number] {
  switch (type) {
    case 'clock':
    case 'telemetry':
      return [0.142, 0.084];
    case 'note':
      return [0.132, 0.078];
    case 'globe':
      return [0.102, 0.102];
    case 'blueprint':
      return [0.09, 0.09];
    case 'arc-core':
      return [0.132, 0.118];
    default:
      return [0.1, 0.1];
  }
}

function easeOutBack(t: number): number {
  const c1 = 1.45;
  const c3 = c1 + 1;
  const x = t - 1;
  return 1 + c3 * x * x * x + c1 * x * x;
}

/**
 * Unwraps WebXR ArrayCamera into its primary eye PerspectiveCamera and refreshes its inverse
 * matrices so Three.js Raycaster and projection math work accurately inside Android Chrome AR.
 */
export function resolvePickCamera(camera: THREE.Camera): THREE.Camera {
  if (camera instanceof THREE.ArrayCamera && camera.cameras.length > 0) {
    const eye = camera.cameras[0];
    eye.matrixWorldInverse.copy(eye.matrixWorld).invert();
    eye.projectionMatrixInverse.copy(eye.projectionMatrix).invert();
    return eye;
  }
  return camera;
}

/**
 * Picks ONLY explicit solid hit meshes (`userData.widgetHit === true`) inside visible slots,
 * preventing Three.js default 1-meter Points/Line thresholds or billboard glow sprites from
 * hijacking taps onto Arc Core.
 */
export function collectWidgetHitMeshes(widgetLayer: THREE.Object3D): THREE.Object3D[] {
  const out: THREE.Object3D[] = [];
  for (const slot of widgetLayer.children) {
    if (!slot.visible) continue;
    slot.traverse((obj) => {
      if (
        obj instanceof THREE.Mesh &&
        obj.userData.widgetHit === true &&
        !obj.userData.resizeHandle &&
        obj.visible
      ) {
        out.push(obj);
      }
    });
  }
  return out;
}

export interface PickHit {
  widgetId: string;
  isResizeHandle: boolean;
}

interface WidgetSlot {
  cuts: THREE.ShaderMaterial[];
  inst: WidgetInstance;
  slot: THREE.Group;
  handlesGroup: THREE.Group;
  handleDisposables: Array<{ dispose: () => void }>;
  handleMat: THREE.MeshBasicMaterial;
  handleGlowMat: THREE.MeshBasicMaterial;
  openPos: THREE.Vector3;
  openRotY: number;
  openScale: number;
  targetPos: THREE.Vector3;
  targetRotY: number;
  targetScale: number;
  visibleTarget: boolean;
  isDeckHero: boolean;
  widgetType: HologramWidget['type'];
  popTimer: number;
  localFlash: number;
  convergeP: number;
  convergeDelayIdx: number;
  divergeDelayIdx: number;
}

function buildCornerHandles(
  widgetId: string,
  type: HologramWidget['type'],
  style: StyleConfig,
): {
  group: THREE.Group;
  mat: THREE.MeshBasicMaterial;
  glowMat: THREE.MeshBasicMaterial;
  disposables: Array<{ dispose: () => void }>;
} {
  const group = new THREE.Group();
  group.visible = false;
  if (type === 'radar-grid') {
    const empty = new THREE.MeshBasicMaterial({ visible: false });
    return {
      group,
      mat: empty,
      glowMat: empty,
      disposables: [empty],
    };
  }

  const [hx, hy] = getHandleExtents(type);
  const pad = 0.006;
  const cxAbs = hx + pad;
  const cyAbs = hy + pad;
  const armLen = 0.022;
  const armThick = 0.0024;
  const disposables: Array<{ dispose: () => void }> = [];

  // Subtle frosted-glass L-bracket arms that blend seamlessly with the glass widget chrome.
  const hArmGeo = new THREE.PlaneGeometry(armLen, armThick);
  const vArmGeo = new THREE.PlaneGeometry(armThick, armLen);
  const mat = new THREE.MeshBasicMaterial({
    color: style.primaryHex,
    transparent: true,
    opacity: 0.48,
    side: THREE.DoubleSide,
    depthWrite: false,
    depthTest: true,
  });
  const glowHGeo = new THREE.PlaneGeometry(armLen + 0.004, armThick * 2.4);
  const glowVGeo = new THREE.PlaneGeometry(armThick * 2.4, armLen + 0.004);
  const glowMat = new THREE.MeshBasicMaterial({
    color: style.accentHex,
    transparent: true,
    opacity: 0.14,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    depthWrite: false,
    depthTest: true,
  });
  // Generous invisible touch/hand hit sphere so corner grabs remain forgiving.
  const hitGeo = new THREE.SphereGeometry(0.048, 8, 6);
  const hitMat = new THREE.MeshBasicMaterial({
    transparent: true,
    opacity: 0.0,
    depthWrite: false,
  });

  disposables.push(hArmGeo, vArmGeo, mat, glowHGeo, glowVGeo, glowMat, hitGeo, hitMat);

  const corners: Array<[number, number]> = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ];
  for (const [sx, sy] of corners) {
    const corner = new THREE.Group();
    corner.position.set(sx * cxAbs, sy * cyAbs, 0.007);

    // Arms point inward from each outer corner to frame the card delicately.
    const hArm = new THREE.Mesh(hArmGeo, mat);
    hArm.position.set(-sx * (armLen * 0.5 - armThick * 0.5), 0, 0);
    hArm.renderOrder = 10;

    const vArm = new THREE.Mesh(vArmGeo, mat);
    vArm.position.set(0, -sy * (armLen * 0.5 - armThick * 0.5), 0);
    vArm.renderOrder = 10;

    const glowH = new THREE.Mesh(glowHGeo, glowMat);
    glowH.position.set(-sx * (armLen * 0.5 - armThick * 0.5), 0, -0.001);
    glowH.renderOrder = 9;

    const glowV = new THREE.Mesh(glowVGeo, glowMat);
    glowV.position.set(0, -sy * (armLen * 0.5 - armThick * 0.5), -0.001);
    glowV.renderOrder = 9;

    const hit = new THREE.Mesh(hitGeo, hitMat);
    hit.userData.widgetId = widgetId;
    hit.userData.resizeHandle = true;
    hit.userData.widgetHit = true;
    hit.renderOrder = 11;

    corner.add(glowH, glowV, hArm, vArm, hit);
    group.add(corner);
  }

  return { group, mat, glowMat, disposables };
}

export class HoloScene {
  readonly scene = new THREE.Scene();
  readonly tableRoot = new THREE.Group();
  readonly widgetLayer = new THREE.Group();
  readonly tetherLayer = new THREE.Group();

  private slots = new Map<string, WidgetSlot>();
  private tetherMat: THREE.LineBasicMaterial;
  private tetherGeo: THREE.BufferGeometry;
  private tetherPts: Float32Array = new Float32Array(0);
  private orbCore: OrbCore;
  private yui: YuiCompanion;
  private handOccluder: Hand3DOccluder;
  private lastElapsedSec = 0;

  private lockPulseMesh: THREE.Mesh;
  private lockPulseMat: THREE.MeshBasicMaterial;
  private lockPulseProgress = 1.0;

  private themeWaveMesh: THREE.Mesh;
  private themeWaveMat: THREE.ShaderMaterial;
  private themeWaveProgress = 1.0;

  private raycaster = new THREE.Raycaster();
  private ndc = new THREE.Vector2();
  private invLayerMatrix = new THREE.Matrix4();
  private localRay = new THREE.Ray();
  private localPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private tmpHit = new THREE.Vector3();
  private tmpProj = new THREE.Vector3();
  private tmpCamWorld = new THREE.Vector3();
  private tmpOrbCenter = new THREE.Vector3();

  private currentStyle: StyleConfig = STYLE_PRESETS.sao;
  private ultraBloomBoost = false;
  private powered = true;
  private orbMode = false;
  private yuiEnabled = true;
  private orbInitialized = false;
  private orbVisibility = 0.0;
  private orbTransitionElapsed = 10.0;
  private layoutMode: LayoutMode = 'table';
  private lastDeckIndex = 0;
  private tableScale = 1.0;
  private reveal = 1.0;
  private flickFlash = 0.0;
  private batteryPct: number | null = null;
  private selectedId: string | null = null;
  private activeHandleWidgetId: string | null = null;

  // Adaptive quality governor state.
  private readonly quality = new QualityGovernor();
  private readonly ambient = new SaoAmbientFx();
  private readonly pulses = [new CrystalPulse(), new CrystalPulse(), new CrystalPulse()];
  private pulseIndex = 0;
  private themeAge = 1;
  private readonly motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  // Frame-local data. Consumers copy any values they need to retain.
  private readonly snapshot = {} as TelemetrySnapshot;
  private cachedStyle?: StyleConfig;
  private readonly cleanup = new AbortController();
  private readonly observer?: ResizeObserver;
  private bounds?: DOMRect;
  private invalidate = () => {
    this.bounds = undefined;
  };
  private canvasBounds() {
    return (this.bounds ??= this.renderer.domElement.getBoundingClientRect());
  }
  private slotsList: WidgetSlot[] = [];
  private warmed = false;
  private pendingDpr = false;
  prewarm(camera: THREE.Camera) {
    if (this.warmed || !this.renderer.compileAsync) return;
    this.warmed = true;
    for (const pulse of this.pulses) pulse.prepare(this.tableRoot);
    void this.renderer.compileAsync(this.scene, camera).catch(() => {
      this.warmed = false;
    });
  }
  get diagnostics() {
    return this.quality.tier.label + ' · ' + this.renderer.info.render.calls + ' draws';
  }
  get wingsEnabled() {
    return this.yui.wings;
  }
  setWings(on: boolean) {
    this.yui.wings = on;
  }
  triggerYuiEmotion(key: YuiEmotion) {
    this.yui.emotion(key);
  }

  private currentDpr = 1.25;
  private maxDpr = 1.5;

  private renderer: THREE.WebGLRenderer;

  constructor(renderer: THREE.WebGLRenderer, maxDpr = 1.5) {
    this.renderer = renderer;
    this.maxDpr = maxDpr;
    this.currentDpr = Math.min(window.devicePixelRatio || 1, maxDpr);
    this.renderer.setPixelRatio(this.currentDpr);

    this.raycaster = new THREE.Raycaster();
    this.raycaster.params.Line.threshold = 0.015;
    this.raycaster.params.Points.threshold = 0.015;

    this.tableRoot.matrixAutoUpdate = true;
    this.scene.add(this.tableRoot);

    this.handOccluder = new Hand3DOccluder(this.currentStyle);
    this.scene.add(this.handOccluder.group);

    this.tableRoot.add(this.tetherLayer);
    this.tableRoot.add(this.widgetLayer);

    this.orbCore = new OrbCore(this.currentStyle);
    this.tableRoot.add(this.orbCore.group);

    this.yui = new YuiCompanion(this.currentStyle);
    this.tableRoot.add(this.yui.group);

    this.tetherGeo = new THREE.BufferGeometry();
    this.tetherMat = new THREE.LineBasicMaterial({
      color: this.currentStyle.primaryHex,
      transparent: true,
      opacity: 0.28,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const tethers = new THREE.LineSegments(this.tetherGeo, this.tetherMat);
    tethers.renderOrder = 1;
    this.tetherLayer.add(tethers);

    // Expanding tabletop confirmation pulse played when the user locks anchor.
    const pulseGeo = new THREE.RingGeometry(0.94, 1.0, 56);
    pulseGeo.rotateX(-Math.PI / 2);
    this.lockPulseMat = new THREE.MeshBasicMaterial({
      color: 0x2eff9a,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.lockPulseMesh = new THREE.Mesh(pulseGeo, this.lockPulseMat);
    this.lockPulseMesh.position.y = 0.006;
    this.lockPulseMesh.visible = false;
    this.lockPulseMesh.renderOrder = 8;
    this.tableRoot.add(this.lockPulseMesh);

    // Subtle razor-thin theme transition shockwave ring sweeping across the tabletop.
    const waveGeo = new THREE.PlaneGeometry(1.0, 1.0);
    waveGeo.rotateX(-Math.PI / 2);
    this.themeWaveMat = createShockwaveMaterial(this.currentStyle.primaryHex, this.currentStyle.secondaryHex);
    this.themeWaveMesh = new THREE.Mesh(waveGeo, this.themeWaveMat);
    this.themeWaveMesh.position.y = 0.008;
    this.themeWaveMesh.visible = false;
    this.themeWaveMesh.renderOrder = 8;
    this.tableRoot.add(this.themeWaveMesh);

    this.tableRoot.add(this.ambient.mesh);
    this.observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(this.invalidate);
    this.observer?.observe(renderer.domElement);
    window.addEventListener('resize', this.invalidate, { signal: this.cleanup.signal });
    window.addEventListener('scroll', this.invalidate, { capture: true, signal: this.cleanup.signal });
    this.probeBattery();
  }

  private probeBattery(): void {
    const nav = navigator as Navigator & {
      getBattery?: () => Promise<{ level: number; addEventListener: EventTarget['addEventListener'] }>;
    };
    if (typeof nav.getBattery !== 'function') return;
    nav
      .getBattery()
      .then((bat) => {
        const update = () => {
          this.batteryPct = Math.round(bat.level * 100);
        };
        update();
        bat.addEventListener('levelchange', update, { signal: this.cleanup.signal });
      })
      .catch(() => undefined);
  }

  private recomputeStaggerIndices(): void {
    const list = Array.from(this.slots.values());
    // Sort by radial distance from center so outer widgets pull in first on converge,
    // and inner widgets bloom out first on diverge.
    list.sort((a, b) => {
      const da = Math.hypot(a.targetPos.x, a.targetPos.z);
      const db = Math.hypot(b.targetPos.x, b.targetPos.z);
      return db - da;
    });
    const maxIdx = Math.max(0, list.length - 1);
    for (let i = 0; i < list.length; i++) {
      list[i].convergeDelayIdx = Math.min(7, i);
      list[i].divergeDelayIdx = Math.min(7, maxIdx - i);
    }
  }

  private lastPulse = -1;
  private tapId = '';
  private tapTime = -1;
  tapWidget(widgetId: string) {
    const now = performance.now();
    if (this.tapId === widgetId && now - this.tapTime < 360) this.triggerYuiEmotion('curious');
    this.tapId = widgetId;
    this.tapTime = now;
    this.triggerTapFeedback(widgetId);
  }

  triggerTapFeedback(widgetId: string): void {
    const entry = this.slots.get(widgetId);
    if (!entry) return;
    if (!this.motion.matches && this.selectedId === widgetId && this.lastPulse !== this.lastElapsedSec) {
      this.pulses[this.pulseIndex++ % this.pulses.length].play(entry.inst.group);
      this.lastPulse = this.lastElapsedSec;
    }
    entry.popTimer = 0.28;
    entry.localFlash = 0.9;
  }

  triggerLockPulse(): void {
    this.triggerYuiEmotion('celebrate');
    this.lockPulseProgress = 0;
    this.lockPulseMesh.visible = true;
    this.flickFlash = 0.75;
  }

  setCornerHandleActive(widgetId: string | null): void {
    this.activeHandleWidgetId = widgetId;
    const effStyle = this.getEffectiveStyle();
    for (const [id, entry] of this.slots) {
      if (entry.widgetType === 'radar-grid') continue;
      const isHot = id === widgetId;
      entry.handleMat.color.set(isHot ? effStyle.accentHex : effStyle.primaryHex);
      entry.handleMat.opacity = isHot ? 0.92 : 0.48;
      entry.handleGlowMat.color.set(isHot ? effStyle.accentHex : effStyle.primaryHex);
      entry.handleGlowMat.opacity = isHot ? 0.34 : 0.14;
    }
  }

  triggerYuiTwirl(): void {
    this.yui.triggerTwirl();
  }

  setYuiModel(asset: LoadedYuiAsset | null): void {
    this.yui.setCustomAsset(asset);
  }

  getYuiModelName(): string {
    return this.yui.getModelName();
  }

  hasCustomYuiModel(): boolean {
    return this.yui.hasCustomAsset();
  }

  triggerThemeWave(): void {
    if (this.motion.matches) return;
    this.themeAge = 0;
    const effStyle = this.getEffectiveStyle();
    this.themeWaveMat.uniforms.uPrimaryColor.value.set(effStyle.primaryHex);
    this.themeWaveMat.uniforms.uSecondaryColor.value.set(effStyle.secondaryHex);
    this.themeWaveProgress = 0;
    this.themeWaveMesh.visible = true;
    this.flickFlash = Math.max(this.flickFlash, 0.36);
    if (this.orbMode) {
      this.orbCore.triggerShockwave('pulse');
    }
  }

  updateHandOcclusion(
    landmarks: ReadonlyArray<ReadonlyArray<OccluderLandmark>>,
    depthsM: ReadonlyArray<number>,
    camera: THREE.Camera,
  ): void {
    this.handOccluder.update(landmarks, depthsM, camera, this.getEffectiveStyle(), this.lastElapsedSec);
  }

  clearHandOcclusion(): void {
    this.handOccluder.clear();
  }

  getWidgetDepthM(widgetId: string, camera: THREE.Camera): number | null {
    if (!this.tableRoot.visible) return null;
    this.tableRoot.updateMatrixWorld(true);
    const pickCam = resolvePickCamera(camera);
    pickCam.getWorldPosition(this.tmpCamWorld);

    if (widgetId === ORB_WIDGET_ID) {
      if (!this.orbCore.group.visible) return null;
      this.orbCore.group.getWorldPosition(this.tmpProj);
      return this.tmpCamWorld.distanceTo(this.tmpProj);
    }

    const entry = this.slots.get(widgetId);
    if (!entry || !entry.slot.visible || !entry.visibleTarget) return null;
    entry.slot.getWorldPosition(this.tmpProj);
    return this.tmpCamWorld.distanceTo(this.tmpProj);
  }

  getWidgetScreenCenter(widgetId: string, camera: THREE.Camera): { x: number; y: number } | null {
    if (widgetId === ORB_WIDGET_ID) {
      const rect = this.canvasBounds();
      if (rect.width <= 0 || rect.height <= 0) return null;
      this.tableRoot.updateMatrixWorld(true);
      this.orbCore.group.getWorldPosition(this.tmpProj);
      this.tmpProj.project(resolvePickCamera(camera));
      return {
        x: rect.left + (this.tmpProj.x * 0.5 + 0.5) * rect.width,
        y: rect.top + (-this.tmpProj.y * 0.5 + 0.5) * rect.height,
      };
    }
    const entry = this.slots.get(widgetId);
    if (!entry) return null;
    const rect = this.canvasBounds();
    if (rect.width <= 0 || rect.height <= 0) return null;

    this.tableRoot.updateMatrixWorld(true);
    entry.slot.getWorldPosition(this.tmpProj);
    const pickCam = resolvePickCamera(camera);
    this.tmpProj.project(pickCam);
    return {
      x: rect.left + (this.tmpProj.x * 0.5 + 0.5) * rect.width,
      y: rect.top + (-this.tmpProj.y * 0.5 + 0.5) * rect.height,
    };
  }

  getEffectiveStyle(): StyleConfig {
    if (!this.ultraBloomBoost) return this.currentStyle;
    return (this.cachedStyle ??= {
      ...this.currentStyle,
      glowIntensity: this.currentStyle.glowIntensity * 1.32,
      streakStrength: Math.min(1.0, this.currentStyle.streakStrength * 1.22),
      gridOpacity: Math.min(0.75, this.currentStyle.gridOpacity * 1.22),
    });
  }

  syncState(state: SceneState): void {
    if (this.currentStyle.id !== state.styleId || this.ultraBloomBoost !== state.ultraBloom)
      this.cachedStyle = undefined;
    this.currentStyle = STYLE_PRESETS[state.styleId] ?? STYLE_PRESETS.sao;
    this.ultraBloomBoost = state.ultraBloom;
    const selectionChanged = this.selectedId !== state.selectedWidgetId;
    this.selectedId = state.selectedWidgetId;
    this.yuiEnabled = state.yuiEnabled;
    const effStyle = this.getEffectiveStyle();

    if (state.powered !== this.powered) {
      this.powered = state.powered;
    }

    const orbChanged = this.orbInitialized && state.orbMode !== this.orbMode;
    this.orbMode = state.orbMode;
    const keepOrbFixed = this.orbMode || (this.currentStyle.id === 'sao' && this.layoutMode === 'table');
    if (!this.orbInitialized) {
      this.orbInitialized = true;
      this.orbVisibility = keepOrbFixed ? 1.0 : 0.0;
    } else if (orbChanged) {
      if (!this.orbMode) this.triggerYuiEmotion('celebrate');
      this.orbTransitionElapsed = 0;
      if (!this.motion.matches) this.orbCore.triggerShockwave(this.orbMode ? 'converge' : 'diverge');
      this.flickFlash = Math.max(this.flickFlash, this.orbMode ? 0.45 : 0.85);
    }

    if (state.layoutMode !== this.layoutMode || state.deckIndex !== this.lastDeckIndex) {
      this.flickFlash = 1.0;
    }
    this.layoutMode = state.layoutMode;
    this.lastDeckIndex = state.deckIndex;

    this.tableScale = this.layoutMode === 'deck' ? 1.0 : state.tableScale;
    this.widgetLayer.scale.setScalar(this.tableScale);
    this.tetherLayer.scale.setScalar(this.tableScale);
    this.tetherMat.color.set(effStyle.primaryHex);
    this.orbCore.applyStyle(effStyle);
    this.yui.applyStyle(effStyle);

    const eligible = getDeckEligibleWidgets(state.widgets);
    const activeDeckWidget = eligible.length > 0 ? eligible[state.deckIndex % eligible.length] : null;

    const liveIds = new Set<string>();
    let topologyChanged = false;
    for (const w of state.widgets) {
      liveIds.add(w.id);
      let entry = this.slots.get(w.id);
      const isDeckHero = this.layoutMode === 'deck' && activeDeckWidget?.id === w.id;

      if (!entry) {
        topologyChanged = true;
        const inst = createWidgetInstance(w, effStyle);
        const slot = new THREE.Group();
        slot.userData.widgetId = w.id;
        slot.add(inst.group);

        const handles = buildCornerHandles(w.id, w.type, effStyle);
        slot.add(handles.group);

        const initP = this.orbMode ? 1.0 : 0.0;
        slot.position.set(w.position.x, w.position.y, w.position.z);
        slot.rotation.y = w.rotationY;
        slot.scale.setScalar(initP > 0.9 ? 0.001 : w.scale);
        this.widgetLayer.add(slot);
        const cuts: THREE.ShaderMaterial[] = [];
        inst.group.traverse((node) => {
          const mat = (node as THREE.Mesh).material;
          if (mat instanceof THREE.ShaderMaterial && mat.uniforms.uDissolve && !cuts.includes(mat))
            cuts.push(mat);
        });
        entry = {
          cuts,
          inst,
          slot,
          handlesGroup: handles.group,
          handleDisposables: handles.disposables,
          handleMat: handles.mat,
          handleGlowMat: handles.glowMat,
          openPos: new THREE.Vector3(w.position.x, w.position.y, w.position.z),
          openRotY: w.rotationY,
          openScale: w.scale,
          targetPos: new THREE.Vector3(w.position.x, w.position.y, w.position.z),
          targetRotY: w.rotationY,
          targetScale: w.scale,
          visibleTarget: w.visible,
          isDeckHero,
          widgetType: w.type,
          popTimer: 0,
          localFlash: 0,
          convergeP: initP,
          convergeDelayIdx: 0,
          divergeDelayIdx: 0,
        };
        this.slots.set(w.id, entry);
      } else {
        entry.inst.applyConfig(w, effStyle);
        const isHot = w.id === this.activeHandleWidgetId;
        entry.handleMat.color.set(isHot ? effStyle.accentHex : effStyle.primaryHex);
        entry.handleGlowMat.color.set(isHot ? effStyle.accentHex : effStyle.primaryHex);
        entry.isDeckHero = isDeckHero;
        entry.widgetType = w.type;
      }

      if (this.layoutMode === 'deck') {
        if (isDeckHero) {
          entry.targetPos.set(0, ORB_CENTER_Y, 0);
          entry.targetRotY = 0;
          entry.targetScale = w.type === 'globe' || w.type === 'arc-core' ? 1.16 : 1.18;
          entry.visibleTarget = true;
        } else if (w.type === 'radar-grid') {
          entry.targetPos.set(0, 0.002, 0);
          entry.targetRotY = 0;
          entry.targetScale = 0.28;
          entry.visibleTarget = w.visible;
        } else {
          entry.targetPos.set(0, 0.06, 0.04);
          entry.targetRotY = 0;
          entry.targetScale = 0.05;
          entry.visibleTarget = false;
        }
      } else {
        entry.targetPos.set(w.position.x, w.position.y, w.position.z);
        entry.targetRotY = w.rotationY;
        entry.targetScale = w.scale;
        // In Sword Art Online primary theme, the fixed central Orb replaces the Stark arc-core-main slot.
        entry.visibleTarget = this.currentStyle.id === 'sao' && w.id === 'arc-core-main' ? false : w.visible;
      }

      const isSelected = this.selectedId === w.id;
      entry.inst.setSelected(isSelected, effStyle);
      entry.handlesGroup.visible =
        isSelected && !this.orbMode && this.layoutMode === 'table' && w.type !== 'radar-grid' && w.visible;
    }

    for (const [id, entry] of this.slots) {
      if (!liveIds.has(id)) {
        topologyChanged = true;
        this.widgetLayer.remove(entry.slot);
        entry.inst.dispose();
        for (const d of entry.handleDisposables) d.dispose();
        this.slots.delete(id);
      }
    }

    if (selectionChanged && this.selectedId && !this.motion.matches) {
      const target = this.slots.get(this.selectedId);
      this.lastPulse = this.lastElapsedSec;
      if (target) this.pulses[this.pulseIndex++ % this.pulses.length].play(target.inst.group);
    }
    if (topologyChanged || orbChanged) {
      const needed = Math.max(1, this.slots.size) * TETHER_CURVE_SEGS * 6;
      if (this.tetherPts.length < needed) {
        if (this.tetherPts.length) this.tetherGeo.dispose();
        this.tetherPts = new Float32Array(needed);
        this.tetherGeo.setAttribute('position', new THREE.BufferAttribute(this.tetherPts, 3));
      }

      this.recomputeStaggerIndices();
      this.slotsList = Array.from(this.slots.values());
    }
  }

  private updateTethers(): void {
    if (this.reveal <= 0.12) {
      this.tetherLayer.visible = false;
      return;
    }

    const orbLocalY = ORB_CENTER_Y / Math.max(0.2, this.tableScale);

    let cursor = 0;
    let maxFlight = 0;
    for (const entry of this.slotsList) {
      if (!entry.slot.visible || !entry.visibleTarget) continue;

      const p = entry.convergeP;
      const inFlight = p > 0.015 && p < 0.96;

      if (inFlight) {
        if (entry.widgetType === 'radar-grid') continue;
        const flightStrength = Math.sin(p * Math.PI);
        if (flightStrength > maxFlight) maxFlight = flightStrength;

        // Curved quadratic Bezier energy streak whipping tangentially into the orb center.
        const sx = entry.slot.position.x;
        const sy = entry.slot.position.y;
        const sz = entry.slot.position.z;
        const ex = 0;
        const ey = orbLocalY;
        const ez = 0;

        // Perpendicular tangent vector in XZ plane for graceful vortex arc.
        const tx = -(sz - ez);
        const tz = sx - ex;
        const len = Math.max(0.001, Math.hypot(tx, tz));
        const arcOffset = Math.min(0.22, len * 0.42) * flightStrength;
        const cx = (sx + ex) * 0.5 + (tx / len) * arcOffset;
        const cy = (sy + ey) * 0.5 + 0.032 * flightStrength;
        const cz = (sz + ez) * 0.5 + (tz / len) * arcOffset;

        let prevX = sx;
        let prevY = sy;
        let prevZ = sz;
        for (let i = 1; i <= TETHER_CURVE_SEGS; i++) {
          const t = i / TETHER_CURVE_SEGS;
          const inv = 1 - t;
          const x = inv * inv * sx + 2 * inv * t * cx + t * t * ex;
          const y = inv * inv * sy + 2 * inv * t * cy + t * t * ey;
          const z = inv * inv * sz + 2 * inv * t * cz + t * t * ez;

          this.tetherPts[cursor++] = prevX;
          this.tetherPts[cursor++] = prevY;
          this.tetherPts[cursor++] = prevZ;
          this.tetherPts[cursor++] = x;
          this.tetherPts[cursor++] = y;
          this.tetherPts[cursor++] = z;

          prevX = x;
          prevY = y;
          prevZ = z;
        }
      } else if (
        !this.orbMode &&
        this.layoutMode === 'table' &&
        p <= 0.015 &&
        entry.widgetType !== 'arc-core' &&
        entry.widgetType !== 'radar-grid'
      ) {
        const pos = entry.slot.position;
        const topY = Math.max(0.01, pos.y - 0.072);
        this.tetherPts[cursor++] = 0;
        this.tetherPts[cursor++] = 0.004;
        this.tetherPts[cursor++] = 0;
        this.tetherPts[cursor++] = pos.x;
        this.tetherPts[cursor++] = 0.004;
        this.tetherPts[cursor++] = pos.z;

        this.tetherPts[cursor++] = pos.x;
        this.tetherPts[cursor++] = 0.004;
        this.tetherPts[cursor++] = pos.z;
        this.tetherPts[cursor++] = pos.x;
        this.tetherPts[cursor++] = topY;
        this.tetherPts[cursor++] = pos.z;
      }
    }

    const hasLines = cursor > 0;
    this.tetherLayer.visible = hasLines;
    if (!hasLines) return;

    const baseOpacity = this.ultraBloomBoost ? 0.4 : 0.25;
    this.tetherMat.opacity = (baseOpacity + maxFlight * 0.42) * this.reveal;
    const attr = this.tetherGeo.getAttribute('position') as THREE.BufferAttribute | undefined;
    if (attr) {
      this.tetherGeo.setDrawRange(0, cursor / 3);
      attr.needsUpdate = true;
    }
  }

  applyTableMatrix(matrix: THREE.Matrix4): void {
    this.tableRoot.matrixAutoUpdate = false;
    this.tableRoot.matrix.copy(matrix);
    this.tableRoot.matrixWorldNeedsUpdate = true;
  }

  setTableVisible(visible: boolean): void {
    this.tableRoot.visible = visible;
  }

  pickTargetAt(clientX: number, clientY: number, camera: THREE.Camera): PickHit | null {
    if (this.reveal < 0.15 || !this.tableRoot.visible) return null;
    const rect = this.canvasBounds();
    if (rect.width <= 0 || rect.height <= 0) return null;
    this.ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;

    this.tableRoot.updateMatrixWorld(true);
    this.raycaster.setFromCamera(this.ndc, resolvePickCamera(camera));

    // Tapping Yui in either orb or table mode triggers a playful spin-hop twirl!
    if (this.yuiEnabled && this.yui.group.visible) {
      const yuiHits = this.raycaster.intersectObject(this.yui.hitMesh, false);
      if (yuiHits.length > 0) {
        return { widgetId: YUI_COMPANION_ID, isResizeHandle: false };
      }
    }

    // When the central orb is visible (orbMode or fixed in SAO table mode), tapping it toggles orbMode.
    if (
      (this.orbMode || (this.currentStyle.id === 'sao' && this.layoutMode === 'table')) &&
      this.orbVisibility > 0.2 &&
      this.orbCore.group.visible
    ) {
      const orbHits = this.raycaster.intersectObject(this.orbCore.hitMesh, false);
      if (orbHits.length > 0) {
        return { widgetId: ORB_WIDGET_ID, isResizeHandle: false };
      }
      if (this.orbMode) return null;
    }

    // Check active corner resize handles first so thumb grabs on corners always resize cleanly.
    if (this.selectedId && this.layoutMode === 'table') {
      const selEntry = this.slots.get(this.selectedId);
      if (selEntry && selEntry.handlesGroup.visible && selEntry.convergeP < 0.1) {
        const handleTargets: THREE.Object3D[] = [];
        selEntry.handlesGroup.traverse((obj) => {
          if (obj.userData?.resizeHandle === true) handleTargets.push(obj);
        });
        const handleHits = this.raycaster.intersectObjects(handleTargets, false);
        if (handleHits.length > 0) {
          return { widgetId: this.selectedId, isResizeHandle: true };
        }
      }
    }

    // Raycast strictly against tagged solid widget hit meshes (never Points, Lines, Sprites, or beam cones!).
    const hitTargets = collectWidgetHitMeshes(this.widgetLayer);
    const hits = this.raycaster.intersectObjects(hitTargets, false);
    for (const hit of hits) {
      let cur: THREE.Object3D | null = hit.object;
      while (cur) {
        if (cur.userData?.widgetId) {
          const id = String(cur.userData.widgetId);
          const entry = this.slots.get(id);
          if (entry && entry.slot.visible && entry.visibleTarget && entry.convergeP < 0.25) {
            return { widgetId: id, isResizeHandle: false };
          }
          break;
        }
        cur = cur.parent;
      }
    }
    return null;
  }

  pickWidgetAt(clientX: number, clientY: number, camera: THREE.Camera): string | null {
    return this.pickTargetAt(clientX, clientY, camera)?.widgetId ?? null;
  }

  /**
   * Projects a screen pointer onto a horizontal plane y = dragY inside widgetLayer local space.
   * Works accurately across arbitrary tableRoot poses, WebXR ArrayCameras, and tableScale values.
   */
  projectPointerToTableXZ(
    clientX: number,
    clientY: number,
    camera: THREE.Camera,
    dragY: number,
  ): { x: number; z: number } | null {
    const rect = this.canvasBounds();
    if (rect.width <= 0 || rect.height <= 0) return null;
    this.ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.ndc, resolvePickCamera(camera));

    this.tableRoot.updateMatrixWorld(true);
    this.invLayerMatrix.copy(this.widgetLayer.matrixWorld).invert();
    this.localRay.copy(this.raycaster.ray).applyMatrix4(this.invLayerMatrix);
    this.localPlane.constant = -dragY;

    const hit = this.localRay.intersectPlane(this.localPlane, this.tmpHit);
    if (!hit) return null;
    return {
      x: Math.max(-1.2, Math.min(1.2, hit.x)),
      z: Math.max(-1.2, Math.min(1.2, hit.z)),
    };
  }

  update(
    dt: number,
    elapsedSec: number,
    partialTelemetry: Omit<TelemetrySnapshot, 'fps' | 'batteryPct' | 'drawCalls' | 'dpr'>,
    activeCamera?: THREE.Camera,
  ): TelemetrySnapshot {
    const reduced = this.motion.matches;
    const changed = this.quality.sample(dt);
    const tier = this.quality.tier;
    if (changed) this.pendingDpr = true;
    if (!this.renderer.xr.isPresenting && this.pendingDpr) {
      this.pendingDpr = false;
      this.currentDpr = Math.max(0.8, Math.min(window.devicePixelRatio || 1, this.maxDpr) * tier.scale);
      this.renderer.setPixelRatio(this.currentDpr);
    }
    this.themeAge = Math.min(1, this.themeAge + dt / 0.45);
    const themeCut = reduced || this.themeAge >= 1 ? 0 : Math.sin(Math.PI * this.themeAge) * 0.54;
    for (const pulse of this.pulses) pulse.step(reduced ? 1 : dt);
    const revealTarget = this.powered ? 1.0 : 0.0;
    if (reduced) this.reveal = revealTarget;
    const revealRate = 1 / 0.45;
    if (this.reveal < revealTarget) {
      this.reveal = Math.min(revealTarget, this.reveal + dt * revealRate);
    } else if (this.reveal > revealTarget) {
      this.reveal = Math.max(revealTarget, this.reveal - dt * revealRate);
    }

    this.flickFlash = Math.max(0, this.flickFlash - dt * 3.0);
    this.orbTransitionElapsed += dt;
    this.lastElapsedSec = elapsedSec;

    // Smoothly ramp central orb visibility (stays fixed ON in Sword Art Online table mode!).
    const orbVisTarget =
      this.orbMode || (this.currentStyle.id === 'sao' && this.layoutMode === 'table') ? 1.0 : 0.0;
    const orbVisRate = this.orbMode ? 3.8 : 3.4;
    if (this.orbVisibility < orbVisTarget) {
      this.orbVisibility = Math.min(orbVisTarget, this.orbVisibility + dt * orbVisRate);
    } else if (this.orbVisibility > orbVisTarget) {
      this.orbVisibility = Math.max(orbVisTarget, this.orbVisibility - dt * orbVisRate);
    }

    // Animate tabletop lock confirmation ripple ring.
    if (this.lockPulseProgress < 1.0) {
      this.lockPulseProgress = Math.min(1.0, this.lockPulseProgress + dt * 1.5);
      const ease = 1 - Math.pow(1 - this.lockPulseProgress, 3);
      const radius = 0.05 + ease * 0.68;
      this.lockPulseMesh.scale.set(radius, 1, radius);
      this.lockPulseMat.opacity = (1 - this.lockPulseProgress) * 0.9;
      this.lockPulseMesh.visible = this.lockPulseProgress < 0.99;
    }

    // Animate subtle theme transition shockwave ring sweeping outward on the table.
    if (this.themeWaveProgress < 1.0) {
      this.themeWaveProgress = Math.min(1.0, this.themeWaveProgress + dt * 1.75);
      const ease = 1 - Math.pow(1 - this.themeWaveProgress, 3);
      const diameter = 0.14 + ease * 1.38;
      this.themeWaveMesh.scale.set(diameter, 1, diameter);
      this.themeWaveMat.uniforms.uOpacity.value = (1 - ease) * 0.68 * this.reveal;
      this.themeWaveMesh.visible = this.themeWaveProgress < 0.99;
    } else {
      this.themeWaveMesh.visible = false;
    }

    const telemetry = Object.assign(this.snapshot, partialTelemetry);
    telemetry.fps = this.quality.fps;
    telemetry.batteryPct = this.batteryPct;
    telemetry.drawCalls = this.renderer.info.render.calls;
    telemetry.dpr = Math.round(this.currentDpr * 100) / 100;

    const effStyle = this.getEffectiveStyle();
    const springT = 1 - Math.exp(-dt * 12.5);
    const orbLocalY = ORB_CENTER_Y / Math.max(0.2, this.tableScale);
    this.tmpOrbCenter.set(0, orbLocalY, 0);

    for (const entry of this.slotsList) {
      // 1) Update smooth open-state pose.
      entry.openPos.lerp(entry.targetPos, springT);
      entry.openScale = THREE.MathUtils.lerp(entry.openScale, entry.targetScale, springT);

      let dRot = entry.targetRotY - entry.openRotY;
      while (dRot > Math.PI) dRot -= Math.PI * 2;
      while (dRot < -Math.PI) dRot += Math.PI * 2;
      entry.openRotY += dRot * springT;

      // 2) Advance staggered converge/diverge progress (0 = open, 1 = collapsed into orb).
      const delay = (this.orbMode ? entry.convergeDelayIdx : entry.divergeDelayIdx) * 0.04;
      if (reduced) entry.convergeP = Number(this.orbMode);
      else if (this.orbTransitionElapsed >= delay) {
        if (this.orbMode && entry.convergeP < 1.0) {
          entry.convergeP = Math.min(1.0, entry.convergeP + dt / 0.42);
        } else if (!this.orbMode && entry.convergeP > 0.0) {
          entry.convergeP = Math.max(0.0, entry.convergeP - dt / 0.5);
        }
      }

      // 3) Compose swirled converge or staggered-overshoot diverge transform around orb center.
      const p = entry.convergeP;
      let renderScale = entry.openScale;
      if (p > 0.0005) {
        const isGrid = entry.widgetType === 'radar-grid';
        const centerY = isGrid ? entry.openPos.y : this.tmpOrbCenter.y;
        const ox = entry.openPos.x - this.tmpOrbCenter.x;
        const oy = entry.openPos.y - centerY;
        const oz = entry.openPos.z - this.tmpOrbCenter.z;

        let radialMult: number;
        let swirlRad: number;
        let scaleMult: number;
        let yArc: number;

        if (this.orbMode) {
          // Converging inward: accelerating magnetic vortex spiral into the singularity.
          radialMult = Math.max(0, 1 - p * p * p);
          swirlRad = p * p * SWIRL_TOTAL_RAD;
          scaleMult = Math.max(0.001, 1 - Math.pow(p, 1.55));
          yArc = isGrid ? 0 : Math.sin(p * Math.PI) * 0.036;
        } else {
          // Diverging outward: crisp elastic radial burst with subtle ~7% overshoot.
          const t = 1 - p;
          const burst = easeOutBack(t);
          radialMult = burst;
          swirlRad = p * p * 1.9;
          scaleMult = Math.max(0.001, burst);
          yArc = isGrid ? 0 : Math.sin(t * Math.PI) * 0.026;
        }

        const cosA = Math.cos(swirlRad);
        const sinA = Math.sin(swirlRad);
        const rx = (ox * cosA - oz * sinA) * radialMult;
        const rz = (ox * sinA + oz * cosA) * radialMult;

        entry.slot.position.set(
          this.tmpOrbCenter.x + rx,
          centerY + oy * radialMult + yArc,
          this.tmpOrbCenter.z + rz,
        );
        entry.slot.rotation.y = entry.openRotY + (isGrid ? swirlRad * 0.55 : swirlRad * 0.65);
        renderScale = Math.max(0.001, entry.openScale * scaleMult);
      } else {
        entry.slot.position.copy(entry.openPos);
        entry.slot.rotation.y = entry.openRotY;
      }

      // Tactile shrink-and-pop feedback when tapped or resized.
      let popMult = 1.0;
      if (entry.popTimer > 0) {
        entry.popTimer = Math.max(0, entry.popTimer - dt);
        const u = 1 - entry.popTimer / 0.28;
        if (u < 0.34) {
          popMult = 1 - 0.2 * Math.sin((u / 0.34) * (Math.PI * 0.5));
        } else if (u < 0.72) {
          const t2 = (u - 0.34) / 0.38;
          popMult = 0.8 + 0.28 * Math.sin(t2 * (Math.PI * 0.5));
        } else {
          const t3 = (u - 0.72) / 0.28;
          popMult = 1.08 - 0.08 * t3;
        }
      }
      entry.localFlash = Math.max(0, entry.localFlash - dt * 3.8);

      entry.slot.scale.setScalar(renderScale);
      entry.handlesGroup.visible =
        this.selectedId === entry.inst.id &&
        !this.orbMode &&
        p <= 0.02 &&
        this.layoutMode === 'table' &&
        entry.widgetType !== 'radar-grid' &&
        entry.visibleTarget;

      const shouldShow =
        this.reveal > 0.01 &&
        p < 0.96 &&
        (entry.visibleTarget || (this.layoutMode === 'deck' && entry.openScale > 0.14));
      entry.slot.visible = shouldShow;

      if (shouldShow) {
        const cardFlash = Math.max(
          entry.localFlash,
          entry.isDeckHero ? this.flickFlash : this.flickFlash * 0.3,
          p > 0.05 && p < 0.9 ? Math.sin(p * Math.PI) * 0.55 : 0,
        );
        // Reset inner group scale before update so popMult never compounds across frames on panels.
        entry.inst.group.scale.setScalar(1.0);
        const cut = Math.max(themeCut, p, 1 - this.reveal);
        for (const mat of entry.cuts) mat.uniforms.uDissolve.value = cut;
        entry.inst.update(dt, elapsedSec, effStyle, telemetry, this.reveal, cardFlash);
        const currentInner = entry.inst.group.scale.x;
        entry.inst.group.scale.setScalar(Math.max(0.001, currentInner * popMult));
      }
    }

    this.orbCore.update(dt, elapsedSec, this.orbVisibility, this.reveal, effStyle);
    this.ambient.mesh.position.y = ORB_CENTER_Y;
    this.ambient.update(
      dt,
      elapsedSec,
      this.orbMode,
      effStyle.id === 'sao',
      this.reveal,
      reduced ? 0 : tier.crystals,
    );
    this.yui.interval = tier.interval;
    this.yui.reduced = reduced;
    this.yui.update(dt, elapsedSec, this.yuiEnabled, this.reveal, this.orbMode, effStyle, activeCamera);
    this.updateTethers();
    return telemetry;
  }

  dispose(): void {
    for (const entry of this.slotsList) {
      this.widgetLayer.remove(entry.slot);
      entry.inst.dispose();
      for (const d of entry.handleDisposables) d.dispose();
    }
    this.slots.clear();
    this.slotsList.length = 0;
    this.observer?.disconnect();
    this.cleanup.abort();
    this.ambient.dispose();
    for (const pulse of this.pulses) pulse.dispose();
    this.orbCore.dispose();
    this.yui.dispose();
    this.handOccluder.dispose();
    this.tetherGeo.dispose();
    this.tetherMat.dispose();
    this.lockPulseMesh.geometry.dispose();
    this.lockPulseMat.dispose();
    this.themeWaveMesh.geometry.dispose();
    this.themeWaveMat.dispose();
  }
}