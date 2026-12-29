import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { HoloStore } from '../core/store';
import type { SyncTransport } from '../core/sync';
import { applyStyleCssVars, STYLE_PRESETS } from '../render/styles';
import { HoloScene } from '../render/holoScene';
import { drawEmitterPad } from '../tracking/boardConfig';
import { SimulatorProvider } from '../tracking/simulatorProvider';
import type { ModeController } from './baseMode';
import {
  bindCommonControlEvents,
  escapeHtml,
  renderSelectedWidgetEditor,
  renderStyleChips,
  renderWidgetButtons,
} from './controlsHelper';

/**
 * Full 3D desktop tabletop sandbox displaying the live animated Base Phone emitter slab
 * (with exact 4-corner ArUco tags) on a matte desk, letting users inspect, orbit, style-switch,
 * add/nudge widgets, and test two-tab #base <-> #sim sync before touching physical phones.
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

      <div class="hud-overlay">
        <div class="top-bar">
          <div class="status-group">
            <span class="status-dot locked" id="sim-dot"></span>
            <span id="sim-status">ANCHOR LOCKED</span>
            <span style="opacity:0.45">|</span>
            <span id="sim-fps">60 FPS</span>
            <span style="opacity:0.45">|</span>
            <span id="sim-tags">4/4 TAGS</span>
            <span style="opacity:0.45">|</span>
            <span id="sim-link">SYNC</span>
          </div>
          <div class="top-actions">
            <button class="hud-btn small" id="btn-sim-occlude">Simulate Walk-Away</button>
            <button class="hud-btn small" id="btn-sim-open-base">Open Base Tab ↗</button>
            <button class="hud-btn small" id="btn-sim-home">Home</button>
          </div>
        </div>
      </div>

      <div class="sim-badge-row">
        <div class="sim-badge">DRAG: Orbit 360° · SCROLL: Zoom · CLICK HOLOGRAM: Select & Edit</div>
      </div>

      <div class="dock-panel" id="sim-dock"></div>
    </div>
  `;

  const canvasEl = root.querySelector<HTMLCanvasElement>('#sim-canvas')!;
  const statusDot = root.querySelector<HTMLSpanElement>('#sim-dot')!;
  const statusTxt = root.querySelector<HTMLSpanElement>('#sim-status')!;
  const fpsTxt = root.querySelector<HTMLSpanElement>('#sim-fps')!;
  const tagsTxt = root.querySelector<HTMLSpanElement>('#sim-tags')!;
  const linkTxt = root.querySelector<HTMLSpanElement>('#sim-link')!;
  const occludeBtn = root.querySelector<HTMLButtonElement>('#btn-sim-occlude')!;
  const dockEl = root.querySelector<HTMLDivElement>('#sim-dock')!;

  const renderer = new THREE.WebGLRenderer({
    canvas: canvasEl,
    antialias: true,
    powerPreference: 'high-performance',
  });
  renderer.setClearColor(0x03070e, 1);
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const camera = new THREE.PerspectiveCamera(44, window.innerWidth / Math.max(1, window.innerHeight), 0.02, 20);
  camera.position.set(0.38, 0.48, 1.06);

  const controls = new OrbitControls(camera, canvasEl);
  controls.enableDamping = true;
  controls.dampingFactor = 0.07;
  controls.target.set(0.18, 0.1, -0.02);
  controls.minDistance = 0.24;
  controls.maxDistance = 2.6;
  controls.maxPolarAngle = Math.PI * 0.49;

  const holoScene = new HoloScene(renderer, 1.75);
  holoScene.syncState(store.getState());
  const simProvider = new SimulatorProvider(() => camera.position);
  void simProvider.start();

  // Virtual dark studio desk environment so the expanded hologram has clear spatial depth.
  const deskGroup = new THREE.Group();
  const deskGeo = new THREE.PlaneGeometry(3.2, 2.2);
  deskGeo.rotateX(-Math.PI / 2);
  const deskMat = new THREE.MeshStandardMaterial({
    color: 0x0b111b,
    roughness: 0.72,
    metalness: 0.18,
  });
  const deskMesh = new THREE.Mesh(deskGeo, deskMat);
  deskMesh.position.y = -0.009;
  deskGroup.add(deskMesh);

  // Subtle ambient & rim lighting strictly for the physical table & phone chassis.
  const initStyle = STYLE_PRESETS[store.getState().styleId] ?? STYLE_PRESETS.jarvis;
  const amb = new THREE.AmbientLight(0x90b8df, 0.85);
  const keyLight = new THREE.PointLight(initStyle.primaryHex, 0.9, 2.5);
  keyLight.position.set(0, 0.35, 0.15);
  const fillLight = new THREE.PointLight(initStyle.secondaryHex, 0.35, 2.2);
  fillLight.position.set(-0.4, 0.28, -0.35);
  deskGroup.add(amb, keyLight, fillLight);

  // Physical Base Phone slab resting flat at TableRoot origin (0, 0, 0).
  const phoneW = store.getState().baseScreenWidthM;
  const phoneH = phoneW * store.getState().baseScreenAspect;
  const bodyGeo = new THREE.BoxGeometry(phoneW + 0.006, 0.008, phoneH + 0.006);
  const bodyMat = new THREE.MeshStandardMaterial({
    color: 0x18212e,
    metalness: 0.85,
    roughness: 0.28,
  });
  const phoneBody = new THREE.Mesh(bodyGeo, bodyMat);
  phoneBody.position.y = -0.0045;
  deskGroup.add(phoneBody);

  // Live animated Base Phone screen displaying the exact 4-corner ArUco emitter canvas.
  const padCanvas = document.createElement('canvas');
  padCanvas.width = 256;
  padCanvas.height = Math.round(256 * store.getState().baseScreenAspect);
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

  let dockOpen = true;
  let anchorVisible = true;
  let lastPadDrawMs = 0;
  let disposed = false;
  let lastTimeMs = performance.now();
  const startMs = lastTimeMs;
  let rafId = 0;

  const resize = () => {
    const w = window.innerWidth;
    const h = Math.max(1, window.innerHeight);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  resize();
  window.addEventListener('resize', resize);

  const renderDock = () => {
    const st = store.getState();
    if (!dockOpen) {
      dockEl.classList.add('collapsed');
      dockEl.innerHTML = `<button class="hud-btn primary small" id="btn-sim-dock-open">HUD Dock</button>`;
      dockEl.querySelector('#btn-sim-dock-open')?.addEventListener('click', () => {
        dockOpen = true;
        renderDock();
      });
      return;
    }

    dockEl.classList.remove('collapsed');
    const selected = st.widgets.find((w) => w.id === st.selectedWidgetId);

    dockEl.innerHTML = `
      <div class="dock-header">
        <span class="dock-title">HoloDeck Workbench</span>
        <button class="hud-btn small" id="btn-sim-dock-close">Hide</button>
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
        <div class="section-label">
          <span>Active Widgets</span>
          <span class="mono">${st.widgets.length}</span>
        </div>
        <div class="widget-list">
          ${st.widgets
            .map(
              (w) => `
            <button class="widget-row ${st.selectedWidgetId === w.id ? 'selected' : ''}" data-select-widget="${escapeHtml(w.id)}">
              <span>${escapeHtml(w.label)}</span>
              <span class="mono" style="font-size:10px;opacity:0.65">${escapeHtml(w.type)}</span>
            </button>`,
            )
            .join('')}
        </div>
      </div>

      <div class="dock-section">
        <div class="section-label"><span>Inspector</span></div>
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
          <button class="hud-btn small" id="btn-reset-layout">Reset Layout</button>
        </div>
      </div>
    `;

    bindCommonControlEvents(dockEl, store);
    dockEl.querySelector('#btn-sim-dock-close')?.addEventListener('click', () => {
      dockOpen = false;
      renderDock();
    });
  };
  renderDock();

  occludeBtn.addEventListener('click', () => {
    anchorVisible = !anchorVisible;
    simProvider.setAnchorVisible(anchorVisible);
    phoneBody.visible = anchorVisible;
    phoneScreen.visible = anchorVisible;
    occludeBtn.textContent = anchorVisible ? 'Simulate Walk-Away' : 'Restore Base Phone';
    occludeBtn.classList.toggle('active', !anchorVisible);
  });

  root.querySelector('#btn-sim-open-base')?.addEventListener('click', () => {
    window.open(`${location.origin}${location.pathname}#base`, '_blank', 'noopener');
  });

  root.querySelector('#btn-sim-home')?.addEventListener('click', () => {
    onNavigate('#home');
  });

  let downX = 0;
  let downY = 0;
  canvasEl.addEventListener('pointerdown', (ev) => {
    downX = ev.clientX;
    downY = ev.clientY;
  });
  canvasEl.addEventListener('pointerup', (ev) => {
    if (Math.hypot(ev.clientX - downX, ev.clientY - downY) > 6) return;
    const picked = holoScene.pickWidgetAt(ev.clientX, ev.clientY, camera);
    store.selectWidget(picked);
  });

  const unsubStore = store.subscribe((st) => {
    const style = applyStyleCssVars(st.styleId);
    keyLight.color.set(style.primaryHex);
    fillLight.color.set(style.secondaryHex);
    holoScene.syncState(st);
    if (document.activeElement?.tagName !== 'TEXTAREA' && document.activeElement?.tagName !== 'INPUT') {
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

    const style = STYLE_PRESETS[store.getState().styleId] ?? STYLE_PRESETS.jarvis;
    if (anchorVisible && nowMs - lastPadDrawMs > 66) {
      lastPadDrawMs = nowMs;
      drawEmitterPad(padCtx, padCanvas.width, padCanvas.height, style.primaryHex, style.secondaryHex, elapsedSec);
      padTex.needsUpdate = true;
    }

    const tracking = simProvider.update(nowMs);
    holoScene.applyTableMatrix(tracking.tableMatrix);

    const telemetry = holoScene.update(dt, elapsedSec, {
      trackingState: tracking.state,
      visibleTags: tracking.visibleTags,
      confidence: tracking.confidence,
      cameraDistanceM: tracking.cameraDistanceM,
      peerStatus: sync.getStatus(),
    });

    statusDot.className = `status-dot ${anchorVisible ? 'locked' : 'expanded'}`;
    statusTxt.textContent = anchorVisible ? 'ANCHOR LOCKED' : 'WORLD EXPANDED';
    fpsTxt.textContent = `${telemetry.fps} FPS`;
    tagsTxt.textContent = `${tracking.visibleTags}/4 TAGS`;
    linkTxt.textContent = sync.getStatus().toUpperCase();

    renderer.render(holoScene.scene, camera);
  };
  rafId = requestAnimationFrame(loop);

  return {
    dispose() {
      disposed = true;
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
      unsubStore();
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
