import * as THREE from 'three';
import { getDeckEligibleWidgets } from '../core/store';
import type { HologramWidget, LayoutMode, SceneState, StyleConfig, TelemetrySnapshot } from '../core/types';
import { STYLE_PRESETS } from './styles';
import { ArcCoreWidget } from './widgets/arcCoreWidget';
import { BlueprintWidget } from './widgets/blueprintWidget';
import { ClockWidget } from './widgets/clockWidget';
import { GlobeWidget } from './widgets/globeWidget';
import { NoteWidget } from './widgets/noteWidget';
import { RadarGridWidget } from './widgets/radarGridWidget';
import { TelemetryWidget } from './widgets/telemetryWidget';
import type { WidgetInstance } from './widgets/widgetTypes';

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
      if (obj.userData?.widgetHit === true && obj.visible) {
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
  inst: WidgetInstance;
  slot: THREE.Group;
  handlesGroup: THREE.Group;
  handleDisposables: Array<{ dispose: () => void }>;
  handleMat: THREE.MeshBasicMaterial;
  targetPos: THREE.Vector3;
  targetRotY: number;
  targetScale: number;
  visibleTarget: boolean;
  isDeckHero: boolean;
  widgetType: HologramWidget['type'];
  popTimer: number;
  localFlash: number;
}

