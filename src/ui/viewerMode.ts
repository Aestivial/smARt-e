import * as THREE from 'three';
import { haptic, soundFx } from '../core/soundFx';
import { stepWidgetScale, type HoloStore } from '../core/store';
import type { SyncTransport } from '../core/sync';
import { applyStyleCssVars } from '../render/styles';
import { HoloScene } from '../render/holoScene';
import { isWebXrArSupported, WebXrHybridProvider } from '../tracking/webxrHybridProvider';
import type { ModeController } from './baseMode';
import {
  bindCommonControlEvents,
  escapeHtml,
  renderDeckControls,
  renderSelectedWidgetEditor,
  renderStyleChips,
  renderWidgetButtons,
} from './controlsHelper';

type LockPhase = 'gate' | 'scanning' | 'ready' | 'locked';

export function mountViewerMode(
  root: HTMLElement,
  store: HoloStore,
  sync: SyncTransport,
  onNavigate: (hash: string) => void,
  initialRoom?: string,
): ModeController {
  // Pure Android Chrome WebXR immersive-ar mode.
  // All UI & touch handlers sit inside #viewer-overlay so WebXR dom-overlay receives 100% of events.
  root.innerHTML = `
    <div class="viewport-stage ar-stage" id="viewer-stage">
      <canvas class="webgl-canvas" id="viewer-canvas"></canvas>

      <div class="hud-overlay viewer-touch-root" id="viewer-overlay">
        <div class="top-bar hud-interactive">
          <div class="status-group" id="viewer-status-pill">
            <span class="status-dot expanded" id="viewer-dot"></span>
            <span id="viewer-status">AR READY</span>
          </div>
          <div class="top-actions">
            <button class="hud-btn small" id="btn-viewer-relock" hidden>Re-lock</button>
            <button class="hud-btn small" id="btn-viewer-menu">Menu</button>
            <button class="hud-btn small" id="btn-viewer-home">Home</button>
          </div>
        </div>

        <div class="ar-gate hud-interactive" id="viewer-ar-gate">
          <div class="ar-gate-card">
            <span class="mono ar-gate-tag">WEBXR · ARCORE</span>
            <h2 class="ar-gate-title">Launch AR Table</h2>
            <p class="ar-gate-desc" id="ar-gate-desc">
              Full-framerate AR tracking with direct touch, corner-drag resize (±25%), and room-scale stability.
            </p>
            <button class="lock-cta" id="btn-start-ar">
              <span class="lock-cta-main" id="btn-start-ar-label">START AR</span>
              <span class="lock-cta-sub" id="btn-start-ar-sub">Tap to open AR camera</span>
            </button>
            <button class="hud-btn small" id="btn-gate-sim" hidden>Open Desktop Simulator</button>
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
            <span class="lock-cta-main">LOCK ANCHOR</span>
            <span class="lock-cta-sub">Table surface ready</span>
          </button>

          <div class="sel-bar hud-interactive" id="viewer-selbar" hidden>
            <span class="sel-bar-title" id="sel-title">Widget</span>
            <button class="hud-btn small" id="sel-minus">−25%</button>
            <span class="mono sel-bar-scale" id="sel-scale">1.00×</span>
            <button class="hud-btn small" id="sel-plus">+25%</button>
            <button class="hud-btn small" id="sel-rot" aria-label="Rotate">⟲</button>
            <button class="hud-btn small" id="sel-done" aria-label="Close selection">✕</button>
          </div>
        </div>

        <div class="dock-panel hud-interactive" id="viewer-dock" hidden></div>
      </div>
    </div>
  `;

  const canvasEl = root.querySelector<HTMLCanvasElement>('#viewer-canvas')!;
  const overlayEl = root.querySelector<HTMLDivElement>('#viewer-overlay')!;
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
  const holoScene = new HoloScene(renderer, viewerMaxDpr);
  holoScene.syncState(store.getState());
  holoScene.setTableVisible(false);

  let dockOpen = false;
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
  let toastTimer: ReturnType<typeof setTimeout> | null = null;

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

  const updateSelectionBar = () => {
    const st = store.getState();
    const sel = st.widgets.find((w) => w.id === st.selectedWidgetId);
    const show = userLocked && sessionActive && !!sel && st.layoutMode === 'table' && sel.type !== 'radar-grid' && !dockOpen;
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
    store.selectWidget(null);
    holoScene.setTableVisible(false);
    arGateEl.hidden = false;
    scannerEl.hidden = true;
    lockBtn.hidden = true;
    relockBtn.hidden = true;
    statusDot.className = 'status-dot expanded';
    statusTxt.textContent = 'AR READY';
    startArBtn.disabled = false;
    startArLabel.textContent = 'START AR';
    startArSub.textContent = 'Tap to open AR camera';
    updateSelectionBar();
  };

  if (initialRoom) {
    void sync.joinRoom(initialRoom);
  }

  void isWebXrArSupported().then((supported) => {
    if (disposed) return;
    if (!supported) {
      statusDot.className = 'status-dot fallback';
      statusTxt.textContent = 'AR UNSUPPORTED';
      startArBtn.hidden = true;
      gateSimBtn.hidden = false;
      arGateDesc.textContent =
        'WebXR ARCore requires Android Chrome over HTTPS. Open this link in Chrome on Android, or preview on PC in the Simulator.';
    }
  });

  const resize = () => {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    renderer.setSize(w, h, false);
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
    menuBtn.classList.toggle('active', dockOpen);
    updateSelectionBar();
    if (!dockOpen) return;

    const selected = st.widgets.find((w) => w.id === st.selectedWidgetId);
    dockEl.innerHTML = `
      <div class="dock-header">
        <span class="dock-title">AR Menu</span>
        <button class="hud-btn small" id="btn-viewer-dock-close">Hide</button>
      </div>

      <div class="mono" style="font-size:10px;color:var(--text-muted);display:flex;justify-content:space-between">
        <span>WEBXR ARCORE · ${liveFps} FPS</span>
        <span>${escapeHtml(sync.getStatus().toUpperCase())}</span>
      </div>

      <div class="dock-section">
        <div class="section-label"><span>Emitter &amp; Deck</span></div>
        ${renderDeckControls(st)}
      </div>

      <div class="dock-section">
        <div class="section-label"><span>Style Preset</span></div>
        <div class="style-strip">${renderStyleChips(st.styleId)}</div>
      </div>

      <div class="dock-section">
        <div class="section-label"><span>Spawn Widget</span></div>
        <div class="btn-grid-3">${renderWidgetButtons()}</div>
      </div>

      <div class="dock-section">
        <div class="section-label"><span>Selected Widget</span></div>
        ${renderSelectedWidgetEditor(selected)}
      </div>

      <div class="dock-section">
        <div class="section-label">
          <span>Table Expansion</span>
          <span class="mono" data-readout="table-scale">${st.tableScale.toFixed(2)}×</span>
        </div>
        <input class="hud-range" id="input-table-scale" type="range" min="0.55" max="1.8" step="0.05" value="${st.tableScale}" />
        <div class="btn-grid">
          <button class="hud-btn small ${st.ultraBloom ? 'active' : ''}" id="btn-toggle-bloom">Glow+ ${
            st.ultraBloom ? 'ON' : 'OFF'
          }</button>
          <button class="hud-btn small" id="btn-reset-layout">Reset</button>
        </div>
      </div>

      <div class="dock-section">
        <div class="section-label"><span>Pair Base Phone</span></div>
        <div style="display:flex;gap:6px">
          <input class="hud-input mono" id="input-viewer-room" maxlength="6" placeholder="CODE" value="${escapeHtml(
            roomInputVal,
          )}" style="text-transform:uppercase;letter-spacing:0.16em" />
          <button class="hud-btn small primary" id="btn-viewer-join">Link</button>
        </div>
      </div>
    `;

    bindCommonControlEvents(dockEl, store);
    dockEl.querySelector('#btn-viewer-dock-close')?.addEventListener('click', () => {
      dockOpen = false;
      renderDock();
    });
    const roomInput = dockEl.querySelector<HTMLInputElement>('#input-viewer-room');
    roomInput?.addEventListener('input', () => {
      roomInputVal = roomInput.value.toUpperCase();
    });
    dockEl.querySelector('#btn-viewer-join')?.addEventListener('click', () => {
      if (roomInputVal.trim()) {
        void sync.joinRoom(roomInputVal.trim()).then(() => {
          if (!disposed) renderDock();
        });
      }
    });
  };

  const launchAr = async () => {
    if (sessionStarting || sessionActive) return;
    sessionStarting = true;
    startArBtn.disabled = true;
    startArLabel.textContent = 'STARTING…';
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
          showToast('AR session closed', 1600);
        }
      },
    });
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
      showToast('Move phone slowly over the table', 2200);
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
    showToast('✓ Locked — tap widgets or drag corners', 2400);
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
    if (pinchDist !== null && selectedId && store.getState().layoutMode === 'table') {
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

    const w = store.getState().widgets.find((item) => item.id === hit.widgetId);
    if (!w) return;

    activeWidgetId = hit.widgetId;
    activePointerId = ev.pointerId;
    dragStartX = ev.clientX;
    dragStartY = ev.clientY;
    dragMoved = false;

    store.selectWidget(hit.widgetId);
    holoScene.triggerTapFeedback(hit.widgetId);
    soundFx.play('tap');
    haptic(14);
    overlayEl.setPointerCapture?.(ev.pointerId);

    if (hit.isResizeHandle) {
      const center = holoScene.getWidgetScreenCenter(hit.widgetId, activeCam);
      resizeRefRadius = center
        ? Math.max(22, Math.hypot(ev.clientX - center.x, ev.clientY - center.y))
        : 60;
      dragMode = 'corner';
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
    showToast(`Tapped: ${w.label}`, 1100);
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
    } else if (dragMode === 'move' && dragMoved && activeWidgetId) {
      const w = store.getState().widgets.find((item) => item.id === activeWidgetId);
      if (w) showToast(`Moved: ${w.label}`, 1000);
    }

    dragMode = 'none';
    activeWidgetId = null;
    activePointerId = null;
    dragMoved = false;
    updateSelectionBar();
    if (dockOpen && !isInteractingWithInput()) renderDock();
  };
  overlayEl.addEventListener('pointerup', endPointer);
  overlayEl.addEventListener('pointercancel', endPointer);

  const unsubStore = store.subscribe((st) => {
    applyStyleCssVars(st.styleId);
    holoScene.syncState(st);
    updateSelectionBar();
    if (dockOpen && dragMode === 'none' && !isInteractingWithInput()) {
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
        scanFillEl.style.width = `${phase === 'ready' ? 100 : 28 + Math.round(18 * Math.sin(elapsedSec * 2.5))}%`;

        if (phase !== lastPhase) {
          lastPhase = phase;
          scannerEl.classList.toggle('ready', phase === 'ready');
          scanLineEl.hidden = phase !== 'scanning';

          if (phase === 'ready') {
            statusDot.className = 'status-dot expanded';
            statusTxt.textContent = 'READY TO LOCK';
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

        const telemetry = holoScene.update(dt, elapsedSec, {
          trackingState: tracking.state,
          visibleTags: 0,
          confidence: tracking.confidence,
          cameraDistanceM: tracking.cameraDistanceM,
          peerStatus: sync.getStatus(),
        });
        liveFps = telemetry.fps;
      }
    }

    renderer.render(holoScene.scene, camera);
  });

  return {
    dispose() {
      disposed = true;
      if (toastTimer) clearTimeout(toastTimer);
      renderer.setAnimationLoop(null);
      window.removeEventListener('resize', resize);
      unsubStore();
      unsubReanchor();
      xrProvider?.stop();
      holoScene.dispose();
      renderer.dispose();
    },
  };
}
