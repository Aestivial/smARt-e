import * as THREE from 'three';
import type { HoloStore } from '../core/store';
import type { SyncTransport } from '../core/sync';
import { applyStyleCssVars } from '../render/styles';
import { HoloScene } from '../render/holoScene';
import { FiducialGyroProvider } from '../tracking/fiducialGyroProvider';
import { isWebXrArSupported, WebXrHybridProvider } from '../tracking/webxrHybridProvider';
import type { ModeController } from './baseMode';
import {
  bindCommonControlEvents,
  escapeHtml,
  renderSelectedWidgetEditor,
  renderStyleChips,
  renderWidgetButtons,
} from './controlsHelper';

export function mountViewerMode(
  root: HTMLElement,
  store: HoloStore,
  sync: SyncTransport,
  onNavigate: (hash: string) => void,
  initialRoom?: string,
): ModeController {
  // Note: hintEl and dockEl live INSIDE #viewer-overlay so Android WebXR dom-overlay keeps all HUD controls visible!
  root.innerHTML = `
    <div class="viewport-stage" id="viewer-stage">
      <video class="camera-video" id="viewer-video" playsinline muted autoplay></video>
      <canvas class="webgl-canvas" id="viewer-canvas"></canvas>

      <div class="hud-overlay" id="viewer-overlay">
        <div class="top-bar">
          <div class="status-group">
            <span class="status-dot searching" id="viewer-dot"></span>
            <span id="viewer-status">STARTING CAMERA</span>
            <span style="opacity:0.45">|</span>
            <span id="viewer-fps">-- FPS</span>
            <span style="opacity:0.45">|</span>
            <span id="viewer-tags">0/4 TAGS</span>
          </div>
          <div class="top-actions">
            <button class="hud-btn small" id="btn-viewer-motion" hidden>Motion</button>
            <button class="hud-btn small primary" id="btn-viewer-webxr" hidden>Table SLAM</button>
            <button class="hud-btn small" id="btn-viewer-reanchor">Re-anchor</button>
            <button class="hud-btn small" id="btn-viewer-home">Home</button>
          </div>
        </div>

        <div class="hint-banner" id="viewer-hint">Point camera at Base Phone emitter pad to lock hologram anchor.</div>
        <div class="dock-panel collapsed" id="viewer-dock"></div>
      </div>
    </div>
  `;

  const videoEl = root.querySelector<HTMLVideoElement>('#viewer-video')!;
  const canvasEl = root.querySelector<HTMLCanvasElement>('#viewer-canvas')!;
  const overlayEl = root.querySelector<HTMLDivElement>('#viewer-overlay')!;
  const statusDot = root.querySelector<HTMLSpanElement>('#viewer-dot')!;
  const statusTxt = root.querySelector<HTMLSpanElement>('#viewer-status')!;
  const fpsTxt = root.querySelector<HTMLSpanElement>('#viewer-fps')!;
  const tagsTxt = root.querySelector<HTMLSpanElement>('#viewer-tags')!;
  const hintEl = root.querySelector<HTMLDivElement>('#viewer-hint')!;
  const dockEl = root.querySelector<HTMLDivElement>('#viewer-dock')!;
  const motionBtn = root.querySelector<HTMLButtonElement>('#btn-viewer-motion')!;
  const webxrBtn = root.querySelector<HTMLButtonElement>('#btn-viewer-webxr')!;

  const renderer = new THREE.WebGLRenderer({
    canvas: canvasEl,
    alpha: true,
    antialias: true,
    powerPreference: 'high-performance',
  });
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const camera = new THREE.PerspectiveCamera(58, window.innerWidth / Math.max(1, window.innerHeight), 0.02, 20);
  const holoScene = new HoloScene(renderer, 1.5);
  holoScene.syncState(store.getState());
  holoScene.setTableVisible(false);

  let dockOpen = false;
  let activeProvider: FiducialGyroProvider | WebXrHybridProvider | null = null;
  let useWebXr = false;
  let disposed = false;
  let lastTimeMs = performance.now();
  const startMs = lastTimeMs;
  let hasError = false;
  let roomInputVal = initialRoom || '';

  if (initialRoom) {
    void sync.joinRoom(initialRoom);
  }

  void isWebXrArSupported().then((supported) => {
    if (!disposed && supported) {
      webxrBtn.hidden = false;
    }
  });

  const devOri = DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> };
  if (typeof devOri?.requestPermission === 'function') {
    motionBtn.hidden = false;
  }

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
    if (!dockOpen) {
      dockEl.classList.add('collapsed');
      dockEl.innerHTML = `<button class="hud-btn primary small" id="btn-viewer-dock-open">HUD Controls</button>`;
      dockEl.querySelector('#btn-viewer-dock-open')?.addEventListener('click', () => {
        dockOpen = true;
        renderDock();
      });
      return;
    }

    dockEl.classList.remove('collapsed');
    const selected = st.widgets.find((w) => w.id === st.selectedWidgetId);
    dockEl.innerHTML = `
      <div class="dock-header">
        <span class="dock-title">Viewer Controls</span>
        <button class="hud-btn small" id="btn-viewer-dock-close">Hide</button>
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
        <div class="section-label">
          <span>Pair Base Phone</span>
          <span class="mono">${escapeHtml(sync.getStatus().toUpperCase())}</span>
        </div>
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
  renderDock();

  const startFiducial = async () => {
    activeProvider?.stop();
    useWebXr = false;
    videoEl.hidden = false;
    webxrBtn.classList.remove('active');
    const st = store.getState();
    const provider = new FiducialGyroProvider({
      videoEl,
      baseScreenWidthM: st.baseScreenWidthM,
      baseScreenAspect: st.baseScreenAspect,
      fovDeg: 58,
    });
    activeProvider = provider;
    try {
      await provider.start();
      if (disposed) {
        provider.stop();
        return;
      }
      hasError = false;
      hintEl.textContent = 'Point camera at Base Phone emitter pad to lock hologram anchor.';
    } catch (err) {
      if (disposed) return;
      hasError = true;
      const msg = err instanceof Error ? err.message : 'Camera permission denied';
      statusTxt.textContent = 'CAMERA BLOCKED';
      hintEl.textContent = `Camera unavailable (${msg}). Use HTTPS on mobile or open #sim desktop sandbox.`;
    }
  };

  const startWebXr = async () => {
    activeProvider?.stop();
    useWebXr = true;
    videoEl.hidden = true;
    const provider = new WebXrHybridProvider({
      renderer,
      scene: holoScene.scene,
      overlayRoot: overlayEl,
      onSessionEnd: () => {
        if (!disposed && useWebXr) {
          void startFiducial();
        }
      },
    });
    activeProvider = provider;
    try {
      await provider.start();
      if (disposed) {
        provider.stop();
        return;
      }
      webxrBtn.classList.add('active');
      hintEl.textContent = 'Aim the glowing reticle at your table beside the Base Phone and tap to lock.';
      holoScene.setTableVisible(true);
    } catch {
      if (disposed) return;
      webxrBtn.classList.remove('active');
      hintEl.textContent = 'WebXR session failed — falling back to universal marker tracker.';
      await startFiducial();
    }
  };

  void startFiducial();

  motionBtn.addEventListener('click', () => {
    if (activeProvider instanceof FiducialGyroProvider) {
      void activeProvider.requestMotionPermission().then((ok) => {
        if (ok && !disposed) motionBtn.hidden = true;
      });
    }
  });

  webxrBtn.addEventListener('click', () => {
    if (useWebXr) {
      void startFiducial();
    } else {
      void startWebXr();
    }
  });

  root.querySelector('#btn-viewer-reanchor')?.addEventListener('click', () => {
    activeProvider?.reanchor();
    hintEl.hidden = false;
    hintEl.textContent = useWebXr
      ? 'Aim reticle at the table surface next to the Base Phone and tap to re-lock.'
      : 'Point camera at the Base Phone corner markers to re-lock.';
  });

  root.querySelector('#btn-viewer-home')?.addEventListener('click', () => {
    onNavigate('#home');
  });

  canvasEl.addEventListener('pointerdown', (ev) => {
    const picked = holoScene.pickWidgetAt(ev.clientX, ev.clientY, camera);
    if (picked) {
      store.selectWidget(picked);
      if (!dockOpen) {
        dockOpen = true;
        renderDock();
      }
    }
  });

  const unsubStore = store.subscribe((st) => {
    applyStyleCssVars(st.styleId);
    holoScene.syncState(st);
    activeProvider?.setBoardDimensions(st.baseScreenWidthM, st.baseScreenAspect);
    if (dockOpen && !isInteractingWithInput()) {
      renderDock();
    }
  });

  const unsubReanchor = store.onReanchor(() => {
    activeProvider?.reanchor();
  });

  renderer.setAnimationLoop((nowMs: number, xrFrame?: XRFrame) => {
    if (disposed) return;
    const dt = Math.min(0.05, Math.max(0.001, (nowMs - lastTimeMs) / 1000));
    lastTimeMs = nowMs;
    const elapsedSec = (nowMs - startMs) / 1000;

    if (useWebXr && activeProvider instanceof WebXrHybridProvider) {
      activeProvider.setCurrentXRFrame(xrFrame);
    }

    const tracking = activeProvider?.update(nowMs);
    if (tracking && !hasError) {
      const showTable =
        tracking.state === 'ANCHOR_LOCKED' ||
        tracking.state === 'WORLD_EXPANDED' ||
        tracking.state === 'INERTIAL_FALLBACK';
      holoScene.setTableVisible(showTable);
      holoScene.applyTableMatrix(tracking.tableMatrix);

      if (tracking.state === 'ANCHOR_LOCKED') {
        statusDot.className = 'status-dot locked';
        statusTxt.textContent = useWebXr ? 'TAP TO LOCK' : 'ANCHOR LOCKED';
        hintEl.hidden = !useWebXr;
      } else if (tracking.state === 'WORLD_EXPANDED') {
        statusDot.className = 'status-dot expanded';
        statusTxt.textContent = 'WORLD EXPANDED';
        hintEl.hidden = true;
      } else if (tracking.state === 'INERTIAL_FALLBACK') {
        statusDot.className = 'status-dot fallback';
        statusTxt.textContent = 'GYRO HOLD';
        hintEl.hidden = false;
        hintEl.textContent = 'Base Phone out of view — gyro hold active. Pan back to recalibrate.';
      } else {
        statusDot.className = 'status-dot searching';
        statusTxt.textContent = 'SEARCHING ANCHOR';
        hintEl.hidden = false;
      }

      const telemetry = holoScene.update(dt, elapsedSec, {
        trackingState: tracking.state,
        visibleTags: tracking.visibleTags,
        confidence: tracking.confidence,
        cameraDistanceM: tracking.cameraDistanceM,
        peerStatus: sync.getStatus(),
      });
      fpsTxt.textContent = `${telemetry.fps} FPS`;
      tagsTxt.textContent = `${tracking.visibleTags}/4 TAGS`;
    }

    renderer.render(holoScene.scene, camera);
  });

  return {
    dispose() {
      disposed = true;
      renderer.setAnimationLoop(null);
      window.removeEventListener('resize', resize);
      unsubStore();
      unsubReanchor();
      activeProvider?.stop();
      holoScene.dispose();
      renderer.dispose();
    },
  };
}