function buildCornerHandles(
  widgetId: string,
  type: HologramWidget['type'],
  style: StyleConfig,
): { group: THREE.Group; mat: THREE.MeshBasicMaterial; disposables: Array<{ dispose: () => void }> } {
  const group = new THREE.Group();
  group.visible = false;
  if (type === 'radar-grid') {
    return {
      group,
      mat: new THREE.MeshBasicMaterial({ visible: false }),
      disposables: [],
    };
  }

  const [hx, hy] = getHandleExtents(type);
  const disposables: Array<{ dispose: () => void }> = [];

  const dotGeo = new THREE.SphereGeometry(0.011, 10, 8);
  const mat = new THREE.MeshBasicMaterial({
    color: style.secondaryHex,
    transparent: true,
    opacity: 0.96,
    depthTest: false,
  });
  const ringGeo = new THREE.RingGeometry(0.014, 0.019, 16);
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.85,
    side: THREE.DoubleSide,
    depthTest: false,
  });
  // Generous invisible touch hit sphere so thumbs on mobile grab corners reliably.
  const hitGeo = new THREE.SphereGeometry(0.044, 8, 6);
  const hitMat = new THREE.MeshBasicMaterial({
    transparent: true,
    opacity: 0.0,
    depthWrite: false,
  });

  disposables.push(dotGeo, mat, ringGeo, ringMat, hitGeo, hitMat);

  const corners: Array<[number, number]> = [
    [-hx, -hy],
    [hx, -hy],
    [hx, hy],
    [-hx, hy],
  ];
  for (const [cx, cy] of corners) {
    const corner = new THREE.Group();
    corner.position.set(cx, cy, 0.008);

    const vis = new THREE.Mesh(dotGeo, mat);
    vis.renderOrder = 10;
    const halo = new THREE.Mesh(ringGeo, ringMat);
    halo.renderOrder = 9;
    const hit = new THREE.Mesh(hitGeo, hitMat);
    hit.userData.widgetId = widgetId;
    hit.userData.resizeHandle = true;
    hit.renderOrder = 11;

    corner.add(vis, halo, hit);
    group.add(corner);
  }

  return { group, mat, disposables };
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
  private lockPulseMesh: THREE.Mesh;
  private lockPulseMat: THREE.MeshBasicMaterial;
  private lockPulseProgress = 1.0;

  private raycaster = new THREE.Raycaster();
  private ndc = new THREE.Vector2();
  private invLayerMatrix = new THREE.Matrix4();
  private localRay = new THREE.Ray();
  private localPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private tmpHit = new THREE.Vector3();
  private tmpProj = new THREE.Vector3();

  private currentStyle: StyleConfig = STYLE_PRESETS['bpad-glass'];
  private ultraBloomBoost = false;
  private powered = true;
  private layoutMode: LayoutMode = 'table';
  private lastDeckIndex = 0;
  private reveal = 1.0;
  private flickFlash = 0.0;
  private batteryPct: number | null = null;
  private selectedId: string | null = null;

  // Adaptive quality governor state.
  private fpsWindow: number[] = [];
  private fps = 60;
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

    this.tableRoot.add(this.tetherLayer);
    this.tableRoot.add(this.widgetLayer);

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

    // Expanding tabletop confirmation pulse played when the user clicks Lock & Proceed.
    const pulseGeo = new THREE.RingGeometry(0.92, 1.0, 56);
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

    this.probeBattery();
  }

  private probeBattery(): void {
    const nav = navigator as Navigator & {
      getBattery?: () => Promise<{ level: number; addEventListener: (ev: string, fn: () => void) => void }>;
    };
    if (typeof nav.getBattery !== 'function') return;
    nav
      .getBattery()
      .then((bat) => {
        const update = () => {
          this.batteryPct = Math.round(bat.level * 100);
        };
        update();
        bat.addEventListener('levelchange', update);
      })
      .catch(() => undefined);
  }

  triggerTapFeedback(widgetId: string): void {
    const entry = this.slots.get(widgetId);
    if (!entry) return;
    entry.popTimer = 0.28;
    entry.localFlash = 0.9;
  }

  triggerLockPulse(): void {
    this.lockPulseProgress = 0;
    this.lockPulseMesh.visible = true;
    this.flickFlash = 0.75;
  }

  getWidgetScreenCenter(widgetId: string, camera: THREE.Camera): { x: number; y: number } | null {
    const entry = this.slots.get(widgetId);
    if (!entry) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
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
    return {
      ...this.currentStyle,
      glowIntensity: this.currentStyle.glowIntensity * 1.38,
      streakStrength: Math.min(1.0, this.currentStyle.streakStrength * 1.25),
      gridOpacity: Math.min(0.8, this.currentStyle.gridOpacity * 1.25),
    };
  }

  syncState(state: SceneState): void {
    this.currentStyle = STYLE_PRESETS[state.styleId] ?? STYLE_PRESETS['bpad-glass'];
    this.ultraBloomBoost = state.ultraBloom;
    this.selectedId = state.selectedWidgetId;
    const effStyle = this.getEffectiveStyle();

    if (state.powered !== this.powered) {
      this.powered = state.powered;
    }
    if (state.layoutMode !== this.layoutMode || state.deckIndex !== this.lastDeckIndex) {
      this.flickFlash = 1.0;
    }
    this.layoutMode = state.layoutMode;
    this.lastDeckIndex = state.deckIndex;

    const layerScale = this.layoutMode === 'deck' ? 1.0 : state.tableScale;
    this.widgetLayer.scale.setScalar(layerScale);
    this.tetherLayer.scale.setScalar(layerScale);
    this.tetherMat.color.set(effStyle.primaryHex);

    const eligible = getDeckEligibleWidgets(state.widgets);
    const activeDeckWidget =
      eligible.length > 0 ? eligible[state.deckIndex % eligible.length] : null;

    const liveIds = new Set<string>();
    for (const w of state.widgets) {
      liveIds.add(w.id);
      let entry = this.slots.get(w.id);
      const isDeckHero = this.layoutMode === 'deck' && activeDeckWidget?.id === w.id;

      if (!entry) {
        const inst = createWidgetInstance(w, effStyle);
        const slot = new THREE.Group();
        slot.userData.widgetId = w.id;
        slot.add(inst.group);

        const handles = buildCornerHandles(w.id, w.type, effStyle);
        slot.add(handles.group);

        slot.position.set(w.position.x, w.position.y, w.position.z);
        slot.rotation.y = w.rotationY;
        slot.scale.setScalar(w.scale);
        this.widgetLayer.add(slot);
        entry = {
          inst,
          slot,
          handlesGroup: handles.group,
          handleDisposables: handles.disposables,
          handleMat: handles.mat,
          targetPos: new THREE.Vector3(w.position.x, w.position.y, w.position.z),
          targetRotY: w.rotationY,
          targetScale: w.scale,
          visibleTarget: w.visible,
          isDeckHero,
          widgetType: w.type,
          popTimer: 0,
          localFlash: 0,
        };
        this.slots.set(w.id, entry);
      } else {
        entry.inst.applyConfig(w, effStyle);
        entry.handleMat.color.set(effStyle.secondaryHex);
        entry.isDeckHero = isDeckHero;
        entry.widgetType = w.type;
      }

      if (this.layoutMode === 'deck') {
        if (isDeckHero) {
          entry.targetPos.set(0, 0.145, 0);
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
        entry.visibleTarget = w.visible;
      }

      const isSelected = this.selectedId === w.id;
      entry.inst.setSelected(isSelected, effStyle);
      entry.handlesGroup.visible =
        isSelected && this.layoutMode === 'table' && w.type !== 'radar-grid' && w.visible;
    }

    for (const [id, entry] of this.slots) {
      if (!liveIds.has(id)) {
        this.widgetLayer.remove(entry.slot);
        entry.inst.dispose();
        for (const d of entry.handleDisposables) d.dispose();
        this.slots.delete(id);
      }
    }
  }

  private updateTethers(): void {
    const show = this.layoutMode === 'table' && this.reveal > 0.15;
    this.tetherLayer.visible = show;
    if (!show) return;

    this.tetherMat.opacity = (this.ultraBloomBoost ? 0.42 : 0.26) * this.reveal;
    const needed = this.slots.size * 12;
    if (this.tetherPts.length < needed) {
      this.tetherPts = new Float32Array(needed);
      this.tetherGeo.setAttribute('position', new THREE.BufferAttribute(this.tetherPts, 3));
    }

    let cursor = 0;
    for (const entry of this.slots.values()) {
      if (!entry.visibleTarget || entry.widgetType === 'arc-core' || entry.widgetType === 'radar-grid') {
        continue;
      }
      const p = entry.slot.position;
      const topY = Math.max(0.01, p.y - 0.072);
      this.tetherPts[cursor++] = 0;
      this.tetherPts[cursor++] = 0.004;
      this.tetherPts[cursor++] = 0;
      this.tetherPts[cursor++] = p.x;
      this.tetherPts[cursor++] = 0.004;
      this.tetherPts[cursor++] = p.z;

      this.tetherPts[cursor++] = p.x;
      this.tetherPts[cursor++] = 0.004;
      this.tetherPts[cursor++] = p.z;
      this.tetherPts[cursor++] = p.x;
      this.tetherPts[cursor++] = topY;
      this.tetherPts[cursor++] = p.z;
    }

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
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    this.ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;

    this.tableRoot.updateMatrixWorld(true);
    this.raycaster.setFromCamera(this.ndc, resolvePickCamera(camera));

    // Check active corner resize handles first so thumb grabs on corners always resize cleanly.
    if (this.selectedId && this.layoutMode === 'table') {
      const selEntry = this.slots.get(this.selectedId);
      if (selEntry && selEntry.handlesGroup.visible) {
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
          if (entry && entry.slot.visible && entry.visibleTarget) {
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
    const rect = this.renderer.domElement.getBoundingClientRect();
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
  ): TelemetrySnapshot {
    if (dt > 0 && dt < 0.5) {
      this.fpsWindow.push(1 / dt);
      if (this.fpsWindow.length > 30) this.fpsWindow.shift();
      if (this.fpsWindow.length === 30) {
        const avg = this.fpsWindow.reduce((a, b) => a + b, 0) / 30;
        this.fps = Math.round(avg);
        if (avg < 36 && this.currentDpr > 0.85) {
          this.currentDpr = Math.max(0.85, this.currentDpr - 0.15);
          this.renderer.setPixelRatio(this.currentDpr);
        } else if (avg > 55 && this.currentDpr < Math.min(window.devicePixelRatio || 1, this.maxDpr)) {
          this.currentDpr = Math.min(this.maxDpr, window.devicePixelRatio || 1, this.currentDpr + 0.08);
          this.renderer.setPixelRatio(this.currentDpr);
        }
      }
    }

    // Smooth horizontal streak reveal (boot ~0.42s, power-off shred ~0.26s).
    const revealTarget = this.powered ? 1.0 : 0.0;
    const revealRate = this.powered ? 2.4 : 3.8;
    if (this.reveal < revealTarget) {
      this.reveal = Math.min(revealTarget, this.reveal + dt * revealRate);
    } else if (this.reveal > revealTarget) {
      this.reveal = Math.max(revealTarget, this.reveal - dt * revealRate);
    }

    this.flickFlash = Math.max(0, this.flickFlash - dt * 3.2);

    // Animate tabletop lock confirmation ripple ring.
    if (this.lockPulseProgress < 1.0) {
      this.lockPulseProgress = Math.min(1.0, this.lockPulseProgress + dt * 1.5);
      const ease = 1 - Math.pow(1 - this.lockPulseProgress, 3);
      const radius = 0.05 + ease * 0.68;
      this.lockPulseMesh.scale.set(radius, 1, radius);
      this.lockPulseMat.opacity = (1 - this.lockPulseProgress) * 0.9;
      this.lockPulseMesh.visible = this.lockPulseProgress < 0.99;
    }

    const telemetry: TelemetrySnapshot = {
      ...partialTelemetry,
      fps: this.fps,
      batteryPct: this.batteryPct,
      drawCalls: this.renderer.info.render.calls,
      dpr: Number(this.currentDpr.toFixed(2)),
    };

    const effStyle = this.getEffectiveStyle();
    const springT = 1 - Math.exp(-dt * 12.5);

    for (const entry of this.slots.values()) {
      entry.slot.position.lerp(entry.targetPos, springT);
      let baseScale = THREE.MathUtils.lerp(entry.slot.scale.x, entry.targetScale, springT);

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

      // Avoid compounding pop multiplier into the lerped baseScale by applying pop directly to child group?
      // Better: compute visual scale cleanly using inst.group scale inside update via reveal * popMult!
      entry.slot.scale.setScalar(baseScale);

      let dRot = entry.targetRotY - entry.slot.rotation.y;
      while (dRot > Math.PI) dRot -= Math.PI * 2;
      while (dRot < -Math.PI) dRot += Math.PI * 2;
      entry.slot.rotation.y += dRot * springT;

      const shouldShow =
        this.reveal > 0.01 &&
        (entry.visibleTarget || (this.layoutMode === 'deck' && baseScale > 0.14));
      entry.slot.visible = shouldShow;

      if (shouldShow) {
        const cardFlash = Math.max(
          entry.localFlash,
          entry.isDeckHero ? this.flickFlash : this.flickFlash * 0.3,
        );
        // Reset inner group scale before update so popMult never compounds across frames on panels.
        entry.inst.group.scale.setScalar(1.0);
        entry.inst.update(dt, elapsedSec, effStyle, telemetry, this.reveal, cardFlash);
        const currentInner = entry.inst.group.scale.x;
        entry.inst.group.scale.setScalar(Math.max(0.001, currentInner * popMult));
      }
    }

    this.updateTethers();
    return telemetry;
  }

  dispose(): void {
    for (const entry of this.slots.values()) {
      this.widgetLayer.remove(entry.slot);
      entry.inst.dispose();
      for (const d of entry.handleDisposables) d.dispose();
    }
    this.slots.clear();
    this.tetherGeo.dispose();
    this.tetherMat.dispose();
    this.lockPulseMesh.geometry.dispose();
    this.lockPulseMat.dispose();
  }
}
