import * as THREE from 'three';
import type { HologramWidget, SceneState, StyleConfig, TelemetrySnapshot } from '../core/types';
import { STYLE_PRESETS } from './styles';
import { ArcCoreWidget } from './widgets/arcCoreWidget';
import { BlueprintWidget } from './widgets/blueprintWidget';
import { ClockWidget } from './widgets/clockWidget';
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
  }
}

export class HoloScene {
  readonly scene = new THREE.Scene();
  readonly tableRoot = new THREE.Group();
  readonly widgetLayer = new THREE.Group();
  readonly tetherLayer = new THREE.Group();

  private widgets = new Map<string, WidgetInstance>();
  private tetherMat: THREE.LineBasicMaterial;
  private tetherGeo: THREE.BufferGeometry;
  private raycaster = new THREE.Raycaster();
  private ndc = new THREE.Vector2();
  private currentStyle: StyleConfig = STYLE_PRESETS.jarvis;
  private ultraBloomBoost = false;
  private batteryPct: number | null = null;

  // Adaptive quality governor state.
  private fpsWindow: number[] = [];
  private fps = 60;
  private currentDpr = 1.25;
  private maxDpr = 1.75;

  private renderer: THREE.WebGLRenderer;

  constructor(renderer: THREE.WebGLRenderer, maxDpr = 1.75) {
    this.renderer = renderer;
    this.maxDpr = maxDpr;
    this.currentDpr = Math.min(window.devicePixelRatio || 1, 1.5);
    this.renderer.setPixelRatio(this.currentDpr);

    this.tableRoot.matrixAutoUpdate = true;
    this.scene.add(this.tableRoot);

    this.tableRoot.add(this.tetherLayer);
    this.tableRoot.add(this.widgetLayer);

    // Subtle energy tether lines linking Base Phone origin (0,0,0) to expanded table widgets.
    this.tetherGeo = new THREE.BufferGeometry();
    this.tetherMat = new THREE.LineBasicMaterial({
      color: this.currentStyle.primaryHex,
      transparent: true,
      opacity: 0.34,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const tethers = new THREE.LineSegments(this.tetherGeo, this.tetherMat);
    this.tetherLayer.add(tethers);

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

  getEffectiveStyle(): StyleConfig {
    if (!this.ultraBloomBoost) return this.currentStyle;
    return {
      ...this.currentStyle,
      glowIntensity: this.currentStyle.glowIntensity * 1.42,
      gridOpacity: Math.min(0.8, this.currentStyle.gridOpacity * 1.25),
    };
  }

  syncState(state: SceneState): void {
    this.currentStyle = STYLE_PRESETS[state.styleId] ?? STYLE_PRESETS.jarvis;
    this.ultraBloomBoost = state.ultraBloom;
    const effStyle = this.getEffectiveStyle();

    this.widgetLayer.scale.setScalar(state.tableScale);
    this.tetherLayer.scale.setScalar(state.tableScale);
    this.tetherMat.color.set(effStyle.primaryHex);
    this.tetherMat.opacity = this.ultraBloomBoost ? 0.48 : 0.32;

    const liveIds = new Set<string>();
    for (const w of state.widgets) {
      liveIds.add(w.id);
      let inst = this.widgets.get(w.id);
      if (!inst) {
        inst = createWidgetInstance(w, effStyle);
        this.widgets.set(w.id, inst);
        this.widgetLayer.add(inst.group);
      } else {
        inst.applyConfig(w, effStyle);
      }
      inst.setSelected(state.selectedWidgetId === w.id, effStyle);
    }

    for (const [id, inst] of this.widgets) {
      if (!liveIds.has(id)) {
        this.widgetLayer.remove(inst.group);
        inst.dispose();
        this.widgets.delete(id);
      }
    }

    this.rebuildTethers(state);
  }

  private rebuildTethers(state: SceneState): void {
    const pts: number[] = [];
    for (const w of state.widgets) {
      if (!w.visible || w.type === 'arc-core' || w.type === 'radar-grid') continue;
      // Ground arc segment from Base Phone edge toward widget drop-point, then vertical lift line.
      pts.push(0, 0.004, 0, w.position.x, 0.004, w.position.z);
      pts.push(w.position.x, 0.004, w.position.z, w.position.x, Math.max(0.01, w.position.y - 0.065), w.position.z);
    }
    this.tetherGeo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    this.tetherGeo.computeBoundingSphere();
  }

  applyTableMatrix(matrix: THREE.Matrix4): void {
    this.tableRoot.matrixAutoUpdate = false;
    this.tableRoot.matrix.copy(matrix);
    this.tableRoot.matrixWorldNeedsUpdate = true;
  }

  setTableVisible(visible: boolean): void {
    this.tableRoot.visible = visible;
  }

  pickWidgetAt(clientX: number, clientY: number, camera: THREE.Camera): string | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    this.ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.ndc, camera);

    const hits = this.raycaster.intersectObjects(this.widgetLayer.children, true);
    for (const hit of hits) {
      let cur: THREE.Object3D | null = hit.object;
      while (cur) {
        if (cur.userData?.widgetId) {
          return String(cur.userData.widgetId);
        }
        cur = cur.parent;
      }
    }
    return null;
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
        // Gentle adaptive quality scaling for mobile thermals.
        if (avg < 38 && this.currentDpr > 1.0) {
          this.currentDpr = Math.max(1.0, this.currentDpr - 0.15);
          this.renderer.setPixelRatio(this.currentDpr);
        } else if (avg > 56 && this.currentDpr < Math.min(window.devicePixelRatio || 1, this.maxDpr)) {
          this.currentDpr = Math.min(this.maxDpr, window.devicePixelRatio || 1, this.currentDpr + 0.08);
          this.renderer.setPixelRatio(this.currentDpr);
        }
      }
    }

    const telemetry: TelemetrySnapshot = {
      ...partialTelemetry,
      fps: this.fps,
      batteryPct: this.batteryPct,
      drawCalls: this.renderer.info.render.calls,
      dpr: Number(this.currentDpr.toFixed(2)),
    };

    const effStyle = this.getEffectiveStyle();
    for (const inst of this.widgets.values()) {
      inst.update(dt, elapsedSec, effStyle, telemetry);
    }

    return telemetry;
  }

  dispose(): void {
    for (const inst of this.widgets.values()) inst.dispose();
    this.widgets.clear();
    this.tetherGeo.dispose();
    this.tetherMat.dispose();
  }
}
