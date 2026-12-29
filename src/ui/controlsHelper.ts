import { soundFx } from '../core/soundFx';
import { getDeckEligibleWidgets, stepWidgetScale, type HoloStore } from '../core/store';
import type {
  BlueprintShape,
  HologramWidget,
  SceneState,
  StyleConfig,
  StylePresetId,
  WidgetType,
} from '../core/types';
import { applyStyleCssVars, STYLE_ORDER, STYLE_PRESETS } from '../render/styles';

export type SettingsTab = 'scene' | 'widgets' | 'system';

export type CameraRotMode = 'auto' | '0' | '90' | '180' | '270';

export const WIDGET_CATALOG: Array<{ type: WidgetType; label: string }> = [
  { type: 'arc-core', label: 'Arc Core' },
  { type: 'globe', label: 'Globe' },
  { type: 'clock', label: 'Chrono' },
  { type: 'telemetry', label: 'Telemetry' },
  { type: 'note', label: 'Note' },
  { type: 'blueprint', label: '3D Model' },
  { type: 'radar-grid', label: 'Grid' },
];

/** Minimal crisp 1.5px stroke icons (zero external icon deps). */
export const ICONS = {
  orb: `<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><circle cx="12" cy="12" r="3.2" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="7.5" opacity="0.72"/><ellipse cx="12" cy="12" rx="10" ry="4.2" transform="rotate(-32 12 12)" opacity="0.9"/></svg>`,
  mic: `<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3M9 21h6"/></svg>`,
  hand: `<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M18 11V6a2 2 0 0 0-4 0v4M14 10V4a2 2 0 0 0-4 0v6M10 9.5V6a2 2 0 0 0-4 0v8c0 4 2.7 7 6.5 7 3.5 0 6-2.4 6.7-5.8L20 11a2 2 0 0 0-2-2z"/></svg>`,
  settings: `<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/></svg>`,
  home: `<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5 12 3l9 7.5M5 9.5V20a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9.5"/></svg>`,
  power: `<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M12 3v8M6.4 6.6a8 8 0 1 0 11.2 0"/></svg>`,
  deck: `<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="6" width="16" height="12" rx="2"/><path d="M7 3h10M9 21h6"/></svg>`,
  close: `<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>`,
  rotate: `<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>`,
  trash: `<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M9 7V4h6v3M6 7l1 13a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-13"/></svg>`,
  relock: `<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/></svg>`,
  ar: `<svg class="ui-icon lg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3"/><path d="M12 8l4 2.2v4.6L12 17l-4-2.2v-4.6z"/></svg>`,
  base: `<svg class="ui-icon lg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="3" width="12" height="18" rx="2.5"/><circle cx="12" cy="12" r="3"/><path d="M10 18h4"/></svg>`,
  cube: `<svg class="ui-icon lg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3 4 7.5v9L12 21l8-4.5v-9z"/><path d="M4 7.5 12 12l8-4.5M12 12v9"/></svg>`,
  arrowRight: `<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M13 6l6 6-6 6"/></svg>`,
  chevronLeft: `<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M15 6l-6 6 6 6"/></svg>`,
  chevronRight: `<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6"/></svg>`,
};

/** Applies Three.js theme CSS variables AND marks document root data-theme for Cyberpunk chrome. */
export function syncUiTheme(styleId: StylePresetId): StyleConfig {
  const cfg = applyStyleCssVars(styleId);
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.theme = styleId;
  }
  return cfg;
}

export function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function renderStyleChips(activeStyleId: string): string {
  return STYLE_ORDER.map((id) => {
    const p = STYLE_PRESETS[id];
    if (!p) return '';
    const active = id === activeStyleId ? 'active' : '';
    const dotBg = `linear-gradient(135deg, ${p.primaryHex} 0%, ${p.secondaryHex} 100%)`;
    return `<button class="hud-chip ${active}" data-style="${id}" id="btn-style-${id}" aria-pressed="${
      id === activeStyleId
    }">
      <span class="swatch" style="background:${dotBg}"></span>${escapeHtml(p.shortName)}
    </button>`;
  }).join('');
}

