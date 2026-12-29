import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { soundFx } from '../core/soundFx';
import { stepWidgetScale, type HoloStore } from '../core/store';
import type { SyncTransport } from '../core/sync';
import { STYLE_PRESETS } from '../render/styles';
import { HoloScene, ORB_WIDGET_ID, YUI_COMPANION_ID } from '../render/holoScene';
import {
  clearYuiModelFromDb,
  importYuiModelFile,
  loadYuiModelFromDb,
  parseYuiModelBuffer,
} from '../render/yuiAssetLoader';
import { drawEmitterPad } from '../tracking/boardConfig';
import { estimateHandDepthM, type HandFrameState } from '../tracking/handGestures';
import { HandOverlay } from '../tracking/handOverlay';
import { HandTracker } from '../tracking/handTracker';
import { SimulatorProvider } from '../tracking/simulatorProvider';
import type { ModeController } from './baseMode';
import {
  bindControlCenterEvents,
  ICONS,
  renderControlCenter,
  syncUiTheme,
  type SettingsTab,
} from './controlsHelper';

const HAND_IDLE_CLEAR_MS = 450;
const HOVER_DEPTH_TOLERANCE_M = 0.22;
const PALM_CLOSE_WIDGET_EXCLUSION_RATIO = 0.24;

/**
 * Full 3D desktop tabletop workbench with live Base Phone slab, tabbed Control Center,
 * webcam Hand Tracking + 3D occlusion + translucent glove overlay (palm open/close Orb,
 * double-tap select, corner pinch resize, and fist move).
 */
