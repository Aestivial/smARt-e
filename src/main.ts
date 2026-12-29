import './ui/styles.css';
import { HoloStore } from './core/store';
import { SyncTransport } from './core/sync';
import type { StylePresetId } from './core/types';
import { mountBaseMode, type ModeController } from './ui/baseMode';
import { ICONS, renderStyleChips, syncUiTheme } from './ui/controlsHelper';
import { mountSimulatorMode } from './ui/simulatorMode';
import { mountViewerMode } from './ui/viewerMode';

const appEl = document.querySelector<HTMLDivElement>('#app')!;
const store = new HoloStore();
syncUiTheme(store.getState().styleId);

let currentMode: ModeController | null = null;
let suppressBroadcast = false;

const sync = new SyncTransport({
  onMessage(msg) {
    suppressBroadcast = true;
    store.dispatch(msg, true);
    suppressBroadcast = false;
  },
  onStatus(status) {
    if (status === 'connected' && sync.getRole() === 'host') {
      // Host (Base Phone) is authoritative on connect so viewer's stale localStorage cannot overwrite live layout.
      sync.send({ type: 'STATE_SNAPSHOT', payload: store.getState() });
    }
  },
});

store.subscribe((_state, originatingMsg) => {
  if (!suppressBroadcast && originatingMsg) {
    sync.send(originatingMsg);
  }
});

function navigate(hash: string): void {
  if (location.hash === hash) {
    renderRoute();
  } else {
    location.hash = hash;
  }
}

function mountHomeMode(): ModeController {
  const render = () => {
    const st = store.getState();
    appEl.innerHTML = `
      <main class="home-screen">
        <div class="home-shell">
          <header class="home-hero">
            <div class="home-emblem" aria-hidden="true">
              <svg viewBox="0 0 100 100" fill="none">
                <circle cx="50" cy="50" r="45" stroke="var(--holo-primary)" stroke-width="1.2" stroke-dasharray="10 7" opacity="0.65" />
                <circle cx="50" cy="50" r="33" stroke="var(--holo-secondary)" stroke-width="2.4" stroke-dasharray="16 9" opacity="0.88" />
                <circle cx="50" cy="50" r="19" stroke="var(--holo-primary)" stroke-width="1.8" />
                <circle cx="50" cy="50" r="5.5" fill="var(--holo-accent)" />
              </svg>
            </div>
            <div>
              <span class="home-eyebrow">smARt-e // Spatial OS</span>
              <h1 class="home-title">HoloDeck</h1>
              <p class="home-subtitle">
                Dual-phone WebAR workspace with real-time hand tracking, acoustic finger-snap Orb collapse, and low-latency table sync.
              </p>
            </div>
          </header>

          <section class="mode-grid" aria-label="Launch modes">
            <button class="mode-card" id="btn-launch-view">
              <div class="mode-card-head">
                <span class="mode-card-icon">${ICONS.ar}</span>
                <span class="mode-card-tag">Phone 01 · AR</span>
              </div>
              <h2>AR Viewer</h2>
              <p>WebXR ARCore table lock with direct touch, Orb collapse, and native Snap Mic control.</p>
              <span class="mode-card-cta">Launch AR ${ICONS.arrowRight}</span>
            </button>

            <button class="mode-card" id="btn-launch-base">
              <div class="mode-card-head">
                <span class="mode-card-icon">${ICONS.base}</span>
                <span class="mode-card-tag">Phone 02 · Pad</span>
              </div>
              <h2>Base Pad</h2>
              <p>Illuminated 4-corner emitter slab with QR pairing and a sleek live companion bar.</p>
              <span class="mode-card-cta">Open Emitter ${ICONS.arrowRight}</span>
            </button>

            <button class="mode-card" id="btn-launch-sim">
              <div class="mode-card-head">
                <span class="mode-card-icon">${ICONS.cube}</span>
                <span class="mode-card-tag">Desktop · 3D</span>
              </div>
              <h2>Workbench</h2>
              <p>Orbit the live desk in 3D, test themes, and run webcam Hand Tracking + Snap Mic.</p>
              <span class="mode-card-cta">Open Sandbox ${ICONS.arrowRight}</span>
            </button>
          </section>

          <footer class="home-footer">
            <div class="style-strip" aria-label="Theme preview">
              ${renderStyleChips(st.styleId)}
            </div>
            <div class="home-join">
              <input class="hud-input" id="input-home-room" maxlength="6" placeholder="ROOM" aria-label="Room pairing code" />
              <button class="hud-btn primary small" id="btn-home-join">Join AR</button>
            </div>
          </footer>
        </div>
      </main>
    `;

    appEl.querySelector('#btn-launch-view')?.addEventListener('click', () => navigate('#view'));
    appEl.querySelector('#btn-launch-base')?.addEventListener('click', () => navigate('#base'));
    appEl.querySelector('#btn-launch-sim')?.addEventListener('click', () => navigate('#sim'));

    appEl.querySelectorAll<HTMLButtonElement>('[data-style]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const styleId = btn.dataset.style as StylePresetId;
        if (styleId) {
          store.setStyle(styleId);
          syncUiTheme(styleId);
          render();
        }
      });
    });

    const roomInput = appEl.querySelector<HTMLInputElement>('#input-home-room');
    roomInput?.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        appEl.querySelector<HTMLButtonElement>('#btn-home-join')?.click();
      }
    });
    appEl.querySelector('#btn-home-join')?.addEventListener('click', () => {
      const code = (roomInput?.value || '').trim().toUpperCase();
      if (code) {
        location.href = `${location.pathname}?room=${encodeURIComponent(code)}#view`;
      } else {
        navigate('#view');
      }
    });
  };

  render();
  return { dispose() {} };
}

function renderRoute(): void {
  currentMode?.dispose();
  currentMode = null;

  const params = new URLSearchParams(location.search);
  const room = params.get('room') || undefined;
  const hash = (location.hash || '#home').toLowerCase();

  if (hash.startsWith('#base')) {
    currentMode = mountBaseMode(appEl, store, sync, navigate);
  } else if (hash.startsWith('#view')) {
    currentMode = mountViewerMode(appEl, store, sync, navigate, room);
  } else if (hash.startsWith('#sim')) {
    currentMode = mountSimulatorMode(appEl, store, sync, navigate);
  } else {
    currentMode = mountHomeMode();
  }
}

window.addEventListener('hashchange', renderRoute);
renderRoute();
