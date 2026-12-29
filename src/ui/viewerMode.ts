import * as THREE from 'three';
import { haptic, soundFx } from '../core/soundFx';
import { stepWidgetScale, type HoloStore } from '../core/store';
import type { SyncTransport } from '../core/sync';
import { STYLE_PRESETS } from '../render/styles';
import { HoloScene, ORB_WIDGET_ID, resolvePickCamera, YUI_COMPANION_ID } from '../render/holoScene';
import {
  clearYuiModelFromDb,
  importYuiModelFile,
  loadYuiModelFromDb,
  parseYuiModelBuffer,
} from '../render/yuiAssetLoader';
import { estimateHandDepthM, type HandFrameState } from '../tracking/handGestures';
import { HandOverlay } from '../tracking/handOverlay';
import { HandTracker } from '../tracking/handTracker';
import { isWebXrArSupported, WebXrHybridProvider } from '../tracking/webxrHybridProvider';
import type { ModeController } from './baseMode';
import {
  bindControlCenterEvents,
  escapeHtml,
  ICONS,
  renderControlCenter,
  syncUiTheme,
  type CameraRotMode,
  type SettingsTab,
} from './controlsHelper';

type LockPhase = 'gate' | 'scanning' | 'ready' | 'locked';

const HAND_IDLE_CLEAR_MS = 900;
const HOVER_DEPTH_TOLERANCE_M = 0.16;
const DOUBLE_TAP_DEPTH_TOLERANCE_M = 0.36;
const PINCH_DEPTH_TOLERANCE_M = 0.32;
const PALM_CLOSE_WIDGET_EXCLUSION_RATIO = 0.24;

