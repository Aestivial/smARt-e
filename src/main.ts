import './ui/styles.css';
import { HoloStore } from './core/store';
import { SyncTransport } from './core/sync';
import { applyStyleCssVars } from './render/styles';
import { mountBaseMode, type ModeController } from './ui/baseMode';
import { renderStyleChips } from './ui/controlsHelper';
import { mountSimulatorMode } from './ui/simulatorMode';
import { mountViewerMode } from './ui/viewerMode';

const appEl = document.querySelector<HTMLDivElement>('#app')!;
const store = new HoloStore();
applyStyleCssVars(store.getState().styleId);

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
      // Host (Base Phone) is authoritative on connect so viewer's stale localStorage cannot overwrite live layout/aspect.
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
                <circle cx="50" cy="50" r="44" stroke="var(--holo-primary)" stroke-width="1.5" stroke-dasharray="12 6" opacity="0.7" />
                <circle cx="50" cy="50" r="33" stroke="var(--holo-secondary)" stroke-width="3" stroke-dasharray="18 8" opacity="0.88" />
                <circle cx="50" cy="50" r="20" stroke="var(--holo-primary)" stroke-width="2" />
                <circle cx="50" cy="50" r="7" fill="var(--holo-accent)" />
              </svg>
            </div>
            <div>
              <h1 class="home-title">J.A.R.V.I.S. HOLODECK</h1>
              <p class="home-subtitle">
                Lightweight dual-phone WebAR workspace. Anchor a live Stark hologram onto your secondary phone screen,
                then expand it across your entire table in real time.
              </p>
            </div>
          </header>

          <section class="mode-grid" aria-label="Launch modes">
            <button class="mode-card" id="btn-launch-view">
              <span class="mode-card-tag">PHONE 01 · PRIMARY</span>
              <h2>AR Viewer</h2>
              <p>Open Android Chrome AR, scan your table surface, tap Lock Anchor, then tap, drag, or pinch-resize floating widgets (±25%).</p>
              <span class="mode-card-cta">LAUNCH AR →</span>
            </button>

            <button class="mode-card" id="btn-launch-base">
              <span class="mode-card-tag">PHONE 02 · EMITTER</span>
              <h2>Base Pad</h2>
              <p>Displays the illuminated Arc Reactor emitter pad, 4-corner tracking tags, QR pairing code, and live touch controller.</p>
              <span class="mode-card-cta">ACTIVATE EMITTER →</span>
            </button>

            <button class="mode-card" id="btn-launch-sim">
              <span class="mode-card-tag">DESKTOP SANDBOX</span>
              <h2>Table Simulator</h2>
              <p>Preview, orbit 360°, test styles, add/nudge widgets, and test two-tab Base ↔ Table sync with zero hardware required.</p>
              <span class="mode-card-cta">OPEN WORKBENCH →</span>
            </button>
          </section>

          <footer class="home-footer">
            <div class="style-strip" aria-label="Theme preview">
              ${renderStyleChips(st.styleId)}
            </div>
            <div class="home-join">
              <input class="hud-input" id="input-home-room" maxlength="6" placeholder="ROOM" aria-label="Room pairing code" />
              <button class="hud-btn primary" id="btn-home-join">Join AR</button>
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
        const styleId = btn.dataset.style as Parameters<typeof store.setStyle>[0];
        if (styleId) {
          store.setStyle(styleId);
          applyStyleCssVars(styleId);
          render();
        }
      });
    });

    const roomInput = appEl.querySelector<HTMLInputElement>('#input-home-room');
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