export function renderThemeSwatches(activeStyleId: string): string {
  return `<div class="theme-grid" role="group" aria-label="Color theme">${STYLE_ORDER.map((id) => {
    const p = STYLE_PRESETS[id];
    if (!p) return '';
    const active = id === activeStyleId;
    const bar = `linear-gradient(90deg, ${p.primaryHex} 0%, ${p.secondaryHex} 72%, ${p.accentHex} 100%)`;
    return `<button class="theme-card ${active ? 'active' : ''}" data-style="${id}" id="btn-style-${id}" aria-pressed="${active}">
      <span class="theme-swatch-bar" style="background:${bar}"></span>
      <span class="theme-card-name">${escapeHtml(p.shortName)}</span>
    </button>`;
  }).join('')}</div>`;
}

export function renderWidgetButtons(): string {
  return WIDGET_CATALOG.map(
    (item) =>
      `<button class="hud-btn small" data-add-widget="${item.type}" id="btn-add-${item.type}">+ ${escapeHtml(
        item.label,
      )}</button>`,
  ).join('');
}

export function renderDeckCycler(st: SceneState): string {
  if (st.layoutMode !== 'deck') return '';
  const eligible = getDeckEligibleWidgets(st.widgets);
  const idx = eligible.length > 0 ? st.deckIndex % eligible.length : 0;
  const activeLabel = eligible[idx]?.label ?? 'None';
  return `<div class="deck-nav-row">
    <button class="hud-btn small icon-only" id="btn-deck-prev" aria-label="Previous card">${ICONS.chevronLeft}</button>
    <span class="mono deck-label">${escapeHtml(activeLabel)} <span style="opacity:0.55">${idx + 1}/${
      eligible.length
    }</span></span>
    <button class="hud-btn small icon-only" id="btn-deck-next" aria-label="Next card">${ICONS.chevronRight}</button>
  </div>`;
}