export function mountSimulatorMode(
  root: HTMLElement,
  store: HoloStore,
  sync: SyncTransport,
  onNavigate: (hash: string) => void,
): ModeController {
  root.innerHTML = `
    <div class="viewport-stage" id="sim-stage">
      <canvas class="webgl-canvas" id="sim-canvas"></canvas>
      <canvas class="hand-overlay-canvas" id="sim-hand-canvas"></canvas>

      <div class="hud-overlay">
        <div class="top-bar hud-interactive">
          <div class="status-group">
            <span class="status-dot locked" id="sim-dot"></span>
            <span id="sim-status">LOCKED</span>
            <span class="status-metric status-metric-hide-sm" id="sim-fps">60 FPS</span>
            <span class="status-metric status-metric-hide-sm" id="sim-tags">4/4</span>
            <span class="status-metric status-metric-hide-sm" id="sim-link">SYNC</span>
          </div>

          <nav class="pill-dock" aria-label="Quick controls">
            <button class="hud-pill" id="btn-sim-orb" title="Collapse or expand Orb (O)">
              ${ICONS.orb}<span class="pill-label-hide-sm">Orb</span>
            </button>
            <button class="hud-pill" id="btn-sim-hands" title="Hand tracking (H)">
              ${ICONS.hand}<span class="pill-label-hide-sm">Hands</span>
            </button>
            <span class="pill-sep" aria-hidden="true"></span>
            <button class="hud-pill" id="btn-sim-settings" aria-expanded="false">
              ${ICONS.settings}<span class="pill-label-hide-sm">Settings</span>
            </button>
            <button class="hud-pill" id="btn-sim-home" title="Back to Home" aria-label="Home">
              ${ICONS.home}<span class="pill-label-hide-sm">Home</span>
            </button>
          </nav>
        </div>
      </div>

      <div class="viewer-toast" id="sim-toast" hidden></div>

      <div class="hand-pip-card" id="sim-hand-pip" hidden>
        <video class="hand-pip-video" id="sim-hand-video" autoplay playsinline muted></video>
        <div class="hand-pip-bar">
          <span class="hand-pip-status">
            <span class="status-dot locked" id="sim-hand-dot"></span>
            <span id="sim-hand-status">HAND CAM</span>
          </span>
          <button class="hand-pip-close" id="btn-sim-pip-close" aria-label="Close hand camera">${ICONS.close}</button>
        </div>
      </div>

      <div class="sim-badge-row" id="sim-hint-row">
        <div class="sim-badge">O Orb · H Hands · Palm Expand/Collapse · 2× Tap Select · Corner Pinch · Fist Move</div>
      </div>

      <aside class="dock-panel" id="sim-dock" aria-label="Control center" hidden></aside>
    </div>
  `;

  const canvasEl = root.querySelector<HTMLCanvasElement>('#sim-canvas')!;
  const handCanvasEl = root.querySelector<HTMLCanvasElement>('#sim-hand-canvas')!;
  const handPipEl = root.querySelector<HTMLDivElement>('#sim-hand-pip')!;
  const handVideoEl = root.querySelector<HTMLVideoElement>('#sim-hand-video')!;
  const handDotEl = root.querySelector<HTMLSpanElement>('#sim-hand-dot')!;
  const handStatusEl = root.querySelector<HTMLSpanElement>('#sim-hand-status')!;
  const hintRowEl = root.querySelector<HTMLDivElement>('#sim-hint-row')!;
  const toastEl = root.querySelector<HTMLDivElement>('#sim-toast')!;
  const statusDot = root.querySelector<HTMLSpanElement>('#sim-dot')!;
  const statusTxt = root.querySelector<HTMLSpanElement>('#sim-status')!;
  const fpsTxt = root.querySelector<HTMLSpanElement>('#sim-fps')!;
  const tagsTxt = root.querySelector<HTMLSpanElement>('#sim-tags')!;
  const linkTxt = root.querySelector<HTMLSpanElement>('#sim-link')!;
  const orbBtn = root.querySelector<HTMLButtonElement>('#btn-sim-orb')!;
  const handsBtn = root.querySelector<HTMLButtonElement>('#btn-sim-hands')!;
  const settingsBtn = root.querySelector<HTMLButtonElement>('#btn-sim-settings')!;
  const dockEl = root.querySelector<HTMLDivElement>('#sim-dock')!;

  const renderer = new THREE.WebGLRenderer({
    canvas: canvasEl,
    antialias: true,
    powerPreference: 'high-performance',
  });
  renderer.setClearColor(0x03050b, 1);
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const camera = new THREE.PerspectiveCamera(44, window.innerWidth / Math.max(1, window.innerHeight), 0.02, 20);
  camera.position.set(0.045, 0.64, 0.82);

  const controls = new OrbitControls(camera, canvasEl);
  controls.enableDamping = true;
  controls.dampingFactor = 0.07;
  controls.target.set(0, 0.115, -0.035);
  controls.minDistance = 0.24;
  controls.maxDistance = 2.6;
  controls.maxPolarAngle = Math.PI * 0.49;

  const initState = store.getState();
  const initStyle = syncUiTheme(initState.styleId);
  const frameTelemetry = {} as Parameters<HoloScene['update']>[2];
  const holoScene = new HoloScene(renderer, 1.75);
  holoScene.syncState(initState);
  const simProvider = new SimulatorProvider(() => camera.position);
  void simProvider.start();

  const applyCustomYuiFile = (file: File) => {
    showToast(`Loading ${file.name}…`, 1500);
    void importYuiModelFile(file)
      .then((asset) => {
        if (disposed) {
          asset.dispose();
          return;
        }
        holoScene.setYuiModel(asset);
        soundFx.play('ready');
        showToast(`Loaded Yui: ${asset.name}`, 1800);
        if (dockOpen && activeTab === 'scene') renderDock();
      })
      .catch((err) => {
        const msg = err instanceof Error ? err.message : 'Unable to load model';
        showToast(msg, 2600);
      });
  };

  void loadYuiModelFromDb().then(async (rec) => {
    if (!rec || disposed) return;
    try {
      const loaded = await parseYuiModelBuffer(rec.buffer, rec.name);
      if (disposed) {
        loaded.dispose();
        return;
      }
      holoScene.setYuiModel(loaded);
      if (dockOpen && activeTab === 'scene') renderDock();
    } catch {
      // Keep placeholder pixie on invalid saved binary.
    }
  });

  // Allow dragging a VRoid Studio .vrm or .glb directly onto the workbench stage.
  const simStageEl = root.querySelector<HTMLDivElement>('#sim-stage')!;
  const onDragOver = (ev: DragEvent) => {
    ev.preventDefault();
  };
  const onDrop = (ev: DragEvent) => {
    ev.preventDefault();
    const file = ev.dataTransfer?.files?.[0];
    if (file) applyCustomYuiFile(file);
  };
  simStageEl.addEventListener('dragover', onDragOver);
  simStageEl.addEventListener('drop', onDrop);

  // Virtual dark studio desk environment for crisp spatial depth.
  const deskGroup = new THREE.Group();
  const deskGeo = new THREE.PlaneGeometry(3.2, 2.2);
  deskGeo.rotateX(-Math.PI / 2);
  const deskMat = new THREE.MeshStandardMaterial({
    color: 0x090d16,
    roughness: 0.72,
    metalness: 0.2,
  });
  const deskMesh = new THREE.Mesh(deskGeo, deskMat);
  deskMesh.position.y = -0.009;
  deskGroup.add(deskMesh);

  const amb = new THREE.AmbientLight(0xc0d6f8, 0.98);
  const keyLight = new THREE.PointLight(initStyle.primaryHex, 0.092, 2.5);
  keyLight.position.set(0, 0.35, 0.15);
  const fillLight = new THREE.PointLight(initStyle.secondaryHex, 0.14, 2.2);
  fillLight.position.set(-0.4, 0.28, -0.35);
  deskGroup.add(amb, keyLight, fillLight);

  const phoneW = initState.baseScreenWidthM;
  const phoneH = phoneW * initState.baseScreenAspect;
  const bodyGeo = new THREE.BoxGeometry(phoneW + 0.006, 0.008, phoneH + 0.006);
  const bodyMat = new THREE.MeshStandardMaterial({
    color: 0x161e2a,
    metalness: 0.86,
    roughness: 0.26,
  });
  const phoneBody = new THREE.Mesh(bodyGeo, bodyMat);
  phoneBody.position.y = -0.0045;
  deskGroup.add(phoneBody);

  const padCanvas = document.createElement('canvas');
  padCanvas.width = 256;
  padCanvas.height = Math.round(256 * initState.baseScreenAspect);
  const padCtx = padCanvas.getContext('2d')!;
  const padTex = new THREE.CanvasTexture(padCanvas);
  padTex.colorSpace = THREE.SRGBColorSpace;
  const screenGeo = new THREE.PlaneGeometry(phoneW, phoneH);
  screenGeo.rotateX(-Math.PI / 2);
  const screenMat = new THREE.MeshBasicMaterial({ map: padTex });
  const phoneScreen = new THREE.Mesh(screenGeo, screenMat);
  phoneScreen.position.y = 0.0005;
  deskGroup.add(phoneScreen);

  holoScene.scene.add(deskGroup);

  const handOverlay = new HandOverlay(handCanvasEl);

  let dockOpen = false;
  let activeTab: SettingsTab = 'scene';
  let anchorVisible = true;
  let lastPadDrawMs = 0;
  let disposed = false;
  let lastTimeMs = performance.now();
  const startMs = lastTimeMs;
  let rafId = 0;
  let liveFps = 60;
  let lastStyleId = initState.styleId;
  let lastOrbMode = initState.orbMode;
  let toastTimer: ReturnType<typeof setTimeout> | null = null;

  let handsStatusText = 'Palm · 2× tap · Pinch corner · Fist move';
  let handsStarting = false;
  let lastHandFrameMs = 0;
  let lastHandDepthM: number | null = null;
  let lastDiagUpdateMs = 0;
  let lastHoveredWidgetId: string | null = null;
  let lastPalmScreenX: number | null = null;
  let lastPalmScreenY: number | null = null;

  // Pointer & Hand drag states.
  let downX = 0;
  let downY = 0;
  let draggingWidgetId: string | null = null;
  let simDragMode: 'none' | 'move' | 'corner' = 'none';
  let dragWidgetY = 0.14;
  let dragOffsetX = 0;
  let dragOffsetZ = 0;
  let dragPointerId: number | null = null;
  let resizeRefRadius = 60;
  let orbTapped = false;

  let handGrabWidgetId: string | null = null;
  let handDragMode: 'none' | 'fist' | 'corner' = 'none';
  let handDragY = 0.14;
  let handOffsetX = 0;
  let handOffsetZ = 0;
  let handResizeRefRadius = 60;
  let lastTwoHandRatio = 1;

  const showToast = (msg: string, ms = 1500) => {
    toastEl.textContent = msg;
    toastEl.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      if (!disposed) toastEl.hidden = true;
    }, ms);
  };

  const getHandDiagText = (): string => {
    const hz = handTracker.isActive() ? `${Math.round(handTracker.getFps())} Hz` : '0 Hz';
    const occ = handTracker.isActive() ? 'Occlusion ON' : 'Occlusion OFF';
    const depth = lastHandDepthM !== null ? `${lastHandDepthM.toFixed(2)}m` : '—';
    return `Hand Cam · ${hz} · ${occ} · ${depth}`;
  };

  const applySimScaleStep = (widgetId: string, dir: 1 | -1) => {
    const w = store.getState().widgets.find((item) => item.id === widgetId);
    if (!w) return;
    const next = stepWidgetScale(w.scale, dir);
    if (next === w.scale) return;
    store.upsertWidget({ ...w, scale: next });
    holoScene.triggerTapFeedback(widgetId);
    soundFx.play('tick');
    showToast(`${w.label}: ${next.toFixed(2)}×`, 950);
  };

  const clearHandState = () => {
    holoScene.clearHandOcclusion();
    holoScene.setCornerHandleActive(null);
    handOverlay.clear();
    lastHandDepthM = null;
    lastHoveredWidgetId = null;
    lastPalmScreenX = null;
    lastPalmScreenY = null;
    if (handGrabWidgetId) {
      handGrabWidgetId = null;
      handDragMode = 'none';
      controls.enabled = true;
    }
    lastTwoHandRatio = 1;
  };

  const handleHandFrame = (frame: HandFrameState) => {
    if (disposed) return;
    const stNow = store.getState();
    const style = STYLE_PRESETS[stNow.styleId] ?? STYLE_PRESETS.sao;
    const vw = Math.max(1, window.innerWidth);
    const vh = Math.max(1, window.innerHeight);

    if (frame.landmarks.length === 0) {
      clearHandState();
      return;
    }

    lastHandFrameMs = performance.now();
    const activeIdx = Math.max(0, frame.poses.findIndex((p) => p !== 'idle'));
    const h0 = frame.landmarks[activeIdx] ?? frame.landmarks[0];
    if (h0 && h0.length >= 18) {
      lastPalmScreenX = ((h0[0].x + h0[5].x + h0[9].x + h0[13].x + h0[17].x) * 0.2) * vw;
      lastPalmScreenY = ((h0[0].y + h0[5].y + h0[9].y + h0[13].y + h0[17].y) * 0.2) * vh;
    }

    const depthsM = frame.landmarks.map((hand) =>
      estimateHandDepthM(hand, camera.projectionMatrix.elements, vw, vh),
    );
    lastHandDepthM = depthsM[0] ?? frame.cursor?.depthM ?? null;

    // 1. Real 3D WebGL depth occlusion (whisper-soft rim + exact depth mask).
    holoScene.updateHandOcclusion(frame.landmarks, depthsM, camera);

    // 2. Seamless single translucent glove overlay (HandTracker uses mirror: true, so omit mirror here).
    handOverlay.render(frame, {
      primary: style.primaryHex,
      secondary: style.secondaryHex,
      accent: style.accentHex,
    });

    // Subtle hover feedback only while actively pointing near a widget.
    if (frame.pose === 'point' && frame.cursor && !handGrabWidgetId) {
      const hoverHit = holoScene.pickTargetAt(frame.cursor.x * vw, frame.cursor.y * vh, camera);
      if (hoverHit && lastHandDepthM !== null) {
        const wDepth = holoScene.getWidgetDepthM(hoverHit.widgetId, camera);
        if (wDepth !== null && Math.abs(lastHandDepthM - wDepth) < HOVER_DEPTH_TOLERANCE_M) {
          if (hoverHit.widgetId !== lastHoveredWidgetId) {
            lastHoveredWidgetId = hoverHit.widgetId;
            holoScene.triggerTapFeedback(hoverHit.widgetId);
          }
        } else {
          lastHoveredWidgetId = null;
        }
      } else {
        lastHoveredWidgetId = null;
      }
    } else if (frame.pose !== 'point') {
      lastHoveredWidgetId = null;
    }

    for (const ev of frame.events) {
      const px = ev.x * vw;
      const py = ev.y * vh;

      if (ev.type === 'palm-open') {
        if (store.getState().orbMode) {
          store.setOrbMode(false);
          showToast('Open palm → Table expanded', 1400);
        }
        continue;
      }

      if (ev.type === 'palm-close') {
        if (!store.getState().orbMode && !handGrabWidgetId) {
          store.setOrbMode(true);
          showToast('Closed palm → Orb collapsed', 1400);
        }
        continue;
      }

      if (ev.type === 'double-tap') {
        const hit = holoScene.pickTargetAt(px, py, camera);
        if (!hit) continue;

        if (hit.widgetId === YUI_COMPANION_ID) {
          holoScene.triggerYuiTwirl();
          soundFx.play('ready');
          showToast('Yui!', 1000);
          continue;
        }

        if (store.getState().orbMode || hit.widgetId === ORB_WIDGET_ID) {
          store.setOrbMode(false);
          showToast('Orb expanded', 1200);
          continue;
        }

        const w = store.getState().widgets.find((item) => item.id === hit.widgetId);
        if (!w) continue;
        holoScene.triggerYuiEmotion('curious');
        store.selectWidget(hit.widgetId);
        holoScene.triggerTapFeedback(hit.widgetId);
        soundFx.play('tap');
        showToast(`Selected: ${w.label} · Pinch corner or fist-move`, 1500);
        continue;
      }

      if (ev.type === 'two-hand-scale' && typeof ev.scaleRatio === 'number') {
        const selId = store.getState().selectedWidgetId;
        if (!selId || store.getState().orbMode) continue;
        const stepRatio = ev.scaleRatio / Math.max(0.1, lastTwoHandRatio);
        if (stepRatio >= 1.2) {
          applySimScaleStep(selId, 1);
          lastTwoHandRatio = ev.scaleRatio;
        } else if (stepRatio <= 0.82) {
          applySimScaleStep(selId, -1);
          lastTwoHandRatio = ev.scaleRatio;
        }
        continue;
      }

      if (ev.type === 'pinch-start') {
        lastTwoHandRatio = 1;
        const curState = store.getState();
        const selId = curState.selectedWidgetId;
        if (!selId || curState.orbMode || curState.layoutMode !== 'table') continue;

        const hit = holoScene.pickTargetAt(px, py, camera);
        if (!hit || !hit.isResizeHandle || hit.widgetId !== selId) continue;

        handGrabWidgetId = selId;
        handDragMode = 'corner';
        controls.enabled = false;
        holoScene.setCornerHandleActive(selId);
        holoScene.triggerTapFeedback(selId);
        soundFx.play('tap');
        const center = holoScene.getWidgetScreenCenter(selId, camera);
        handResizeRefRadius = center
          ? Math.max(22, Math.hypot(px - center.x, py - center.y))
          : 60;
        continue;
      }

      if (ev.type === 'pinch-move' && handGrabWidgetId && handDragMode === 'corner') {
        const center = holoScene.getWidgetScreenCenter(handGrabWidgetId, camera);
        if (!center) continue;
        const radius = Math.max(12, Math.hypot(px - center.x, py - center.y));
        const ratio = radius / handResizeRefRadius;
        if (ratio >= 1.2) {
          applySimScaleStep(handGrabWidgetId, 1);
          handResizeRefRadius = radius;
        } else if (ratio <= 0.82) {
          applySimScaleStep(handGrabWidgetId, -1);
          handResizeRefRadius = radius;
        }
        continue;
      }

      if (ev.type === 'pinch-end') {
        if (handGrabWidgetId && handDragMode === 'corner') {
          handGrabWidgetId = null;
          handDragMode = 'none';
          holoScene.setCornerHandleActive(null);
          controls.enabled = true;
          lastTwoHandRatio = 1;
        }
        continue;
      }

      if (ev.type === 'fist-start') {
        const curState = store.getState();
        const selId = curState.selectedWidgetId;
        if (!selId || curState.orbMode || curState.layoutMode !== 'table') continue;
        const w = curState.widgets.find((item) => item.id === selId);
        if (!w || w.type === 'radar-grid') continue;
        const planeHit = holoScene.projectPointerToTableXZ(px, py, camera, w.position.y);
        if (!planeHit) continue;
        handGrabWidgetId = selId;
        handDragMode = 'fist';
        controls.enabled = false;
        handDragY = w.position.y;
        handOffsetX = w.position.x - planeHit.x;
        handOffsetZ = w.position.z - planeHit.z;
        showToast(`Moving: ${w.label}`, 950);
        continue;
      }

      if (ev.type === 'fist-move' && handGrabWidgetId && handDragMode === 'fist') {
        const planeHit = holoScene.projectPointerToTableXZ(px, py, camera, handDragY);
        if (!planeHit) continue;
        const w = store.getState().widgets.find((item) => item.id === handGrabWidgetId);
        if (!w) continue;
        store.upsertWidget({
          ...w,
          position: {
            x: Number(Math.max(-1.2, Math.min(1.2, planeHit.x + handOffsetX)).toFixed(3)),
            y: w.position.y,
            z: Number(Math.max(-1.2, Math.min(1.2, planeHit.z + handOffsetZ)).toFixed(3)),
          },
        });
        continue;
      }

      if (ev.type === 'fist-end') {
        if (handGrabWidgetId && handDragMode === 'fist') {
          handGrabWidgetId = null;
          handDragMode = 'none';
          controls.enabled = true;
        }
      }
    }
  };

  const handTracker = new HandTracker({
    videoEl: handVideoEl,
    mirror: true,
    onFrame: handleHandFrame,
    onStatus(status, detail) {
      if (disposed) return;
      if (status === 'loading') {
        handsStatusText = 'Loading MediaPipe…';
        handStatusEl.textContent = 'LOADING…';
        handDotEl.className = 'status-dot fallback';
      } else if (status === 'active') {
        handsStatusText = 'Live 21-landmark + occlusion';
        handStatusEl.textContent = 'HANDS LIVE';
        handDotEl.className = 'status-dot locked';
      } else if (status === 'error' || status === 'unavailable') {
        handsStatusText = detail || 'Camera unavailable';
        handStatusEl.textContent = 'UNAVAILABLE';
        handDotEl.className = 'status-dot searching';
      } else {
        handsStatusText = 'Palm · 2× tap · Pinch corner · Fist move';
        handStatusEl.textContent = 'HAND CAM';
        handDotEl.className = 'status-dot';
      }
      syncQuickPills();
      if (dockOpen && activeTab === 'system') renderDock();
    },
  });

  handTracker.setGestureContextProvider(() => {
    const stNow = store.getState();
    const selId = stNow.selectedWidgetId;
    const widgetSelected = Boolean(!stNow.orbMode && stNow.layoutMode === 'table' && selId);
    let allowPalmClose = true;
    if (widgetSelected && selId && lastPalmScreenX !== null && lastPalmScreenY !== null) {
      const center = holoScene.getWidgetScreenCenter(selId, camera);
      if (center) {
        const d = Math.hypot(lastPalmScreenX - center.x, lastPalmScreenY - center.y);
        if (d < Math.min(Math.max(1, window.innerWidth), Math.max(1, window.innerHeight)) * PALM_CLOSE_WIDGET_EXCLUSION_RATIO) {
          allowPalmClose = false;
        }
      }
    }
    return { orbMode: stNow.orbMode, widgetSelected, allowPalmClose };
  });

  const syncQuickPills = () => {
    const st = store.getState();
    const handsOn = handTracker.isActive();

    orbBtn.classList.toggle('active-warn', !!st.orbMode);
    orbBtn.setAttribute('aria-pressed', String(!!st.orbMode));
    handsBtn.classList.toggle('active', handsOn || handsStarting);
    handsBtn.setAttribute('aria-pressed', String(handsOn));
    settingsBtn.classList.toggle('active', dockOpen);
    settingsBtn.setAttribute('aria-expanded', String(dockOpen));

    handPipEl.hidden = !handsOn && !handsStarting;
    hintRowEl.style.opacity = handsOn ? '0.4' : '1';
  };

  const stopHands = () => {
    handTracker.stop();
    clearHandState();
    handsStarting = false;
    handGrabWidgetId = null;
    handDragMode = 'none';
    controls.enabled = true;
    syncQuickPills();
    if (dockOpen && activeTab === 'system') renderDock();
  };

  const toggleHands = async () => {
    if (handsStarting) return;
    if (handTracker.isActive()) {
      stopHands();
      showToast('Hand Tracking stopped', 1100);
      return;
    }
    handsStarting = true;
    handPipEl.hidden = false;
    handStatusEl.textContent = 'STARTING…';
    handDotEl.className = 'status-dot fallback';
    try {
      await handTracker.start();
      if (disposed || !handsStarting) {
        if (disposed) stopHands();
        return;
      }
      if (!handTracker.isActive()) {
        const reason = handsStatusText;
        stopHands();
        handsStatusText = reason;
        if (dockOpen && activeTab === 'system') renderDock();
        showToast(`Hands unavailable: ${reason}`, 2600);
        return;
      }
      handsStarting = false;
      syncQuickPills();
      showToast('Hand Tracking active · Open/close palm, 2× tap, pinch corner, fist move', 2200);
    } catch (err) {
      if (disposed || !handsStarting) return;
      const msg = err instanceof Error ? err.message : 'Camera access denied';
      stopHands();
      handsStatusText = msg;
      if (dockOpen && activeTab === 'system') renderDock();
      showToast(`Hands unavailable: ${msg}`, 2600);
    }
  };

  const onVisibilityChange = () => {
    if (document.hidden) {
      stopHands();
    }
  };
  document.addEventListener('visibilitychange', onVisibilityChange);

  const resize = () => {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    renderer.setSize(w, h, false);
    handOverlay.resize(w, h);
    camera.aspect = w / h;
    // Keep the full layout in the initial portrait frustum without changing drag orientation.
    camera.zoom = Math.min(1, camera.aspect / 1.23);
    camera.updateProjectionMatrix();
  };
  resize();
  holoScene.prewarm(camera);
  window.addEventListener('resize', resize);

  const renderDock = () => {
    const st = store.getState();
    dockEl.hidden = !dockOpen;
    syncQuickPills();
    if (!dockOpen) return;

    const extraSystemActionsHtml = `
      <div class="btn-grid-2">
        <button class="hud-btn small ${!anchorVisible ? 'active' : ''}" id="btn-sim-occlude">${
          anchorVisible ? 'Walk-Away' : 'Restore Pad'
        }</button>
        <button class="hud-btn small" id="btn-sim-open-base">Base Tab ↗</button>
      </div>
    `;

    dockEl.innerHTML = renderControlCenter({
      title: 'Workbench',
      subtitle: `${st.orbMode ? 'ORB SINGULARITY' : st.layoutMode.toUpperCase()} · ${liveFps} FPS`,
      activeTab,
      state: st,
      fps: liveFps,
      syncStatus: sync.getStatus(),
      yuiModelName: holoScene.getYuiModelName(),
      hasCustomYui: holoScene.hasCustomYuiModel(),
      wings: holoScene.wingsEnabled,
      diagnostics: holoScene.diagnostics,
      handsSupported: true,
      handsActive: handTracker.isActive(),
      handsStatusText,
      handDiagText: getHandDiagText(),
      extraSystemActionsHtml,
    });

    bindControlCenterEvents(dockEl, store, {
      onTabChange(tab) {
        activeTab = tab;
        renderDock();
      },
      onClose() {
        dockOpen = false;
        renderDock();
      },
      onHome() {
        onNavigate('#home');
      },
      onToggleHands() {
        void toggleHands();
      },
      onUploadYui(file) {
        applyCustomYuiFile(file);
      },
      onLoadMixamoYui() {
        showToast('Loading Yui VRM + Mixamo…', 2000);
        void import('../render/yuiVrmStage')
          .then(({ loadYuiAssetForCompanion }) => loadYuiAssetForCompanion())
          .then(({ asset }) => {
            if (disposed) {
              asset.dispose();
              return;
            }
            holoScene.setYuiModel(asset);
            soundFx.play('ready');
            showToast('Yui VRM + Mixamo ready · Click Yui to wave', 2000);
            renderDock();
          })
          .catch((err) => {
            const msg = err instanceof Error ? err.message : 'Unable to load Mixamo Yui';
            showToast(msg, 2800);
          });
      },
      onWings(enabled) {
        holoScene.setWings(enabled);
      },
      onResetYui() {
        holoScene.setYuiModel(null);
        void clearYuiModelFromDb();
        showToast('Yui reset to placeholder pixie', 1400);
        renderDock();
      },
    });

    dockEl.querySelector('#btn-sim-occlude')?.addEventListener('click', () => {
      soundFx.play('tick');
      anchorVisible = !anchorVisible;
      simProvider.setAnchorVisible(anchorVisible);
      phoneBody.visible = anchorVisible;
      phoneScreen.visible = anchorVisible;
      renderDock();
    });

    dockEl.querySelector('#btn-sim-open-base')?.addEventListener('click', () => {
      window.open(`${location.origin}${location.pathname}#base`, '_blank', 'noopener');
    });
  };

  syncQuickPills();

  orbBtn.addEventListener('click', () => {
    store.toggleOrbMode();
  });

  handsBtn.addEventListener('click', () => {
    soundFx.play('tick');
    void toggleHands();
  });

  root.querySelector('#btn-sim-pip-close')?.addEventListener('click', () => {
    soundFx.play('tick');
    stopHands();
  });

  settingsBtn.addEventListener('click', () => {
    soundFx.play('tick');
    dockOpen = !dockOpen;
    renderDock();
  });

  root.querySelector('#btn-sim-home')?.addEventListener('click', () => {
    onNavigate('#home');
  });

  const onKeyDown = (ev: KeyboardEvent) => {
    const target = ev.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)
    ) {
      return;
    }
    if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
    const key = ev.key.toLowerCase();
    if (key === 'o') {
      ev.preventDefault();
      store.toggleOrbMode();
    } else if (key === 'h') {
      ev.preventDefault();
      void toggleHands();
    } else if (key === 'escape' && dockOpen) {
      dockOpen = false;
      renderDock();
    }
  };
  window.addEventListener('keydown', onKeyDown);

  canvasEl.addEventListener(
    'pointerdown',
    (ev) => {
      downX = ev.clientX;
      downY = ev.clientY;
      const hit = holoScene.pickTargetAt(ev.clientX, ev.clientY, camera);
      if (!hit) return;

      if (hit.widgetId === YUI_COMPANION_ID) {
        ev.stopImmediatePropagation();
        orbTapped = true;
        holoScene.triggerYuiTwirl();
        soundFx.play('ready');
        showToast('Yui!', 1000);
        return;
      }

      if (store.getState().orbMode || hit.widgetId === ORB_WIDGET_ID) {
        ev.stopImmediatePropagation();
        orbTapped = true;
        store.toggleOrbMode();
        return;
      }

      const w = store.getState().widgets.find((item) => item.id === hit.widgetId);
      if (!w) return;

      ev.stopImmediatePropagation();
      draggingWidgetId = hit.widgetId;
      dragPointerId = ev.pointerId;
      controls.enabled = false;
      store.selectWidget(hit.widgetId);
      holoScene.tapWidget(hit.widgetId);
      soundFx.play('tap');
      canvasEl.setPointerCapture?.(ev.pointerId);

      if (hit.isResizeHandle) {
        const center = holoScene.getWidgetScreenCenter(hit.widgetId, camera);
        resizeRefRadius = center
          ? Math.max(22, Math.hypot(ev.clientX - center.x, ev.clientY - center.y))
          : 60;
        simDragMode = 'corner';
        holoScene.setCornerHandleActive(hit.widgetId);
        return;
      }

      if (store.getState().layoutMode === 'table' && w.type !== 'radar-grid') {
        const planeHit = holoScene.projectPointerToTableXZ(ev.clientX, ev.clientY, camera, w.position.y);
        if (planeHit) {
          dragWidgetY = w.position.y;
          dragOffsetX = w.position.x - planeHit.x;
          dragOffsetZ = w.position.z - planeHit.z;
          simDragMode = 'move';
        }
      }
    },
    { capture: true },
  );

  canvasEl.addEventListener('pointermove', (ev) => {
    if (!draggingWidgetId || ev.pointerId !== dragPointerId) return;

    if (simDragMode === 'corner') {
      const center = holoScene.getWidgetScreenCenter(draggingWidgetId, camera);
      if (!center) return;
      const radius = Math.max(12, Math.hypot(ev.clientX - center.x, ev.clientY - center.y));
      const ratio = radius / resizeRefRadius;
      if (ratio >= 1.2) {
        applySimScaleStep(draggingWidgetId, 1);
        resizeRefRadius = radius;
      } else if (ratio <= 0.82) {
        applySimScaleStep(draggingWidgetId, -1);
        resizeRefRadius = radius;
      }
      return;
    }

    if (simDragMode === 'move') {
      const hit = holoScene.projectPointerToTableXZ(ev.clientX, ev.clientY, camera, dragWidgetY);
      if (!hit) return;
      const w = store.getState().widgets.find((item) => item.id === draggingWidgetId);
      if (!w) return;
      store.upsertWidget({
        ...w,
        position: {
          x: Number(Math.max(-1.2, Math.min(1.2, hit.x + dragOffsetX)).toFixed(3)),
          y: w.position.y,
          z: Number(Math.max(-1.2, Math.min(1.2, hit.z + dragOffsetZ)).toFixed(3)),
        },
      });
    }
  });

  const endSimDrag = (ev: PointerEvent) => {
    if (orbTapped) {
      orbTapped = false;
      return;
    }
    if (draggingWidgetId && ev.pointerId === dragPointerId) {
      draggingWidgetId = null;
      dragPointerId = null;
      simDragMode = 'none';
      holoScene.setCornerHandleActive(null);
      controls.enabled = true;
      if (dockOpen) renderDock();
      return;
    }
    if (store.getState().orbMode) return;
    if (Math.hypot(ev.clientX - downX, ev.clientY - downY) > 6) return;
    const picked = holoScene.pickWidgetAt(ev.clientX, ev.clientY, camera);
    store.selectWidget(picked);
  };
  canvasEl.addEventListener('pointerup', endSimDrag);
  canvasEl.addEventListener('pointercancel', (ev) => {
    if (ev.pointerId === dragPointerId) {
      draggingWidgetId = null;
      dragPointerId = null;
      simDragMode = 'none';
      holoScene.setCornerHandleActive(null);
      controls.enabled = true;
    }
  });

  const unsubStore = store.subscribe((st) => {
    const style = syncUiTheme(st.styleId);
    keyLight.color.set(style.primaryHex);
    fillLight.color.set(style.secondaryHex);

    if (st.styleId !== lastStyleId) {
      lastStyleId = st.styleId;
      holoScene.triggerThemeWave();
    }
    if (st.orbMode !== lastOrbMode) {
      lastOrbMode = st.orbMode;
      if (st.orbMode) {
        handGrabWidgetId = null;
        handDragMode = 'none';
        draggingWidgetId = null;
        simDragMode = 'none';
        holoScene.setCornerHandleActive(null);
        controls.enabled = true;
      }
      soundFx.play(st.orbMode ? 'converge' : 'diverge');
    }

    holoScene.syncState(st);
    syncQuickPills();

    if (
      dockOpen &&
      !draggingWidgetId &&
      !handGrabWidgetId &&
      document.activeElement?.tagName !== 'TEXTAREA' &&
      document.activeElement?.tagName !== 'INPUT'
    ) {
      renderDock();
    }
  });

  const loop = (nowMs: number) => {
    if (disposed) return;
    rafId = requestAnimationFrame(loop);

    const dt = Math.min(0.05, Math.max(0.001, (nowMs - lastTimeMs) / 1000));
    lastTimeMs = nowMs;
    const elapsedSec = (nowMs - startMs) / 1000;
    controls.update();

    const stNow = store.getState();
    const style = STYLE_PRESETS[stNow.styleId] ?? STYLE_PRESETS.sao;
    if (anchorVisible && nowMs - lastPadDrawMs > 66) {
      lastPadDrawMs = nowMs;
      drawEmitterPad(
        padCtx,
        padCanvas.width,
        padCanvas.height,
        style.primaryHex,
        style.secondaryHex,
        elapsedSec,
        stNow.powered,
      );
      padTex.needsUpdate = true;
    }

    if (lastHandFrameMs > 0 && performance.now() - lastHandFrameMs > HAND_IDLE_CLEAR_MS) {
      clearHandState();
      lastHandFrameMs = 0;
    }

    if (dockOpen && activeTab === 'system' && nowMs - lastDiagUpdateMs > 260) {
      lastDiagUpdateMs = nowMs;
      const quality = dockEl.querySelector('#cc-quality');
      if (quality) quality.textContent = holoScene.diagnostics;
      const diagEl = dockEl.querySelector<HTMLElement>('#cc-hand-diag');
      if (diagEl) diagEl.textContent = getHandDiagText();
    }

    const tracking = simProvider.update(nowMs);
    holoScene.applyTableMatrix(tracking.tableMatrix);

    frameTelemetry.trackingState = tracking.state;
    frameTelemetry.visibleTags = tracking.visibleTags;
    frameTelemetry.confidence = tracking.confidence;
    frameTelemetry.cameraDistanceM = tracking.cameraDistanceM;
    frameTelemetry.peerStatus = sync.getStatus();
    const telemetry = holoScene.update(dt, elapsedSec, frameTelemetry, camera);
    liveFps = telemetry.fps;

    statusDot.className = `status-dot ${
      stNow.orbMode ? 'orb' : anchorVisible ? 'locked' : 'expanded'
    }`;
    statusTxt.textContent = stNow.orbMode ? 'ORB' : anchorVisible ? 'LOCKED' : 'EXPANDED';
    fpsTxt.textContent = `${telemetry.fps} FPS`;
    tagsTxt.textContent = `${tracking.visibleTags}/4`;
    linkTxt.textContent = sync.getStatus().toUpperCase();

    renderer.render(holoScene.scene, camera);
  };
  rafId = requestAnimationFrame(loop);

  return {
    dispose() {
      disposed = true;
      if (toastTimer) clearTimeout(toastTimer);
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      simStageEl.removeEventListener('dragover', onDragOver);
      simStageEl.removeEventListener('drop', onDrop);
      unsubStore();
      stopHands();
      handOverlay.dispose();
      controls.dispose();
      deskGeo.dispose();
      deskMat.dispose();
      bodyGeo.dispose();
      bodyMat.dispose();
      screenGeo.dispose();
      screenMat.dispose();
      padTex.dispose();
      holoScene.dispose();
      renderer.dispose();
    },
  };
}