export function mountViewerMode(
  root: HTMLElement,
  store: HoloStore,
  sync: SyncTransport,
  onNavigate: (hash: string) => void,
  initialRoom?: string,
): ModeController {
  // All UI, HandOverlay, and touch handlers stay inside #viewer-overlay so WebXR dom-overlay receives 100% of events.
  // Hand tracking runs directly on the SAME rear WebXR AR camera (camera-access) — zero getUserMedia prompt, zero front cam.
  root.innerHTML = `
    <div class="viewport-stage ar-stage" id="viewer-stage">
      <canvas class="webgl-canvas" id="viewer-canvas"></canvas>

      <div class="hud-overlay viewer-touch-root" id="viewer-overlay">
        <canvas class="hand-overlay-canvas" id="viewer-hand-canvas"></canvas>

        <div class="top-bar hud-interactive">
          <div class="status-group" id="viewer-status-pill">
            <span class="status-dot expanded" id="viewer-dot"></span>
            <span id="viewer-status">AR READY</span>
          </div>

          <nav class="pill-dock" aria-label="AR quick controls">
            <button class="hud-pill" id="btn-viewer-orb" title="Collapse or expand Orb">
              ${ICONS.orb}<span class="pill-label-hide-sm">Orb</span>
            </button>
            <button class="hud-pill" id="btn-viewer-hands" title="Rear AR camera hand tracking">
              ${ICONS.hand}<span class="pill-label-hide-sm">Hands</span>
            </button>
            <button class="hud-pill" id="btn-viewer-relock" title="Re-anchor table" hidden>
              ${ICONS.relock}<span class="pill-label-hide-sm">Re-lock</span>
            </button>
            <span class="pill-sep" aria-hidden="true"></span>
            <button class="hud-pill" id="btn-viewer-menu" aria-expanded="false" title="Settings">
              ${ICONS.settings}<span class="pill-label-hide-sm">Settings</span>
            </button>
            <button class="hud-pill" id="btn-viewer-home" title="Home" aria-label="Home">
              ${ICONS.home}
            </button>
          </nav>
        </div>

        <div class="ar-gate hud-interactive" id="viewer-ar-gate">
          <div class="ar-gate-card">
            <span class="mono ar-gate-tag">WEBXR · ARCORE</span>
            <h2 class="ar-gate-title">Launch AR Table</h2>
            <p class="ar-gate-desc" id="ar-gate-desc">
              Lock the hologram to any surface with rear-camera hand tracking, 3D hand occlusion, palm Orb control, double-tap selection, corner pinch resize, and fist move.
            </p>
            <button class="lock-cta" id="btn-start-ar">
              <span class="lock-cta-inner">
                <span class="lock-cta-main" id="btn-start-ar-label">Start AR</span>
                <span class="lock-cta-sub" id="btn-start-ar-sub">Tap to open rear AR camera</span>
              </span>
            </button>
            <button class="hud-btn small" id="btn-gate-sim" hidden>Open Workbench</button>
          </div>
        </div>

        <div class="scanner-frame" id="viewer-scanner" hidden>
          <div class="scan-bracket tl"></div>
          <div class="scan-bracket tr"></div>
          <div class="scan-bracket bl"></div>
          <div class="scan-bracket br"></div>
          <div class="scan-line" id="viewer-scan-line"></div>
          <div class="scan-meta">
            <div class="scan-progress-track">
              <div class="scan-progress-fill" id="viewer-scan-fill"></div>
            </div>
            <div class="scan-caption" id="viewer-scan-caption">Move phone slowly over table</div>
          </div>
        </div>

        <div class="viewer-toast" id="viewer-toast" hidden></div>

        <div class="viewer-bottom-slot">
          <button class="lock-cta hud-interactive" id="btn-viewer-lock" hidden>
            <span class="lock-cta-inner">
              <span class="lock-cta-main">Lock Anchor</span>
              <span class="lock-cta-sub">Table surface ready</span>
            </span>
          </button>

          <div class="sel-bar hud-interactive" id="viewer-selbar" hidden>
            <span class="sel-bar-title" id="sel-title">Widget</span>
            <button class="hud-btn small" id="sel-minus">−25%</button>
            <span class="mono sel-bar-scale" id="sel-scale">1.00×</span>
            <button class="hud-btn small" id="sel-plus">+25%</button>
            <button class="hud-btn small icon-only" id="sel-rot" aria-label="Rotate">${ICONS.rotate}</button>
            <button class="hud-btn small icon-only" id="sel-done" aria-label="Close selection">${ICONS.close}</button>
          </div>
        </div>

        <aside class="dock-panel hud-interactive" id="viewer-dock" aria-label="AR settings" hidden></aside>
      </div>
    </div>
  `;

  const canvasEl = root.querySelector<HTMLCanvasElement>('#viewer-canvas')!;
  const overlayEl = root.querySelector<HTMLDivElement>('#viewer-overlay')!;
  const handCanvasEl = root.querySelector<HTMLCanvasElement>('#viewer-hand-canvas')!;
  const statusDot = root.querySelector<HTMLSpanElement>('#viewer-dot')!;
  const statusTxt = root.querySelector<HTMLSpanElement>('#viewer-status')!;
  const arGateEl = root.querySelector<HTMLDivElement>('#viewer-ar-gate')!;
  const arGateDesc = root.querySelector<HTMLParagraphElement>('#ar-gate-desc')!;
  const startArBtn = root.querySelector<HTMLButtonElement>('#btn-start-ar')!;
  const startArLabel = root.querySelector<HTMLSpanElement>('#btn-start-ar-label')!;
  const startArSub = root.querySelector<HTMLSpanElement>('#btn-start-ar-sub')!;
  const gateSimBtn = root.querySelector<HTMLButtonElement>('#btn-gate-sim')!;
  const scannerEl = root.querySelector<HTMLDivElement>('#viewer-scanner')!;
  const scanLineEl = root.querySelector<HTMLDivElement>('#viewer-scan-line')!;
  const scanFillEl = root.querySelector<HTMLDivElement>('#viewer-scan-fill')!;
  const scanCaptionEl = root.querySelector<HTMLDivElement>('#viewer-scan-caption')!;
  const toastEl = root.querySelector<HTMLDivElement>('#viewer-toast')!;
  const lockBtn = root.querySelector<HTMLButtonElement>('#btn-viewer-lock')!;
  const selBar = root.querySelector<HTMLDivElement>('#viewer-selbar')!;
  const selTitle = root.querySelector<HTMLSpanElement>('#sel-title')!;
  const selScale = root.querySelector<HTMLSpanElement>('#sel-scale')!;
  const dockEl = root.querySelector<HTMLDivElement>('#viewer-dock')!;
  const orbBtn = root.querySelector<HTMLButtonElement>('#btn-viewer-orb')!;
  const handsBtn = root.querySelector<HTMLButtonElement>('#btn-viewer-hands')!;
  const relockBtn = root.querySelector<HTMLButtonElement>('#btn-viewer-relock')!;
  const menuBtn = root.querySelector<HTMLButtonElement>('#btn-viewer-menu')!;

  const renderer = new THREE.WebGLRenderer({
    canvas: canvasEl,
    alpha: true,
    antialias: (window.devicePixelRatio || 1) < 2.2,
    powerPreference: 'high-performance',
  });
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const camera = new THREE.PerspectiveCamera(
    58,
    window.innerWidth / Math.max(1, window.innerHeight),
    0.02,
    20,
  );
  const viewerMaxDpr = (window.devicePixelRatio || 1) >= 2.5 ? 1.25 : 1.5;
  const initState = store.getState();
  syncUiTheme(initState.styleId);

  const frameTelemetry = {} as Parameters<HoloScene['update']>[2];
  const holoScene = new HoloScene(renderer, viewerMaxDpr);
  // Soft AR lighting rig so Yui (placeholder pixie & VRoid Studio .vrm/.glb) renders crisply in WebXR.
  const yuiHemiLight = new THREE.HemisphereLight(0xf6fbff, 0x2e4258, 1.2);
  const yuiKeyLight = new THREE.DirectionalLight(0xfff4df, 0.9);
  yuiKeyLight.position.set(0.4, 1.1, 0.8);
  holoScene.scene.add(yuiHemiLight, yuiKeyLight);
  holoScene.syncState(initState);
  holoScene.prewarm(camera);
  holoScene.setTableVisible(false);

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
      // Ignore corrupt saved assets and keep placeholder pixie.
    }
  });

  const handOverlay = new HandOverlay(handCanvasEl);

  let dockOpen = false;
  let activeTab: SettingsTab = 'scene';
  let xrProvider: WebXrHybridProvider | null = null;
  let sessionActive = false;
  let sessionStarting = false;
  let userLocked = false;
  let disposed = false;
  let lastTimeMs = performance.now();
  const startMs = lastTimeMs;
  let roomInputVal = initialRoom || '';
  let lastPhase: LockPhase = 'gate';
  let readyNotified = false;
  let liveFps = 60;
  let lastStyleId = initState.styleId;
  let lastOrbMode = initState.orbMode;
  let toastTimer: ReturnType<typeof setTimeout> | null = null;

  // Rear AR camera hand tracking state (zero getUserMedia inside WebXR!).
  let handsEnabled = false;
  let handsLoading = false;
  let handModelReady = false;
  let handsStatusText = 'Rear AR camera (zero prompt)';
  let camRotMode: CameraRotMode = 'auto';
  let lastHandFrameMs = 0;
  let lastDetectedHands = 0;
  let lastHandDepthM: number | null = null;
  let lastDiagUpdateMs = 0;
  let lastOverlayW = 0;
  let lastOverlayH = 0;
  let lastHoveredWidgetId: string | null = null;
  let lastTwoHandRatio = 1;

  // Direct hand gesture interaction state inside #view AR.
  let handGrabWidgetId: string | null = null;
  let handDragMode: 'none' | 'fist' | 'corner' = 'none';
  let handDragY = 0.14;
  let handOffsetX = 0;
  let handOffsetZ = 0;
  let handResizeRefRadius = 60;
  let lastPalmScreenX: number | null = null;
  let lastPalmScreenY: number | null = null;

  // Multi-touch interaction state (tap pop, body drag, corner drag ±25%, two-finger pinch ±25%).
  const activePointers = new Map<number, { x: number; y: number }>();
  let dragMode: 'none' | 'move' | 'corner' | 'pinch' = 'none';
  let activeWidgetId: string | null = null;
  let activePointerId: number | null = null;
  let dragStartX = 0;
  let dragStartY = 0;
  let dragMoved = false;
  let dragWidgetY = 0.14;
  let dragOffsetX = 0;
  let dragOffsetZ = 0;
  let resizeRefRadius = 60;
  let pinchRefDist = 100;

  const getActiveCamera = (): THREE.Camera =>
    renderer.xr.isPresenting ? renderer.xr.getCamera() : camera;

  const showToast = (msg: string, ms = 1600) => {
    toastEl.textContent = msg;
    toastEl.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      if (!disposed) toastEl.hidden = true;
    }, ms);
  };

  const getHandDiagText = (): string => {
    const d = xrProvider?.getCameraDiagnostics();
    const camLabel = !sessionActive
      ? 'Rear AR Cam (Standby)'
      : xrProvider?.hasCameraAccess()
        ? `${d?.camW || 0}×${d?.camH || 0}→${d?.outW || 0}×${d?.outH || 0}`
        : 'No camera-access';
    const rotDeg = d ? d.rotSteps * 90 : 0;
    const hz = handsEnabled && handModelReady ? `${Math.round(handTracker.getFps())}Hz` : '0Hz';
    const del = handTracker.getDelegate();
    const mode = d?.mode ?? 'idle';
    const luma = d?.meanLuma ?? 0;
    const blk = d?.blackFrames ?? 0;
    const rErr = d?.readErrors ?? 0;
    const err = d?.lastGlError ?? 0;
    const depth = lastHandDepthM !== null ? `${lastHandDepthM.toFixed(2)}m` : '—';
    const mpErr = handTracker.getLastError();
    const base = `${camLabel} · r${rotDeg}° · L${luma}${blk > 0 ? ` blk:${blk}` : ''}${rErr > 0 ? ` rErr:${rErr}` : ''} · ${mode} · gl:${err} · ${del} ${hz} · ${lastDetectedHands}H · ${depth}`;
    return mpErr ? `${base} · ERR: ${mpErr.slice(0, 48)}` : base;
  };

  const applyScaleStep = (widgetId: string, dir: 1 | -1) => {
    const w = store.getState().widgets.find((item) => item.id === widgetId);
    if (!w) return;
    const next = stepWidgetScale(w.scale, dir);
    if (next === w.scale) {
      showToast(dir > 0 ? 'Max size (2.00×)' : 'Min size (0.50×)', 1100);
      return;
    }
    store.upsertWidget({ ...w, scale: next });
    holoScene.triggerTapFeedback(widgetId);
    soundFx.play('tick');
    haptic(10);
    showToast(`${w.label}: ${next.toFixed(2)}× (${dir > 0 ? '+25%' : '−25%'})`, 1200);
  };

  const clearHandState = () => {
    holoScene.clearHandOcclusion();
    holoScene.setCornerHandleActive(null);
    handOverlay.clear();
    lastDetectedHands = 0;
    lastHandDepthM = null;
    lastHoveredWidgetId = null;
    lastPalmScreenX = null;
    lastPalmScreenY = null;
    handGrabWidgetId = null;
    handDragMode = 'none';
    lastTwoHandRatio = 1;
  };

  const getGestureContext = () => {
    const stNow = store.getState();
    const selId = stNow.selectedWidgetId;
    const widgetSelected = Boolean(
      userLocked && !stNow.orbMode && stNow.layoutMode === 'table' && selId,
    );
    let allowPalmClose = true;
    if (widgetSelected && selId && lastPalmScreenX !== null && lastPalmScreenY !== null) {
      const center = holoScene.getWidgetScreenCenter(selId, getActiveCamera());
      const vw = Math.max(1, window.innerWidth);
      const vh = Math.max(1, window.innerHeight);
      if (center) {
        const d = Math.hypot(lastPalmScreenX - center.x, lastPalmScreenY - center.y);
        if (d < Math.min(vw, vh) * PALM_CLOSE_WIDGET_EXCLUSION_RATIO) {
          allowPalmClose = false;
        }
      }
    }
    return { orbMode: stNow.orbMode, widgetSelected, allowPalmClose };
  };

  const handleHandFrame = (frame: HandFrameState) => {
    if (disposed || !handsEnabled) return;
    const nowMs = performance.now();
    const stNow = store.getState();
    const style = STYLE_PRESETS[stNow.styleId] ?? STYLE_PRESETS.sao;
    const activeCam = getActiveCamera();
    const eyeCam = resolvePickCamera(activeCam);
    const projElements =
      xrProvider?.getLatestViewProjection()?.elements ?? eyeCam.projectionMatrix.elements;
    const vw = Math.max(1, window.innerWidth);
    const vh = Math.max(1, window.innerHeight);

    if (frame.landmarks.length === 0) {
      clearHandState();
      return;
    }

    lastHandFrameMs = nowMs;
    lastDetectedHands = frame.landmarks.length;
    const activeIdx = Math.max(0, frame.poses.findIndex((p) => p !== 'idle'));
    const h0 = frame.landmarks[activeIdx] ?? frame.landmarks[0];
    if (h0 && h0.length >= 18) {
      lastPalmScreenX = ((h0[0].x + h0[5].x + h0[9].x + h0[13].x + h0[17].x) * 0.2) * vw;
      lastPalmScreenY = ((h0[0].y + h0[5].y + h0[9].y + h0[13].y + h0[17].y) * 0.2) * vh;
    }

    const depthsM = frame.landmarks.map((hand) =>
      estimateHandDepthM(hand, projElements, vw, vh),
    );
    lastHandDepthM = depthsM[0] ?? frame.cursor?.depthM ?? null;

    // 1. Real 3D WebGL depth occlusion (pass 1 exact depth mask, pass 2 soft glass rim).
    holoScene.updateHandOcclusion(frame.landmarks, depthsM, activeCam);

    // 2. Single seamless translucent glove overlay (rear AR camera => mirror: false).
    handOverlay.render(frame, {
      primary: style.primaryHex,
      secondary: style.secondaryHex,
      accent: style.accentHex,
    });

    // 3. Subtle depth-aware hover pulse when pointing near a widget.
    if (userLocked && frame.pose === 'point' && frame.cursor && !handGrabWidgetId) {
      const hx = frame.cursor.x * vw;
      const hy = frame.cursor.y * vh;
      const hoverHit = holoScene.pickTargetAt(hx, hy, activeCam);
      if (hoverHit && lastHandDepthM !== null) {
        const wDepth = holoScene.getWidgetDepthM(hoverHit.widgetId, activeCam);
        if (wDepth !== null && Math.abs(lastHandDepthM - wDepth) < HOVER_DEPTH_TOLERANCE_M) {
          if (hoverHit.widgetId !== lastHoveredWidgetId) {
            lastHoveredWidgetId = hoverHit.widgetId;
            holoScene.triggerTapFeedback(hoverHit.widgetId);
            haptic(6);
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

    // 4. Calibrated gesture vocabulary:
    //    - Open palm outwards -> expand Orb to full table
    //    - Close palm inwards -> collapse table to floating Orb
    //    - Double-tap widget  -> select widget
    //    - Pinch corner + drag (when selected) -> resize ±25%
    //    - Make fist + move (when selected)    -> move widget on table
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

      if (!userLocked) continue;

      if (ev.type === 'double-tap') {
        const hit = holoScene.pickTargetAt(px, py, activeCam);
        if (!hit) continue;

        if (hit.widgetId === YUI_COMPANION_ID) {
          holoScene.triggerYuiTwirl();
          soundFx.play('ready');
          haptic(12);
          showToast('Yui!', 1000);
          continue;
        }

        if (store.getState().orbMode || hit.widgetId === ORB_WIDGET_ID) {
          store.setOrbMode(false);
          showToast('Orb expanded', 1200);
          continue;
        }

        const wDepth = holoScene.getWidgetDepthM(hit.widgetId, activeCam);
        if (
          lastHandDepthM !== null &&
          wDepth !== null &&
          Math.abs(lastHandDepthM - wDepth) > DOUBLE_TAP_DEPTH_TOLERANCE_M
        ) {
          continue;
        }

        const w = store.getState().widgets.find((item) => item.id === hit.widgetId);
        if (!w) continue;
        holoScene.triggerYuiEmotion('curious');
        store.selectWidget(hit.widgetId);
        holoScene.triggerTapFeedback(hit.widgetId);
        soundFx.play('tap');
        haptic(14);
        showToast(`Selected: ${w.label} · Pinch corner or fist-move`, 1600);
        continue;
      }

      if (ev.type === 'two-hand-scale' && typeof ev.scaleRatio === 'number') {
        const selId = store.getState().selectedWidgetId;
        if (!selId || store.getState().orbMode) continue;
        const stepRatio = ev.scaleRatio / Math.max(0.1, lastTwoHandRatio);
        if (stepRatio >= 1.2) {
          applyScaleStep(selId, 1);
          lastTwoHandRatio = ev.scaleRatio;
        } else if (stepRatio <= 0.82) {
          applyScaleStep(selId, -1);
          lastTwoHandRatio = ev.scaleRatio;
        }
        continue;
      }

      if (ev.type === 'pinch-start') {
        lastTwoHandRatio = 1;
        const curState = store.getState();
        const selId = curState.selectedWidgetId;
        if (!selId || curState.orbMode || curState.layoutMode !== 'table') continue;

        const hit = holoScene.pickTargetAt(px, py, activeCam);
        if (!hit || !hit.isResizeHandle || hit.widgetId !== selId) continue;

        const wDepth = holoScene.getWidgetDepthM(selId, activeCam);
        if (
          lastHandDepthM !== null &&
          wDepth !== null &&
          Math.abs(lastHandDepthM - wDepth) > PINCH_DEPTH_TOLERANCE_M
        ) {
          continue;
        }

        const w = curState.widgets.find((item) => item.id === selId);
        if (!w) continue;

        handGrabWidgetId = selId;
        handDragMode = 'corner';
        holoScene.setCornerHandleActive(selId);
        holoScene.triggerTapFeedback(selId);
        soundFx.play('tap');
        haptic(14);
        const center = holoScene.getWidgetScreenCenter(selId, activeCam);
        handResizeRefRadius = center
          ? Math.max(22, Math.hypot(px - center.x, py - center.y))
          : 60;
        showToast(`Resizing ${w.label} (±25%)`, 1100);
        continue;
      }

      if (ev.type === 'pinch-move' && handGrabWidgetId && handDragMode === 'corner') {
        const center = holoScene.getWidgetScreenCenter(handGrabWidgetId, activeCam);
        if (!center) continue;
        const radius = Math.max(12, Math.hypot(px - center.x, py - center.y));
        const ratio = radius / handResizeRefRadius;
        if (ratio >= 1.2) {
          applyScaleStep(handGrabWidgetId, 1);
          handResizeRefRadius = radius;
        } else if (ratio <= 0.82) {
          applyScaleStep(handGrabWidgetId, -1);
          handResizeRefRadius = radius;
        }
        continue;
      }

      if (ev.type === 'pinch-end') {
        if (handGrabWidgetId && handDragMode === 'corner') {
          handGrabWidgetId = null;
          handDragMode = 'none';
          holoScene.setCornerHandleActive(null);
          lastTwoHandRatio = 1;
          updateSelectionBar();
        }
        continue;
      }

      if (ev.type === 'fist-start') {
        const curState = store.getState();
        const selId = curState.selectedWidgetId;
        if (!selId || curState.orbMode || curState.layoutMode !== 'table') continue;
        const w = curState.widgets.find((item) => item.id === selId);
        if (!w || w.type === 'radar-grid') continue;
        const planeHit = holoScene.projectPointerToTableXZ(px, py, activeCam, w.position.y);
        if (!planeHit) continue;
        handGrabWidgetId = selId;
        handDragMode = 'fist';
        handDragY = w.position.y;
        handOffsetX = w.position.x - planeHit.x;
        handOffsetZ = w.position.z - planeHit.z;
        haptic(12);
        showToast(`Moving: ${w.label}`, 1000);
        continue;
      }

      if (ev.type === 'fist-move' && handGrabWidgetId && handDragMode === 'fist') {
        const planeHit = holoScene.projectPointerToTableXZ(px, py, activeCam, handDragY);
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
          updateSelectionBar();
        }
      }
    }
  };

  // Pure rear-camera frame consumer: mirror MUST stay false (no front cam, no selfie flip).
  const handTracker = new HandTracker({
    mirror: false,
    onFrame: handleHandFrame,
    onStatus(status, detail) {
      if (disposed) return;
      if (status === 'loading') {
        handsStatusText = 'Loading MediaPipe model…';
      } else if (status === 'active') {
        handsStatusText = 'Rear AR camera active';
      } else if (status === 'error' || status === 'unavailable') {
        handsStatusText = detail || 'Hand model unavailable';
      } else {
        handsStatusText = sessionActive ? 'Rear AR camera (zero prompt)' : 'Starts with AR session';
      }
      syncQuickPills();
      if (dockOpen && activeTab === 'system') renderDock();
    },
  });

  const syncQuickPills = () => {
    const st = store.getState();
    orbBtn.classList.toggle('active-warn', !!st.orbMode);
    orbBtn.setAttribute('aria-pressed', String(!!st.orbMode));
    handsBtn.classList.toggle('active', handsEnabled || handsLoading);
    handsBtn.setAttribute('aria-pressed', String(handsEnabled));
    menuBtn.classList.toggle('active', dockOpen);
    menuBtn.setAttribute('aria-expanded', String(dockOpen));
  };

  const stopHands = () => {
    handsEnabled = false;
    handsLoading = false;
    handModelReady = false;
    handTracker.stop();
    clearHandState();
    syncQuickPills();
    if (dockOpen && activeTab === 'system') renderDock();
  };

  const startRearHands = async (silentIfUnavailable = false) => {
    if (handsLoading || (handsEnabled && handModelReady)) return;
    if (!sessionActive || !xrProvider) {
      showToast('Start AR first to track hands on the rear camera', 1800);
      return;
    }
    if (!xrProvider.hasCameraAccess()) {
      handsStatusText = 'No WebXR camera-access';
      syncQuickPills();
      if (!silentIfUnavailable) {
        showToast("Browser doesn't expose WebXR camera-access — use touch or orb tap", 3000);
      }
      if (dockOpen && activeTab === 'system') renderDock();
      return;
    }

    handsLoading = true;
    handsEnabled = true;
    handsStatusText = 'Loading MediaPipe model…';
    syncQuickPills();
    if (!silentIfUnavailable) showToast('Loading rear AR hand tracking…', 1600);

    try {
      const ok = await handTracker.loadModelOnly('CPU');
      if (disposed || !handsLoading) {
        if (disposed) stopHands();
        return;
      }
      handsLoading = false;
      if (!ok) {
        const reason = handsStatusText;
        stopHands();
        handsStatusText = reason;
        if (dockOpen && activeTab === 'system') renderDock();
        showToast(`Hand tracking unavailable: ${reason}`, 2600);
        return;
      }
      handModelReady = true;
      handsStatusText = 'Rear AR camera active';
      syncQuickPills();
      if (dockOpen && activeTab === 'system') renderDock();
      showToast('Rear AR Hands active · Open/close palm, 2× tap, pinch corner, fist move', 2200);
    } catch (err) {
      if (disposed || !handsLoading) return;
      const msg = err instanceof Error ? err.message : 'Model load failed';
      stopHands();
      handsStatusText = msg;
      if (dockOpen && activeTab === 'system') renderDock();
      showToast(`Hand tracking failed: ${msg}`, 2600);
    }
  };

  const toggleHands = async () => {
    if (handsLoading) return;
    if (handsEnabled) {
      stopHands();
      showToast('Hand Tracking paused', 1100);
      return;
    }
    await startRearHands(false);
  };

  const updateSelectionBar = () => {
    const st = store.getState();
    const sel = st.widgets.find((w) => w.id === st.selectedWidgetId);
    const show =
      userLocked &&
      sessionActive &&
      !st.orbMode &&
      !!sel &&
      st.layoutMode === 'table' &&
      sel.type !== 'radar-grid' &&
      !dockOpen;
    selBar.hidden = !show;
    if (show && sel) {
      selTitle.textContent = sel.label;
      selScale.textContent = `${sel.scale.toFixed(2)}×`;
    }
  };

  const resetToGate = () => {
    sessionActive = false;
    sessionStarting = false;
    userLocked = false;
    readyNotified = false;
    lastPhase = 'gate';
    stopHands();
    store.selectWidget(null);
    holoScene.setTableVisible(false);
    arGateEl.hidden = false;
    scannerEl.hidden = true;
    lockBtn.hidden = true;
    relockBtn.hidden = true;
    statusDot.className = 'status-dot expanded';
    statusTxt.textContent = 'AR READY';
    startArBtn.disabled = false;
    startArLabel.textContent = 'Start AR';
    startArSub.textContent = 'Tap to open rear AR camera';
    updateSelectionBar();
    syncQuickPills();
  };

  if (initialRoom) {
    void sync.joinRoom(initialRoom);
  }

  void isWebXrArSupported().then((supported) => {
    if (disposed) return;
    if (!supported) {
      statusDot.className = 'status-dot fallback';
      statusTxt.textContent = 'AR UNAVAILABLE';
      startArBtn.hidden = true;
      gateSimBtn.hidden = false;
      arGateDesc.textContent =
        'WebXR ARCore requires Android Chrome over HTTPS. Open the Desktop Workbench for full 3D preview & Hand Tracking.';
    }
  });

  const onVisibilityChange = () => {
    if (document.hidden) {
      stopHands();
    }
  };
  document.addEventListener('visibilitychange', onVisibilityChange);

  const syncOverlaySize = () => {
    const rect = overlayEl.getBoundingClientRect();
    const rw = Math.round(rect.width > 0 ? rect.width : window.innerWidth);
    const rh = Math.round(rect.height > 0 ? rect.height : window.innerHeight);
    if (rw > 0 && rh > 0 && (rw !== lastOverlayW || rh !== lastOverlayH)) {
      lastOverlayW = rw;
      lastOverlayH = rh;
      handOverlay.resize(rw, rh);
    }
  };

  const overlayResizeObserver =
    typeof ResizeObserver !== 'undefined' ? new ResizeObserver(syncOverlaySize) : null;
  overlayResizeObserver?.observe(overlayEl);

  const resize = () => {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    renderer.setSize(w, h, false);
    syncOverlaySize();
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  resize();
  window.addEventListener('resize', resize);

  const isInteractingWithInput = () => {
    const el = document.activeElement as HTMLInputElement | HTMLTextAreaElement | null;
    if (!el || !dockEl.contains(el)) return false;
    return el.tagName === 'TEXTAREA' || el.tagName === 'INPUT';
  };

  const renderDock = () => {
    const st = store.getState();
    dockEl.hidden = !dockOpen;
    syncQuickPills();
    updateSelectionBar();
    if (!dockOpen) return;

    const pairSectionHtml = `
      <div class="control-group">
        <div class="control-label"><span>Pair Base Phone</span></div>
        <div style="display:flex;gap:6px">
          <input class="hud-input mono" id="input-viewer-room" maxlength="6" placeholder="CODE" value="${escapeHtml(
            roomInputVal,
          )}" style="text-transform:uppercase;letter-spacing:0.16em" aria-label="Base phone room code" />
          <button class="hud-btn small primary" id="btn-viewer-join">Link</button>
        </div>
      </div>
    `;

    dockEl.innerHTML = renderControlCenter({
      title: 'AR Settings',
      subtitle: `WEBXR ARCORE · ${liveFps} FPS`,
      activeTab,
      state: st,
      fps: liveFps,
      syncStatus: sync.getStatus(),
      yuiModelName: holoScene.getYuiModelName(),
      hasCustomYui: holoScene.hasCustomYuiModel(),
      wings: holoScene.wingsEnabled,
      diagnostics: holoScene.diagnostics,
      handsSupported: true,
      handsActive: handsEnabled,
      handsStatusText,
      arCamRotMode: camRotMode,
      handDiagText: getHandDiagText(),
      pairSectionHtml,
      showWidgetList: false,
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
      onCamRotChange(mode) {
        camRotMode = mode;
        xrProvider?.setCameraRotationMode(mode);
        showToast(`AR Cam rotation: ${mode === 'auto' ? 'Auto' : `${mode}°`}`, 1200);
        renderDock();
      },
      onUploadYui(file) {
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
            renderDock();
          })
          .catch((err) => {
            const msg = err instanceof Error ? err.message : 'Unable to load model';
            showToast(msg, 2600);
          });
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
            showToast('Yui VRM + Mixamo ready · Tap Yui to wave', 2000);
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

    const roomInput = dockEl.querySelector<HTMLInputElement>('#input-viewer-room');
    roomInput?.addEventListener('input', () => {
      roomInputVal = roomInput.value.toUpperCase();
    });
    dockEl.querySelector('#btn-viewer-join')?.addEventListener('click', () => {
      if (roomInputVal.trim()) {
        soundFx.play('tick');
        void sync.joinRoom(roomInputVal.trim()).then(() => {
          if (!disposed) renderDock();
        });
      }
    });
  };

  syncQuickPills();

  const launchAr = async () => {
    if (sessionStarting || sessionActive) return;
    sessionStarting = true;
    startArBtn.disabled = true;
    startArLabel.textContent = 'Starting…';
    startArSub.textContent = 'Opening ARCore session';
    soundFx.play('tick');

    xrProvider?.stop();
    const provider = new WebXrHybridProvider({
      renderer,
      scene: holoScene.scene,
      overlayRoot: overlayEl,
      onSessionEnd: () => {
        if (!disposed) {
          resetToGate();
          showToast('AR session closed', 1500);
        }
      },
    });
    provider.setCameraRotationMode(camRotMode);
    xrProvider = provider;

    try {
      await provider.start();
      if (disposed) {
        provider.stop();
        return;
      }
      sessionStarting = false;
      sessionActive = true;
      userLocked = false;
      readyNotified = false;
      arGateEl.hidden = true;
      scannerEl.hidden = false;
      statusDot.className = 'status-dot searching';
      statusTxt.textContent = 'SCANNING';
      lastPhase = 'scanning';

      if (provider.hasCameraAccess()) {
        void startRearHands(true);
        showToast('Move phone over table · Rear AR Hands initializing', 2400);
      } else {
        handsStatusText = 'No WebXR camera-access';
        showToast("Browser doesn't expose WebXR camera-access — use touch or orb tap", 3000);
      }
    } catch (err) {
      if (disposed) return;
      const msg = err instanceof Error ? err.message : 'Unable to start AR';
      resetToGate();
      showToast(`AR failed: ${msg}`, 3200);
    }
  };

  startArBtn.addEventListener('click', () => {
    void launchAr();
  });

  gateSimBtn.addEventListener('click', () => {
    onNavigate('#sim');
  });

  orbBtn.addEventListener('click', () => {
    store.toggleOrbMode();
  });

  handsBtn.addEventListener('click', () => {
    soundFx.play('tick');
    void toggleHands();
  });

  lockBtn.addEventListener('click', () => {
    if (!xrProvider || !xrProvider.lockToReticle()) return;
    userLocked = true;
    lockBtn.hidden = true;
    scannerEl.hidden = true;
    relockBtn.hidden = false;
    holoScene.setTableVisible(true);
    holoScene.triggerLockPulse();
    soundFx.play('lock');
    haptic(24);
    showToast('Locked · 2× tap to select, pinch corner, fist move, or palm Orb', 2400);
  });

  relockBtn.addEventListener('click', () => {
    soundFx.play('tick');
    xrProvider?.reanchor();
    userLocked = false;
    readyNotified = false;
    store.selectWidget(null);
    holoScene.setTableVisible(false);
    relockBtn.hidden = true;
    updateSelectionBar();
    showToast('Aim at table surface to lock again', 1800);
  });

  menuBtn.addEventListener('click', () => {
    soundFx.play('tick');
    dockOpen = !dockOpen;
    renderDock();
  });

  root.querySelector('#btn-viewer-home')?.addEventListener('click', () => {
    onNavigate('#home');
  });

  root.querySelector('#sel-minus')?.addEventListener('click', () => {
    const id = store.getState().selectedWidgetId;
    if (id) applyScaleStep(id, -1);
  });
  root.querySelector('#sel-plus')?.addEventListener('click', () => {
    const id = store.getState().selectedWidgetId;
    if (id) applyScaleStep(id, 1);
  });
  root.querySelector('#sel-rot')?.addEventListener('click', () => {
    const st = store.getState();
    const w = st.widgets.find((item) => item.id === st.selectedWidgetId);
    if (!w) return;
    store.upsertWidget({ ...w, rotationY: w.rotationY + 0.39 });
    holoScene.triggerTapFeedback(w.id);
    soundFx.play('tick');
    haptic(10);
  });
  root.querySelector('#sel-done')?.addEventListener('click', () => {
    soundFx.play('tick');
    store.selectWidget(null);
  });

  const isUiTarget = (ev: Event): boolean => {
    const target = ev.target as HTMLElement | null;
    return !!target?.closest('.hud-interactive');
  };

  const getPinchDistance = (): number | null => {
    if (activePointers.size < 2) return null;
    const pts = Array.from(activePointers.values());
    return Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
  };

  overlayEl.addEventListener('pointerdown', (ev) => {
    if (isUiTarget(ev)) return;
    activePointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (!sessionActive || !userLocked) return;

    const pinchDist = getPinchDistance();
    const selectedId = store.getState().selectedWidgetId;
    if (pinchDist !== null && selectedId && !store.getState().orbMode && store.getState().layoutMode === 'table') {
      dragMode = 'pinch';
      activeWidgetId = selectedId;
      pinchRefDist = Math.max(24, pinchDist);
      return;
    }

    if (activePointers.size > 1) return;

    const activeCam = getActiveCamera();
    const hit = holoScene.pickTargetAt(ev.clientX, ev.clientY, activeCam);
    if (!hit) {
      dragMode = 'none';
      dragMoved = false;
      activeWidgetId = null;
      activePointerId = ev.pointerId;
      dragStartX = ev.clientX;
      dragStartY = ev.clientY;
      return;
    }

    if (hit.widgetId === YUI_COMPANION_ID) {
      holoScene.triggerYuiTwirl();
      soundFx.play('ready');
      haptic(12);
      showToast('Yui!', 1000);
      return;
    }

    if (store.getState().orbMode || hit.widgetId === ORB_WIDGET_ID) {
      haptic(18);
      store.toggleOrbMode();
      return;
    }

    const w = store.getState().widgets.find((item) => item.id === hit.widgetId);
    if (!w) return;

    activeWidgetId = hit.widgetId;
    activePointerId = ev.pointerId;
    dragStartX = ev.clientX;
    dragStartY = ev.clientY;
    dragMoved = false;

    store.selectWidget(hit.widgetId);
    holoScene.tapWidget(hit.widgetId);
    soundFx.play('tap');
    haptic(14);
    overlayEl.setPointerCapture?.(ev.pointerId);

    if (hit.isResizeHandle) {
      const center = holoScene.getWidgetScreenCenter(hit.widgetId, activeCam);
      resizeRefRadius = center
        ? Math.max(22, Math.hypot(ev.clientX - center.x, ev.clientY - center.y))
        : 60;
      dragMode = 'corner';
      holoScene.setCornerHandleActive(hit.widgetId);
      showToast(`Drag corner to resize ${w.label} (±25%)`, 1100);
      return;
    }

    if (store.getState().layoutMode === 'table' && w.type !== 'radar-grid') {
      const planeHit = holoScene.projectPointerToTableXZ(ev.clientX, ev.clientY, activeCam, w.position.y);
      if (planeHit) {
        dragMode = 'move';
        dragWidgetY = w.position.y;
        dragOffsetX = w.position.x - planeHit.x;
        dragOffsetZ = w.position.z - planeHit.z;
      } else {
        dragMode = 'none';
      }
    } else {
      dragMode = 'none';
    }
    showToast(`Selected: ${w.label}`, 1000);
  });

  overlayEl.addEventListener('pointermove', (ev) => {
    if (!activePointers.has(ev.pointerId)) return;
    activePointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });

    if (dragMode === 'pinch' && activeWidgetId) {
      const dist = getPinchDistance();
      if (dist === null) return;
      const ratio = dist / pinchRefDist;
      if (ratio >= 1.2) {
        applyScaleStep(activeWidgetId, 1);
        pinchRefDist = dist;
      } else if (ratio <= 0.82) {
        applyScaleStep(activeWidgetId, -1);
        pinchRefDist = dist;
      }
      return;
    }

    if (ev.pointerId !== activePointerId || !activeWidgetId) return;

    if (dragMode === 'corner') {
      const center = holoScene.getWidgetScreenCenter(activeWidgetId, getActiveCamera());
      if (!center) return;
      const radius = Math.max(12, Math.hypot(ev.clientX - center.x, ev.clientY - center.y));
      const ratio = radius / resizeRefRadius;
      if (ratio >= 1.2) {
        applyScaleStep(activeWidgetId, 1);
        resizeRefRadius = radius;
      } else if (ratio <= 0.82) {
        applyScaleStep(activeWidgetId, -1);
        resizeRefRadius = radius;
      }
      return;
    }

    if (dragMode === 'move') {
      if (!dragMoved && Math.hypot(ev.clientX - dragStartX, ev.clientY - dragStartY) < 8) return;
      dragMoved = true;
      const hit = holoScene.projectPointerToTableXZ(
        ev.clientX,
        ev.clientY,
        getActiveCamera(),
        dragWidgetY,
      );
      if (!hit) return;
      const w = store.getState().widgets.find((item) => item.id === activeWidgetId);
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

  const endPointer = (ev: PointerEvent) => {
    activePointers.delete(ev.pointerId);
    if (dragMode === 'pinch') {
      if (activePointers.size < 2) {
        dragMode = 'none';
        activeWidgetId = null;
      }
      return;
    }
    if (ev.pointerId !== activePointerId) return;

    if (dragMode === 'none' && !activeWidgetId && !dragMoved && userLocked) {
      if (Math.hypot(ev.clientX - dragStartX, ev.clientY - dragStartY) < 8) {
        store.selectWidget(null);
      }
    }

    dragMode = 'none';
    activeWidgetId = null;
    activePointerId = null;
    dragMoved = false;
    holoScene.setCornerHandleActive(null);
    updateSelectionBar();
    if (dockOpen && !isInteractingWithInput()) renderDock();
  };
  overlayEl.addEventListener('pointerup', endPointer);
  overlayEl.addEventListener('pointercancel', endPointer);

  const unsubStore = store.subscribe((st) => {
    syncUiTheme(st.styleId);
    if (st.styleId !== lastStyleId) {
      lastStyleId = st.styleId;
      holoScene.triggerThemeWave();
    }
    if (st.orbMode !== lastOrbMode) {
      lastOrbMode = st.orbMode;
      if (st.orbMode) {
        handGrabWidgetId = null;
        handDragMode = 'none';
        dragMode = 'none';
        activeWidgetId = null;
        holoScene.setCornerHandleActive(null);
      }
      soundFx.play(st.orbMode ? 'converge' : 'diverge');
      haptic(st.orbMode ? 20 : 14);
    }
    holoScene.syncState(st);
    updateSelectionBar();
    syncQuickPills();
    if (dockOpen && dragMode === 'none' && !handGrabWidgetId && !isInteractingWithInput()) {
      renderDock();
    }
  });

  const unsubReanchor = store.onReanchor(() => {
    if (!sessionActive) return;
    xrProvider?.reanchor();
    userLocked = false;
    readyNotified = false;
    store.selectWidget(null);
    holoScene.setTableVisible(false);
    relockBtn.hidden = true;
    updateSelectionBar();
  });

  renderer.setAnimationLoop((nowMs: number, xrFrame?: XRFrame) => {
    if (disposed) return;
    const dt = Math.min(0.05, Math.max(0.001, (nowMs - lastTimeMs) / 1000));
    lastTimeMs = nowMs;
    const elapsedSec = (nowMs - startMs) / 1000;

    if (sessionActive && xrProvider) {
      xrProvider.setCurrentXRFrame(xrFrame);
      const tracking = xrProvider.update(nowMs);
      if (tracking) {
        holoScene.applyTableMatrix(tracking.tableMatrix);

        const phase: LockPhase = userLocked
          ? 'locked'
          : xrProvider.isReadyToLock()
            ? 'ready'
            : 'scanning';

        holoScene.setTableVisible(userLocked);
        if (phase !== 'locked') {
          scanFillEl.style.width = `${phase === 'ready' ? 100 : 28 + Math.round(18 * Math.sin(elapsedSec * 2.5))}%`;
        }

        if (phase !== lastPhase) {
          lastPhase = phase;
          scannerEl.classList.toggle('ready', phase === 'ready');
          scanLineEl.hidden = phase !== 'scanning';

          if (phase === 'ready') {
            statusDot.className = 'status-dot expanded';
            statusTxt.textContent = 'READY';
            scannerEl.hidden = false;
            lockBtn.hidden = false;
            scanCaptionEl.textContent = 'Surface detected — lock below';
            if (!readyNotified) {
              readyNotified = true;
              soundFx.play('ready');
              haptic(12);
            }
          } else if (phase === 'locked') {
            statusDot.className = 'status-dot locked';
            statusTxt.textContent = 'LOCKED';
            scannerEl.hidden = true;
            lockBtn.hidden = true;
          } else {
            statusDot.className = 'status-dot searching';
            statusTxt.textContent = 'SCANNING';
            scannerEl.hidden = false;
            lockBtn.hidden = true;
            scanCaptionEl.textContent = 'Move phone slowly over table';
          }
        }

        // Live lightweight diagnostics update inside System tab without thrashing DOM.
        if (dockOpen && activeTab === 'system' && nowMs - lastDiagUpdateMs > 260) {
          lastDiagUpdateMs = nowMs;
      const quality = dockEl.querySelector('#cc-quality');
      if (quality) quality.textContent = holoScene.diagnostics;
          const diagEl = dockEl.querySelector<HTMLElement>('#cc-hand-diag');
          if (diagEl) diagEl.textContent = getHandDiagText();
          const previewEl = dockEl.querySelector<HTMLCanvasElement>('#cc-cam-preview');
          const lastCam = xrProvider.getLastCameraCanvas();
          if (previewEl && lastCam && lastCam.width > 0 && lastCam.height > 0) {
            const pTargetH = 72;
            const pTargetW = Math.max(32, Math.round((lastCam.width / lastCam.height) * pTargetH));
            if (previewEl.width !== pTargetW || previewEl.height !== pTargetH) {
              previewEl.width = pTargetW;
              previewEl.height = pTargetH;
              previewEl.style.width = `${pTargetW}px`;
              previewEl.style.height = `${pTargetH}px`;
            }
            const pctx = previewEl.getContext('2d');
            if (pctx) {
              pctx.clearRect(0, 0, previewEl.width, previewEl.height);
              pctx.drawImage(lastCam, 0, 0, previewEl.width, previewEl.height);
            }
          }
        }

        frameTelemetry.trackingState = tracking.state;
        frameTelemetry.visibleTags = 0;
        frameTelemetry.confidence = tracking.confidence;
        frameTelemetry.cameraDistanceM = tracking.cameraDistanceM;
        frameTelemetry.peerStatus = sync.getStatus();
        const telemetry = holoScene.update(dt, elapsedSec, frameTelemetry, getActiveCamera());
        liveFps = telemetry.fps;
      }
    }

    // Render AR scene FIRST so async camera-access PBO downscale & MediaPipe CPU inference never
    // interrupt the current WebXR frame pass (overlay size tracked via ResizeObserver, zero reflow).
    renderer.render(holoScene.scene, camera);

    if (sessionActive && xrProvider && handsEnabled && handModelReady && handTracker.getStatus() !== 'error') {
      const camCanvas = xrProvider.sampleCameraCanvas(nowMs, 85);
      if (camCanvas) {
        const activeCam = getActiveCamera();
        const eyeCam = resolvePickCamera(activeCam);
        const projElements =
          xrProvider.getLatestViewProjection()?.elements ?? eyeCam.projectionMatrix.elements;
        handTracker.processFrame(
          camCanvas,
          nowMs,
          {
            projMatrixElements: projElements,
            viewportW: Math.max(1, lastOverlayW || window.innerWidth),
            viewportH: Math.max(1, lastOverlayH || window.innerHeight),
          },
          getGestureContext(),
        );
      }
      if (lastHandFrameMs > 0 && performance.now() - lastHandFrameMs > HAND_IDLE_CLEAR_MS) {
        lastDetectedHands = 0;
        clearHandState();
        lastHandFrameMs = 0;
      }
    }
  });

  return {
    dispose() {
      disposed = true;
      if (toastTimer) clearTimeout(toastTimer);
      renderer.setAnimationLoop(null);
      window.removeEventListener('resize', resize);
      overlayResizeObserver?.disconnect();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      unsubStore();
      unsubReanchor();
      stopHands();
      handOverlay.dispose();
      xrProvider?.stop();
      holoScene.scene.remove(yuiHemiLight, yuiKeyLight);
      holoScene.dispose();
      renderer.dispose();
    },
  };
}
