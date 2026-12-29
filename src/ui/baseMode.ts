import { soundFx } from '../core/soundFx';
import type { HoloStore } from '../core/store';
import type { SyncTransport } from '../core/sync';
import type { SyncStatus } from '../core/types';
import { applyStyleCssVars, STYLE_PRESETS } from '../render/styles';
import { drawEmitterPad } from '../tracking/boardConfig';
import {
  bindCommonControlEvents,
  escapeHtml,
  renderDeckControls,
  renderStyleChips,
  renderWidgetButtons,
} from './controlsHelper';

export interface ModeController {
  dispose(): void;
}

export function mountBaseMode(
  root: HTMLElement,
  store: HoloStore,
  sync: SyncTransport,
  onNavigate: (hash: string) => void,
): ModeController {
  root.innerHTML = `
    <div class="base-stage" id="base-stage">
      <canvas class="base-canvas" id="base-emitter-canvas"></canvas>
      <button class="hud-btn primary base-pill-toggle" id="btn-base-controls">
        Controls · <span class="mono" id="base-room-pill">----</span>
      </button>
      <div class="base-drawer" id="base-drawer" hidden></div>
    </div>
  `;

  const canvas = root.querySelector<HTMLCanvasElement>('#base-emitter-canvas')!;
  const ctx = canvas.getContext('2d')!;
  const toggleBtn = root.querySelector<HTMLButtonElement>('#btn-base-controls')!;
  const drawer = root.querySelector<HTMLDivElement>('#base-drawer')!;
  const roomPill = root.querySelector<HTMLSpanElement>('#base-room-pill')!;

  let drawerOpen = false;
  let disposed = false;
  let roomCode = '';
  let qrSvg = '';
  let syncStatus: SyncStatus = sync.getStatus();
  let wakeLock: { release: () => Promise<void> } | null = null;
  let rafId = 0;

  // Keep Base Phone screen awake during hologram sessions and re-acquire when returning to tab.
  const requestWakeLock = async () => {
    if (disposed || document.visibilityState !== 'visible') return;
    const nav = navigator as Navigator & {
      wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
    };
    if (nav.wakeLock?.request) {
      try {
        wakeLock = await nav.wakeLock.request('screen');
      } catch {
        // Not all contexts grant wake lock.
      }
    }
  };
  const onVisibilityChange = () => {
    if (document.visibilityState === 'visible') {
      void requestWakeLock();
    }
  };
  document.addEventListener('visibilitychange', onVisibilityChange);
  void requestWakeLock();

  const updateRoom = async () => {
    const hostedCode = await sync.hostRoom();
    if (disposed) return;
    roomCode = hostedCode;
    roomPill.textContent = roomCode;
    const joinUrl = `${location.origin}${location.pathname}?room=${encodeURIComponent(roomCode)}#view`;
    try {
      const QRCode = await import('qrcode');
      const svg = await QRCode.toString(joinUrl, {
        type: 'svg',
        margin: 0,
        color: { dark: '#050911', light: '#f0f4f8' },
      });
      if (disposed) return;
      qrSvg = svg;
    } catch {
      qrSvg = '';
    }
    if (drawerOpen && !disposed) renderDrawer();
  };
  void updateRoom();

  const resize = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, canvas.clientWidth || window.innerWidth);
    const h = Math.max(1, canvas.clientHeight || window.innerHeight);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    const aspect = h / w;
    const clampedAspect = Math.max(0.4, Math.min(2.6, aspect));
    if (Math.abs(clampedAspect - store.getState().baseScreenAspect) > 0.03) {
      store.setBaseDimensions(store.getState().baseScreenWidthM, clampedAspect);
    }
  };
  resize();
  window.addEventListener('resize', resize);

  const isInteractingWithInput = () => {
    const el = document.activeElement as HTMLInputElement | HTMLTextAreaElement | null;
    if (!el || !drawer.contains(el)) return false;
    return el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && el.type === 'range') || (el.tagName === 'INPUT' && el.type === 'text');
  };

  const renderDrawer = () => {
    const st = store.getState();
    const noteWidget = st.widgets.find((w) => w.type === 'note');
    const joinUrl = `${location.origin}${location.pathname}?room=${encodeURIComponent(roomCode)}#view`;

    drawer.innerHTML = `
      <div class="dock-header">
        <span class="dock-title">Base Emitter · Dock</span>
        <div style="display:flex;gap:6px">
          <button class="hud-btn small" id="btn-base-home">Home</button>
          <button class="hud-btn small" id="btn-base-close">Hide</button>
        </div>
      </div>

      <div class="qr-box">
        <div class="qr-preview">${qrSvg || '<span class="mono" style="color:#000;font-size:10px">QR</span>'}</div>
        <div style="display:flex;flex-direction:column;gap:2px;min-width:0">
          <span class="mono" style="font-size:10px;color:var(--text-muted)">VIEWER PAIR CODE</span>
          <span class="room-code-big">${escapeHtml(roomCode || '----')}</span>
          <span class="mono" id="base-sync-status" style="font-size:10px;color:var(--holo-secondary)">${escapeHtml(syncStatus.toUpperCase())}</span>
          <a href="${escapeHtml(joinUrl)}" target="_blank" rel="noopener" class="mono" style="font-size:10px;color:var(--holo-primary)">Open Viewer Tab ↗</a>
        </div>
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
        <div class="section-label"><span>Add Widget to Table</span></div>
        <div class="btn-grid-3">${renderWidgetButtons()}</div>
      </div>

      ${
        noteWidget
          ? `<div class="dock-section">
              <div class="section-label"><span>Live Floating Note</span></div>
              <textarea class="hud-textarea" id="base-note-input" rows="2">${escapeHtml(
                String(noteWidget.config?.text ?? ''),
              )}</textarea>
            </div>`
          : ''
      }

      <div class="dock-section">
        <div class="section-label">
          <span>Table Expansion</span>
          <span class="mono" data-readout="table-scale">${st.tableScale.toFixed(2)}×</span>
        </div>
        <input class="hud-range" id="input-table-scale" type="range" min="0.55" max="1.8" step="0.05" value="${st.tableScale}" />
        <div class="section-label">
          <span>Base Screen Width</span>
          <span class="mono" data-readout="screen-mm">${Math.round(st.baseScreenWidthM * 1000)} mm</span>
        </div>
        <input class="hud-range" id="input-screen-mm" type="range" min="50" max="140" step="1" value="${Math.round(
          st.baseScreenWidthM * 1000,
        )}" />
        <div class="btn-grid-3">
          <button class="hud-btn small" data-mm="61">61mm</button>
          <button class="hud-btn small" data-mm="68">68mm</button>
          <button class="hud-btn small" data-mm="75">75mm</button>
        </div>
      </div>

      <div class="dock-section">
        <div class="btn-grid">
          <button class="hud-btn small" id="btn-base-reanchor">Re-anchor</button>
          <button class="hud-btn small" id="btn-reset-layout">Reset Layout</button>
        </div>
        <div class="mono" style="font-size:10px;color:var(--text-muted);line-height:1.35">
          TIP: Set screen brightness to ~60–70% and keep this panel hidden while locking the camera onto the 4 corner markers.
        </div>
      </div>
    `;

    bindCommonControlEvents(drawer, store);

    drawer.querySelector<HTMLButtonElement>('#btn-base-close')?.addEventListener('click', () => {
      drawerOpen = false;
      drawer.hidden = true;
    });
    drawer.querySelector<HTMLButtonElement>('#btn-base-home')?.addEventListener('click', () => {
      onNavigate('#home');
    });
    drawer.querySelector<HTMLButtonElement>('#btn-base-reanchor')?.addEventListener('click', () => {
      store.requestReanchor();
    });

    const noteInput = drawer.querySelector<HTMLTextAreaElement>('#base-note-input');
    noteInput?.addEventListener('input', () => {
      if (!noteWidget) return;
      store.upsertWidget({
        ...noteWidget,
        config: { ...noteWidget.config, text: noteInput.value },
      });
    });

    const mmSlider = drawer.querySelector<HTMLInputElement>('#input-screen-mm');
    mmSlider?.addEventListener('input', () => {
      const mm = Number(mmSlider.value);
      const label = drawer.querySelector<HTMLElement>('[data-readout="screen-mm"]');
      if (label) label.textContent = `${mm} mm`;
      store.setBaseDimensions(mm / 1000, store.getState().baseScreenAspect);
    });
    drawer.querySelectorAll<HTMLButtonElement>('[data-mm]').forEach((b) => {
      b.addEventListener('click', () => {
        store.setBaseDimensions(Number(b.dataset.mm) / 1000, store.getState().baseScreenAspect);
      });
    });
  };

  toggleBtn.addEventListener('click', () => {
    soundFx.play('tick');
    drawerOpen = !drawerOpen;
    drawer.hidden = !drawerOpen;
    if (drawerOpen) renderDrawer();
  });

  // Touch swipe controller on emitter pad when drawer is closed:
  // Swipe L/R flicks deck card, swipe UP deploys to table, swipe DOWN recalls to deck, double-tap toggles power.
  let touchStartX = 0;
  let touchStartY = 0;
  let lastTapMs = 0;
  canvas.addEventListener('pointerdown', (ev) => {
    if (drawerOpen) return;
    touchStartX = ev.clientX;
    touchStartY = ev.clientY;
  });
  canvas.addEventListener('pointerup', (ev) => {
    if (drawerOpen) return;
    const dx = ev.clientX - touchStartX;
    const dy = ev.clientY - touchStartY;
    if (Math.hypot(dx, dy) > 48) {
      if (Math.abs(dx) > Math.abs(dy)) {
        soundFx.play('flick');
        if (store.getState().layoutMode !== 'deck') store.setLayoutMode('deck');
        store.cycleDeck(dx < 0 ? 1 : -1);
      } else if (dy < 0) {
        soundFx.play('deploy');
        store.setLayoutMode('table');
      } else {
        soundFx.play('recall');
        store.setLayoutMode('deck');
      }
      return;
    }
    const now = performance.now();
    if (now - lastTapMs < 320) {
      const nextPow = !store.getState().powered;
      soundFx.play(nextPow ? 'boot' : 'shutdown');
      store.setPowered(nextPow);
      lastTapMs = 0;
    } else {
      lastTapMs = now;
    }
  });

  const unsubStore = store.subscribe((st) => {
    applyStyleCssVars(st.styleId);
    if (drawerOpen && !isInteractingWithInput()) {
      renderDrawer();
    }
  });

  const startMs = performance.now();
  const loop = (now: number) => {
    if (disposed) return;
    const t = (now - startMs) / 1000;
    const st = store.getState();
    const style = STYLE_PRESETS[st.styleId] ?? STYLE_PRESETS['bpad-glass'];
    drawEmitterPad(ctx, canvas.width, canvas.height, style.primaryHex, style.secondaryHex, t, st.powered);
    const nextStatus = sync.getStatus();
    if (nextStatus !== syncStatus) {
      syncStatus = nextStatus;
      const badge = drawer.querySelector<HTMLElement>('#base-sync-status');
      if (badge) badge.textContent = syncStatus.toUpperCase();
    }
    rafId = requestAnimationFrame(loop);
  };
  rafId = requestAnimationFrame(loop);

  return {
    dispose() {
      disposed = true;
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      unsubStore();
      wakeLock?.release().catch(() => undefined);
    },
  };
}
