import './ui/styles.css';
import { HoloStore } from './core/store';
import { SyncTransport } from './core/sync';
import type { StylePresetId } from './core/types';
import { mountBaseMode, type ModeController } from './ui/baseMode';
import { ICONS, renderStyleChips, syncUiTheme } from './ui/controlsHelper';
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
              <span class="home-eyebrow">smARt-e // Aincrad OS</span>
              <h1 class="home-title">HoloDeck</h1>
              <p class="home-subtitle">
                Sword Art Online-themed WebAR hub with a fixed central Orb, orbiting Yui AI companion (.vrm / .glb ready), and seamless hand gestures.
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
              <p>WebXR ARCore table lock with rear-camera hand glove, Yui companion, and palm/fist/pinch gestures.</p>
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
              <p>Orbit the live desk in 3D, swap themes, drop in a VRoid Studio .vrm Yui, and test gestures.</p>
              <span class="mode-card-cta">Open Sandbox ${ICONS.arrowRight}</span>
            </button>
          </section>

          <footer class="home-footer">
            <div class="style-strip" aria-label="Theme preview">
              ${renderStyleChips(st.styleId)}
            </div>
            <div class="home-join">
              <button class="hud-btn small" id="btn-launch-yui">Yui VRM Stage</button>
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
    appEl.querySelector('#btn-launch-yui')?.addEventListener('click', () => navigate('#yui'));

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

let generation = 0;
async function renderRoute(): Promise<void> {
  const request = ++generation;
  currentMode?.dispose();
  currentMode = null;

  const params = new URLSearchParams(location.search);
  const room = params.get('room') || undefined;
  const hash = (location.hash || '#home').toLowerCase();

  if (hash.startsWith('#base')) {
    currentMode = mountBaseMode(appEl, store, sync, navigate);
  } else if (hash.startsWith('#view')) {
    appEl.textContent = 'Loading…';
    const { mountViewerMode } = await import('./ui/viewerMode');
    if (request !== generation) return;
    currentMode = mountViewerMode(appEl, store, sync, navigate, room);
  } else if (hash.startsWith('#sim')) {
    appEl.textContent = 'Loading…';
    const { mountSimulatorMode } = await import('./ui/simulatorMode');
    if (request !== generation) return;
    currentMode = mountSimulatorMode(appEl, store, sync, navigate);
  } else if (hash.startsWith('#yui')) {
    appEl.textContent = 'Loading…';
    const { mountYuiPreviewMode } = await import('./ui/yuiPreviewMode');
    if (request !== generation) return;
    currentMode = mountYuiPreviewMode(appEl, navigate);
  } else {
    currentMode = mountHomeMode();
  }
}

function navigateToRoute() {
  const request = generation + 1;
  void renderRoute().catch((error) => {
    if (request !== generation) return;
    console.error(error);
    appEl.innerHTML = '<a href="#home">Could not open the stage. Return home</a>';
  });
}
window.addEventListener('hashchange', navigateToRoute);
navigateToRoute();