export function renderSelectedWidgetEditor(widget: HologramWidget | undefined): string {
  if (!widget) {
    return `<div class="empty-hint">Select a hologram in 3D space or from the list above to resize, rotate, nudge, or edit.</div>`;
  }

  const noteField =
    widget.type === 'note'
      ? `<textarea class="hud-textarea" id="input-widget-text" rows="2" placeholder="Floating note text...">${escapeHtml(
          String(widget.config?.text ?? ''),
        )}</textarea>`
      : '';

  const shapeField =
    widget.type === 'blueprint'
      ? `<div class="btn-grid-3">${(['torus-knot', 'icosahedron', 'cube'] as BlueprintShape[])
          .map(
            (s) =>
              `<button class="hud-btn small ${
                widget.config?.shape === s ? 'active' : ''
              }" data-shape="${s}">${s === 'torus-knot' ? 'Torus' : s === 'icosahedron' ? 'Geo' : 'Cube'}</button>`,
          )
          .join('')}</div>`
      : '';

  return `
    <div class="inspector-card">
      <div class="inspector-head">
        <div style="min-width:0">
          <div style="font-size:13px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHtml(
            widget.label,
          )}</div>
          <div class="coords-line">X ${widget.position.x.toFixed(2)} · Y ${widget.position.y.toFixed(
            2,
          )} · Z ${widget.position.z.toFixed(2)}m</div>
        </div>
        <div style="display:flex;gap:4px">
          <button class="hud-btn small icon-only" data-rot="-0.39" aria-label="Rotate widget" title="Rotate">${ICONS.rotate}</button>
          <button class="hud-btn small icon-only danger" id="btn-remove-widget" aria-label="Delete widget" title="Delete">${ICONS.trash}</button>
        </div>
      </div>

      <div class="scale-stepper">
        <button class="hud-btn small" data-scale="-1">−25%</button>
        <span class="scale-readout">${widget.scale.toFixed(2)}×</span>
        <button class="hud-btn small" data-scale="1">+25%</button>
      </div>

      <div class="nudge-grid">
        <button class="hud-btn small" data-nudge="0,0,-0.06" aria-label="Move back">↑ Back</button>
        <button class="hud-btn small" data-nudge="0,0.04,0" aria-label="Move up">▲ Up</button>
        <button class="hud-btn small" data-nudge="0,0,0.06" aria-label="Move forward">↓ Front</button>
        <button class="hud-btn small" data-nudge="-0.06,0,0" aria-label="Move left">← Left</button>
        <button class="hud-btn small" data-nudge="0,-0.04,0" aria-label="Move down">▼ Down</button>
        <button class="hud-btn small" data-nudge="0.06,0,0" aria-label="Move right">→ Right</button>
      </div>

      ${shapeField}
      ${noteField}
    </div>
  `;
}

export interface ControlCenterOptions {
  title: string;
  subtitle: string;
  activeTab: SettingsTab;
  state: SceneState;
  fps?: number;
  syncStatus: string;
  yuiModelName?: string;
  wings?: boolean;
  diagnostics?: string;
  hasCustomYui?: boolean;
  handsSupported?: boolean;
  handsActive?: boolean;
  handsStatusText?: string;
  arCamRotMode?: CameraRotMode;
  handDiagText?: string;
  pairSectionHtml?: string;
  extraSceneActionsHtml?: string;
  extraSystemActionsHtml?: string;
  showBaseCalibration?: boolean;
  showWidgetList?: boolean;
}

export function renderControlCenter(opts: ControlCenterOptions): string {
  const { state: st, activeTab } = opts;
  const sfxOn = soundFx.isEnabled();
  const selected = st.widgets.find((w) => w.id === st.selectedWidgetId);

  let bodyHtml = '';

  if (activeTab === 'scene') {
    bodyHtml = `
      <div class="control-group">
        <div class="control-label"><span>Theme</span></div>
        ${renderThemeSwatches(st.styleId)}
      </div>

      <div class="control-group">
        <div class="control-label"><span>Projection</span></div>
        <div class="btn-grid-2">
          <button class="hud-btn small ${st.orbMode ? 'active' : ''}" id="btn-cc-orb" aria-pressed="${st.orbMode}">
            ${ICONS.orb}<span>${st.orbMode ? 'Expand' : 'Orb Mode'}</span>
          </button>
          <button class="hud-btn small ${st.layoutMode === 'deck' ? 'active' : ''}" id="btn-toggle-deck">
            ${ICONS.deck}<span>${st.layoutMode === 'deck' ? 'Table' : 'Deck'}</span>
          </button>
        </div>
        ${renderDeckCycler(st)}
      </div>

      <div class="control-group">
        <div class="control-label">
          <span>Table Scale</span>
          <span class="mono" data-readout="table-scale">${st.tableScale.toFixed(2)}×</span>
        </div>
        <input class="hud-range" id="input-table-scale" type="range" min="0.55" max="1.8" step="0.05" value="${st.tableScale}" aria-label="Table scale" />
      </div>

      <div class="toggle-row">
        <div class="toggle-meta">
          <span class="toggle-name">Yui Companion</span>
          <span class="toggle-desc">${escapeHtml(opts.yuiModelName || 'Placeholder Pixie')}</span>
        </div>
        <button class="switch-btn" id="btn-toggle-yui" role="switch" aria-checked="${st.yuiEnabled}" aria-label="Toggle Yui companion"></button>
      </div>

      <div class="control-group">
        <div class="control-label"><span>Yui Character (.vrm / .glb)</span></div>
        <button class="hud-btn small primary" id="btn-yui-load-mixamo">Load animated Yui</button>
        <div class="toggle-row"><span class="toggle-name">Iridescent wings</span>
          <button class="switch-btn" id="btn-wings" role="switch" aria-label="Iridescent wings" aria-checked="${opts.wings !== false}"></button>
        </div>
        <div class="${opts.hasCustomYui ? 'btn-grid-2' : ''}" style="${opts.hasCustomYui ? '' : 'display:grid'}">
          <button class="hud-btn small" id="btn-yui-upload">Upload .vrm / .glb</button>
          ${opts.hasCustomYui ? '<button class="hud-btn small" id="btn-yui-reset">Reset</button>' : ''}
        </div>
        <input id="input-yui-file" type="file" accept=".vrm,.glb" hidden />
      </div>

      <div class="toggle-row">
        <div class="toggle-meta">
          <span class="toggle-name">Glow+</span>
          <span class="toggle-desc">Boost optical rim contrast</span>
        </div>
        <button class="switch-btn" id="btn-toggle-bloom" role="switch" aria-checked="${st.ultraBloom}" aria-label="Toggle Glow Plus"></button>
      </div>

      <div class="toggle-row">
        <div class="toggle-meta">
          <span class="toggle-name">Emitter Power</span>
          <span class="toggle-desc">${st.powered ? 'Active projection' : 'Standby collapse'}</span>
        </div>
        <button class="switch-btn" id="btn-toggle-power" role="switch" aria-checked="${st.powered}" aria-label="Toggle emitter power"></button>
      </div>
      ${opts.extraSceneActionsHtml ?? ''}
    `;
  } else if (activeTab === 'widgets') {
    const widgetListHtml =
      opts.showWidgetList !== false
        ? `<div class="control-group">
            <div class="control-label">
              <span>Active</span>
              <span class="mono">${st.widgets.length}</span>
            </div>
            <div class="widget-list">
              ${st.widgets
                .map(
                  (w) => `<button class="widget-row ${
                    st.selectedWidgetId === w.id ? 'selected' : ''
                  }" data-select-widget="${escapeHtml(w.id)}">
                    <span>${escapeHtml(w.label)}</span>
                    <span class="mono" style="font-size:10px;color:var(--text-muted)">${escapeHtml(w.type)}</span>
                  </button>`,
                )
                .join('')}
            </div>
          </div>`
        : '';

    bodyHtml = `
      <div class="control-group">
        <div class="control-label"><span>Spawn</span></div>
        <div class="widget-spawn-grid">${renderWidgetButtons()}</div>
      </div>
      ${widgetListHtml}
      <div class="control-group">
        <div class="control-label"><span>Inspector</span></div>
        ${renderSelectedWidgetEditor(selected)}
      </div>
    `;
  } else {
    const handsRow = opts.handsSupported
      ? `<div class="toggle-row">
          <div class="toggle-meta">
            <span class="toggle-name">Hand Tracking</span>
            <span class="toggle-desc">${escapeHtml(opts.handsStatusText || 'Palm · 2× tap · Pinch corner · Fist move')}</span>
          </div>
          <button class="switch-btn" id="btn-cc-hands" role="switch" aria-checked="${!!opts.handsActive}" aria-label="Toggle hand tracking"></button>
        </div>`
      : '';

    const camRotRow = opts.arCamRotMode
      ? `<div class="control-group">
          <div class="control-label"><span>AR Cam Orientation</span></div>
          <div class="seg-rot" role="radiogroup" aria-label="AR camera orientation">
            ${(['auto', '0', '90', '180', '270'] as CameraRotMode[])
              .map(
                (m) => `<button class="seg-tab ${opts.arCamRotMode === m ? 'active' : ''}" role="radio" aria-checked="${
                  opts.arCamRotMode === m
                }" data-cam-rot="${m}">${m === 'auto' ? 'Auto' : `${m}°`}</button>`,
              )
              .join('')}
          </div>
        </div>`
      : '';

    const diagHtml = opts.handDiagText
      ? `<div class="diag-row">
          <div class="diag-line" id="cc-hand-diag">${escapeHtml(opts.handDiagText)}</div>
          ${
            opts.arCamRotMode
              ? '<canvas class="cam-preview-mini" id="cc-cam-preview" width="72" height="90" aria-label="Rear AR hand camera preview"></canvas>'
              : ''
          }
        </div>`
      : '';

    const calibrationHtml = opts.showBaseCalibration
      ? `<div class="control-group">
          <div class="control-label">
            <span>Screen Width</span>
            <span class="mono" data-readout="screen-mm">${Math.round(st.baseScreenWidthM * 1000)} mm</span>
          </div>
          <input class="hud-range" id="input-screen-mm" type="range" min="50" max="140" step="1" value="${Math.round(
            st.baseScreenWidthM * 1000,
          )}" aria-label="Base phone screen width in millimeters" />
          <div class="btn-grid-3">
            <button class="hud-btn small" data-mm="61">61 mm</button>
            <button class="hud-btn small" data-mm="68">68 mm</button>
            <button class="hud-btn small" data-mm="75">75 mm</button>
          </div>
        </div>`
      : '';

    bodyHtml = `
      ${handsRow}
      ${camRotRow}
      ${diagHtml}
      <div class="toggle-row">
        <div class="toggle-meta">
          <span class="toggle-name">Sound FX</span>
          <span class="toggle-desc">Tactile optical audio cues</span>
        </div>
        <button class="switch-btn" id="btn-toggle-sfx" role="switch" aria-checked="${sfxOn}" aria-label="Toggle sound effects"></button>
      </div>
      ${opts.pairSectionHtml ?? ''}
      ${calibrationHtml}
      ${opts.extraSystemActionsHtml ?? ''}
      ${opts.diagnostics ? `<div class="toggle-row"><span class="toggle-name">Render quality</span><span class="toggle-desc" id="cc-quality">${escapeHtml(opts.diagnostics)}</span></div>` : ''}
      <div class="sys-stats">
        <div class="sys-stat">
          <span class="sys-stat-val">${opts.fps !== undefined ? `${opts.fps}` : '—'}</span>
          <span class="sys-stat-key">FPS</span>
        </div>
        <div class="sys-stat">
          <span class="sys-stat-val">${escapeHtml(opts.syncStatus.toUpperCase().slice(0, 9))}</span>
          <span class="sys-stat-key">Link</span>
        </div>
        <div class="sys-stat">
          <span class="sys-stat-val">${st.widgets.length}</span>
          <span class="sys-stat-key">Nodes</span>
        </div>
      </div>
      <div class="btn-grid-2">
        <button class="hud-btn small" id="btn-reset-layout">Reset Layout</button>
        <button class="hud-btn small" id="btn-cc-home">${ICONS.home}<span>Home</span></button>
      </div>
    `;
  }

  return `
    <div class="dock-header">
      <div>
        <div class="dock-title">${escapeHtml(opts.title)}</div>
        <div class="dock-subtitle">${escapeHtml(opts.subtitle)}</div>
      </div>
      <button class="hud-btn small icon-only" id="btn-cc-close" aria-label="Close settings">${ICONS.close}</button>
    </div>

    <div class="seg-tabs" role="tablist" aria-label="Control sections">
      <button class="seg-tab ${activeTab === 'scene' ? 'active' : ''}" role="tab" aria-selected="${
        activeTab === 'scene'
      }" data-tab="scene">Scene</button>
      <button class="seg-tab ${activeTab === 'widgets' ? 'active' : ''}" role="tab" aria-selected="${
        activeTab === 'widgets'
      }" data-tab="widgets">Widgets</button>
      <button class="seg-tab ${activeTab === 'system' ? 'active' : ''}" role="tab" aria-selected="${
        activeTab === 'system'
      }" data-tab="system">System</button>
    </div>

    <div class="dock-body">${bodyHtml}</div>
  `;
}

export interface ControlCenterCallbacks {
  onTabChange: (tab: SettingsTab) => void;
  onClose: () => void;
  onHome: () => void;
  onToggleHands?: () => void;
  onCamRotChange?: (mode: CameraRotMode) => void;
  onUploadYui?: (file: File) => void;
  onLoadMixamoYui?: () => void;
  onWings?: (enabled: boolean) => void;
  onResetYui?: () => void;
}

export function bindControlCenterEvents(
  container: HTMLElement,
  store: HoloStore,
  cbs: ControlCenterCallbacks,
): void {
  container.querySelector('#btn-cc-close')?.addEventListener('click', () => {
    soundFx.play('tick');
    cbs.onClose();
  });

  container.querySelector('#btn-cc-home')?.addEventListener('click', () => {
    cbs.onHome();
  });

  container.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((tabBtn) => {
    tabBtn.addEventListener('click', () => {
      const next = tabBtn.dataset.tab as SettingsTab;
      if (next) {
        soundFx.play('tick');
        cbs.onTabChange(next);
      }
    });
  });

  container.querySelector('#btn-cc-orb')?.addEventListener('click', () => {
    store.toggleOrbMode();
  });

  container.querySelector('#btn-cc-hands')?.addEventListener('click', () => {
    soundFx.play('tick');
    cbs.onToggleHands?.();
  });

  container.querySelector('#btn-toggle-yui')?.addEventListener('click', () => {
    soundFx.play('tick');
    store.toggleYui();
  });

  const wings = container.querySelector('#btn-wings');
  wings?.addEventListener('click', () => {
    const enabled = wings.getAttribute('aria-checked') !== 'true';
    wings.setAttribute('aria-checked', String(enabled));
    cbs.onWings?.(enabled);
  });
  const yuiFileInput = container.querySelector<HTMLInputElement>('#input-yui-file');
  container.querySelector('#btn-yui-upload')?.addEventListener('click', () => {
    soundFx.play('tick');
    yuiFileInput?.click();
  });
  yuiFileInput?.addEventListener('change', () => {
    const file = yuiFileInput.files?.[0];
    if (file) cbs.onUploadYui?.(file);
    yuiFileInput.value = '';
  });
  container.querySelector('#btn-yui-load-mixamo')?.addEventListener('click', () => {
    soundFx.play('tick');
    cbs.onLoadMixamoYui?.();
  });
  container.querySelector('#btn-yui-reset')?.addEventListener('click', () => {
    soundFx.play('tick');
    cbs.onResetYui?.();
  });

  container.querySelectorAll<HTMLButtonElement>('[data-cam-rot]').forEach((rotBtn) => {
    rotBtn.addEventListener('click', () => {
      const mode = rotBtn.dataset.camRot as CameraRotMode;
      if (mode) {
        soundFx.play('tick');
        cbs.onCamRotChange?.(mode);
      }
    });
  });

  bindCommonControlEvents(container, store);
}

export function bindCommonControlEvents(container: HTMLElement, store: HoloStore): void {
  container.querySelectorAll<HTMLButtonElement>('[data-style]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const styleId = btn.dataset.style as StylePresetId;
      if (styleId) {
        soundFx.play('tick');
        store.setStyle(styleId);
      }
    });
  });

  container.querySelectorAll<HTMLButtonElement>('[data-add-widget]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const type = btn.dataset.addWidget as WidgetType;
      if (type) {
        soundFx.play('tap');
        store.addWidget(type);
      }
    });
  });

  container.querySelectorAll<HTMLButtonElement>('[data-select-widget]').forEach((btn) => {
    btn.addEventListener('click', () => {
      soundFx.play('tick');
      store.selectWidget(btn.dataset.selectWidget || null);
    });
  });

  const scaleSlider = container.querySelector<HTMLInputElement>('#input-table-scale');
  scaleSlider?.addEventListener('input', () => {
    const val = Number(scaleSlider.value);
    const label = container.querySelector<HTMLElement>('[data-readout="table-scale"]');
    if (label) label.textContent = `${val.toFixed(2)}×`;
    store.setTableScale(val);
  });

  container.querySelector<HTMLButtonElement>('#btn-toggle-bloom')?.addEventListener('click', () => {
    soundFx.play('tick');
    store.setUltraBloom(!store.getState().ultraBloom);
  });

  container.querySelector<HTMLButtonElement>('#btn-reset-layout')?.addEventListener('click', () => {
    soundFx.play('boot');
    store.resetLayout();
  });

  container.querySelector<HTMLButtonElement>('#btn-toggle-power')?.addEventListener('click', () => {
    const next = !store.getState().powered;
    soundFx.play(next ? 'boot' : 'shutdown');
    store.setPowered(next);
  });

  container.querySelector<HTMLButtonElement>('#btn-toggle-deck')?.addEventListener('click', () => {
    const next = store.getState().layoutMode === 'deck' ? 'table' : 'deck';
    soundFx.play(next === 'table' ? 'deploy' : 'recall');
    store.setLayoutMode(next);
  });

  container.querySelector<HTMLButtonElement>('#btn-toggle-sfx')?.addEventListener('click', () => {
    const next = !soundFx.isEnabled();
    soundFx.setEnabled(next);
    const btn = container.querySelector<HTMLButtonElement>('#btn-toggle-sfx');
    if (btn) btn.setAttribute('aria-checked', String(next));
  });

  container.querySelector<HTMLButtonElement>('#btn-deck-prev')?.addEventListener('click', () => {
    soundFx.play('flick');
    store.cycleDeck(-1);
  });

  container.querySelector<HTMLButtonElement>('#btn-deck-next')?.addEventListener('click', () => {
    soundFx.play('flick');
    store.cycleDeck(1);
  });

  const selectedId = store.getState().selectedWidgetId;
  const selected = store.getState().widgets.find((w) => w.id === selectedId);

  container.querySelector<HTMLButtonElement>('#btn-remove-widget')?.addEventListener('click', () => {
    if (selectedId) {
      soundFx.play('tick');
      store.removeWidget(selectedId);
    }
  });

  container.querySelectorAll<HTMLButtonElement>('[data-nudge]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!selectedId || !btn.dataset.nudge) return;
      const [dx, dy, dz] = btn.dataset.nudge.split(',').map(Number);
      store.updateWidgetPosition(selectedId, dx, dy, dz);
    });
  });

  container.querySelectorAll<HTMLButtonElement>('[data-rot]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!selected || !btn.dataset.rot) return;
      soundFx.play('tick');
      store.upsertWidget({ ...selected, rotationY: selected.rotationY + Number(btn.dataset.rot) });
    });
  });

  container.querySelectorAll<HTMLButtonElement>('[data-scale]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!selected || !btn.dataset.scale) return;
      const dir: 1 | -1 = Number(btn.dataset.scale) >= 0 ? 1 : -1;
      const next = stepWidgetScale(selected.scale, dir);
      soundFx.play('tick');
      store.upsertWidget({ ...selected, scale: next });
    });
  });

  container.querySelectorAll<HTMLButtonElement>('[data-shape]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!selected || !btn.dataset.shape) return;
      soundFx.play('tick');
      store.upsertWidget({
        ...selected,
        config: { ...selected.config, shape: btn.dataset.shape as BlueprintShape },
      });
    });
  });

  const noteInput = container.querySelector<HTMLTextAreaElement>('#input-widget-text');
  noteInput?.addEventListener('input', () => {
    if (!selected) return;
    store.upsertWidget({
      ...selected,
      config: { ...selected.config, text: noteInput.value },
    });
  });
}
