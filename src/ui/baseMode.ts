import { soundFx } from '../core/soundFx';
import type { HoloStore } from '../core/store';
import type { SyncTransport } from '../core/sync';
import type { SyncStatus } from '../core/types';
import { STYLE_PRESETS } from '../render/styles';
import { drawEmitterPad } from '../tracking/boardConfig';
import {
  bindControlCenterEvents,
  escapeHtml,
  ICONS,
  renderControlCenter,
  syncUiTheme,
  type SettingsTab,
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

      <nav class="pill-dock base-companion-bar" id="base-companion-bar" aria-label="Companion controls">
        <button class="hud-pill" id="btn-base-orb" title="Collapse or expand Orb">
          ${ICONS.orb}<span class="pill-label-hide-sm">Orb</span>
        </button>
        <button class="hud-pill" id="btn-base-power" title="Toggle emitter power">
          ${ICONS.power}<span class="pill-label-hide-sm">Power</span>
        </button>
        <button class="hud-pill" id="btn-base-deck" title="Toggle Deck or Table layout">
          ${ICONS.deck}<span class="pill-label-hide-sm">Deck</span>
        </button>
        <span class="pill-sep" aria-hidden="true"></span>
        <button class="hud-pill" id="btn-base-controls" aria-expanded="false">
          ${ICONS.settings}<span class="mono" id="base-room-pill">----</span>
        </button>
      </nav>

      <aside class="base-drawer" id="base-drawer" aria-label="Base companion settings" hidden></aside>
    </div>
  `;

  const canvas = root.querySelector<HTMLCanvasElement>('#base-emitter-canvas')!;
  const ctx = canvas.getContext('2d')!;
  const orbBtn = root.querySelector<HTMLButtonElement>('#btn-base-orb')!;
  const powerBtn = root.querySelector<HTMLButtonElement>('#btn-base-power')!;
  const deckBtn = root.querySelector<HTMLButtonElement>('#btn-base-deck')!;
  const toggleBtn = root.querySelector<HTMLButtonElement>('#btn-base-controls')!;
  const drawer = root.querySelector<HTMLDivElement>('#base-drawer')!;
  const roomPill = root.querySelector<HTMLSpanElement>('#base-room-pill')!;

  let drawerOpen = false;
  let activeTab: SettingsTab = 'scene';
  let disposed = false;
  let roomCode = '';
  let qrSvg = '';
  let syncStatus: SyncStatus = sync.getStatus();
  let lastOrbMode = store.getState().orbMode;
  let wakeLock: { release: () => Promise<void> } | null = null;
  let rafId = 0;

  syncUiTheme(store.getState().styleId);

  const syncCompanionBar = () => {
    const st = store.getState();
    orbBtn.classList.toggle('active-warn', !!st.orbMode);
    orbBtn.setAttribute('aria-pressed', String(!!st.orbMode));
    powerBtn.classList.toggle('active', st.powered);
    powerBtn.setAttribute('aria-pressed', String(st.powered));
    deckBtn.classList.toggle('active', st.layoutMode === 'deck');
    deckBtn.setAttribute('aria-pressed', String(st.layoutMode === 'deck'));
    toggleBtn.classList.toggle('active', drawerOpen);
    toggleBtn.setAttribute('aria-expanded', String(drawerOpen));
  };
  syncCompanionBar();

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
    const aspect = Math.max(0.4, Math.min(2.6, h / w));
    if (Math.abs(aspect - store.getState().baseScreenAspect) > 0.03) {
      store.setBaseDimensions(store.getState().baseScreenWidthM, aspect);
    }
  };
  resize();
  window.addEventListener('resize', resize);

  const isInteractingWithInput = () => {
    const el = document.activeElement as HTMLInputElement | HTMLTextAreaElement | null;
    if (!el || !drawer.contains(el)) return false;
    return (
      el.tagName === 'TEXTAREA' ||
      (el.tagName === 'INPUT' && el.type === 'range') ||
      (el.tagName === 'INPUT' && el.type === 'text')
    );
  };

  const renderDrawer = () => {
    drawer.hidden = !drawerOpen;
    syncCompanionBar();
    if (!drawerOpen) return;

    const st = store.getState();
    const joinUrl = `${location.origin}${location.pathname}?room=${encodeURIComponent(roomCode)}#view`;

    const pairSectionHtml = `
      <div class="qr-box">
        <div class="qr-preview">${qrSvg || '<span class="mono" style="color:#000;font-size:10px">QR</span>'}</div>
        <div style="display:flex;flex-direction:column;gap:2px;min-width:0">
          <span class="mono" style="font-size:10px;color:var(--text-muted)">PAIR CODE</span>
          <span class="room-code-big">${escapeHtml(roomCode || '----')}</span>
          <span class="mono" id="base-sync-status" style="font-size:10px;color:var(--holo-secondary)">${escapeHtml(
            syncStatus.toUpperCase(),
          )}</span>
          <a href="${escapeHtml(joinUrl)}" target="_blank" rel="noopener" class="mono" style="font-size:10px;color:var(--holo-primary)">Open Viewer ↗</a>
        </div>
      </div>
    `;

    const extraSystemActionsHtml = `
      <div class="btn-grid-2">
        <button class="hud-btn small" id="btn-base-reanchor">${ICONS.relock}<span>Re-anchor</span></button>
        <button class="hud-btn small" id="btn-base-open-view">Viewer Tab ↗</button>
      </div>
      <div class="base-tip">Keep brightness at ~60–70% and hide this panel while locking the AR camera onto the 4 corner markers.</div>
    `;

    drawer.innerHTML = renderControlCenter({
      title: 'Base Emitter',
      subtitle: `ROOM ${roomCode || '----'} · ${syncStatus.toUpperCase()}`,
      activeTab,
      state: st,
      syncStatus,
      pairSectionHtml,
      extraSystemActionsHtml,
      showBaseCalibration: true,
      showWidgetList: false,
    });

    bindControlCenterEvents(drawer, store, {
      onTabChange(tab) {
        activeTab = tab;
        renderDrawer();
      },
      onClose() {
        drawerOpen = false;
        renderDrawer();
      },
      onHome() {
        onNavigate('#home');
      },
    });

    drawer.querySelector<HTMLButtonElement>('#btn-base-reanchor')?.addEventListener('click', () => {
      soundFx.play('tick');
      store.requestReanchor();
    });

    drawer.querySelector<HTMLButtonElement>('#btn-base-open-view')?.addEventListener('click', () => {
      window.open(joinUrl, '_blank', 'noopener');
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
        soundFx.play('tick');
        store.setBaseDimensions(Number(b.dataset.mm) / 1000, store.getState().baseScreenAspect);
      });
    });
  };

  orbBtn.addEventListener('click', () => {
    store.toggleOrbMode();
  });

  powerBtn.addEventListener('click', () => {
    const next = !store.getState().powered;
    soundFx.play(next ? 'boot' : 'shutdown');
    store.setPowered(next);
  });

  deckBtn.addEventListener('click', () => {
    const next = store.getState().layoutMode === 'deck' ? 'table' : 'deck';
    soundFx.play(next === 'table' ? 'deploy' : 'recall');
    store.setLayoutMode(next);
  });

  toggleBtn.addEventListener('click', () => {
    soundFx.play('tick');
    drawerOpen = !drawerOpen;
    renderDrawer();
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
    syncUiTheme(st.styleId);
    if (st.orbMode !== lastOrbMode) {
      lastOrbMode = st.orbMode;
      soundFx.play(st.orbMode ? 'converge' : 'diverge');
    }
    syncCompanionBar();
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
