import type { HoloStore } from '../core/store';
import type { BlueprintShape, HologramWidget, WidgetType } from '../core/types';
import { STYLE_ORDER, STYLE_PRESETS } from '../render/styles';

export const WIDGET_CATALOG: Array<{ type: WidgetType; label: string }> = [
  { type: 'arc-core', label: 'Arc Core' },
  { type: 'clock', label: 'Clock' },
  { type: 'telemetry', label: 'Telemetry' },
  { type: 'note', label: 'Live Note' },
  { type: 'blueprint', label: '3D Model' },
  { type: 'radar-grid', label: 'Radar Grid' },
];

export function renderStyleChips(activeStyleId: string): string {
  return STYLE_ORDER.map((id) => {
    const p = STYLE_PRESETS[id];
    const active = id === activeStyleId ? 'active' : '';
    return `<button class="hud-chip ${active}" data-style="${id}" id="btn-style-${id}">
      <span class="swatch" style="background:${p.primaryHex}"></span>${p.shortName}
    </button>`;
  }).join('');
}

export function renderWidgetButtons(): string {
  return WIDGET_CATALOG.map(
    (item) =>
      `<button class="hud-btn small" data-add-widget="${item.type}" id="btn-add-${item.type}">+ ${item.label}</button>`,
  ).join('');
}

export function renderSelectedWidgetEditor(widget: HologramWidget | undefined): string {
  if (!widget) {
    return `<div class="mono" style="font-size:11px;color:var(--text-muted)">Tap any hologram or list item to reposition or edit it.</div>`;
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
    <div style="display:flex;justify-content:space-between;align-items:center;gap:6px">
      <strong style="font-size:14px;letter-spacing:0.06em">${escapeHtml(widget.label)}</strong>
      <button class="hud-btn small danger" id="btn-remove-widget">Delete</button>
    </div>
    <div class="mono" style="font-size:10px;color:var(--text-muted)">
      X:${widget.position.x.toFixed(2)}m · Y:${widget.position.y.toFixed(2)}m · Z:${widget.position.z.toFixed(2)}m · S:${widget.scale.toFixed(2)}
    </div>
    <div class="nudge-grid">
      <button class="hud-btn small" data-nudge="0,0,-0.06">↑ Back</button>
      <button class="hud-btn small" data-nudge="0,0.04,0">▲ Up</button>
      <button class="hud-btn small" data-nudge="0,0,0.06">↓ Front</button>
      <button class="hud-btn small" data-nudge="-0.06,0,0">← Left</button>
      <button class="hud-btn small" data-nudge="0,-0.04,0">▼ Down</button>
      <button class="hud-btn small" data-nudge="0.06,0,0">→ Right</button>
    </div>
    <div class="btn-grid-3">
      <button class="hud-btn small" data-rot="-0.25">⟲ Rot</button>
      <button class="hud-btn small" data-scale="-0.12">− Size</button>
      <button class="hud-btn small" data-scale="0.12">+ Size</button>
    </div>
    ${shapeField}
    ${noteField}
  `;
}

export function bindCommonControlEvents(container: HTMLElement, store: HoloStore): void {
  container.querySelectorAll<HTMLButtonElement>('[data-style]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const styleId = btn.dataset.style as keyof typeof STYLE_PRESETS;
      if (styleId) store.setStyle(styleId);
    });
  });

  container.querySelectorAll<HTMLButtonElement>('[data-add-widget]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const type = btn.dataset.addWidget as WidgetType;
      if (type) store.addWidget(type);
    });
  });

  container.querySelectorAll<HTMLButtonElement>('[data-select-widget]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.selectWidget || null;
      store.selectWidget(id);
    });
  });

  const scaleSlider = container.querySelector<HTMLInputElement>('#input-table-scale');
  scaleSlider?.addEventListener('input', () => {
    const val = Number(scaleSlider.value);
    const label = container.querySelector<HTMLElement>('[data-readout="table-scale"]');
    if (label) label.textContent = `${val.toFixed(2)}×`;
    store.setTableScale(val);
  });

  const bloomBtn = container.querySelector<HTMLButtonElement>('#btn-toggle-bloom');
  bloomBtn?.addEventListener('click', () => {
    store.setUltraBloom(!store.getState().ultraBloom);
  });

  const resetBtn = container.querySelector<HTMLButtonElement>('#btn-reset-layout');
  resetBtn?.addEventListener('click', () => {
    store.resetLayout();
  });

  const selectedId = store.getState().selectedWidgetId;
  const selected = store.getState().widgets.find((w) => w.id === selectedId);

  container.querySelector<HTMLButtonElement>('#btn-remove-widget')?.addEventListener('click', () => {
    if (selectedId) store.removeWidget(selectedId);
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
      store.upsertWidget({ ...selected, rotationY: selected.rotationY + Number(btn.dataset.rot) });
    });
  });

  container.querySelectorAll<HTMLButtonElement>('[data-scale]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!selected || !btn.dataset.scale) return;
      const next = Math.max(0.35, Math.min(2.2, selected.scale + Number(btn.dataset.scale)));
      store.upsertWidget({ ...selected, scale: Number(next.toFixed(2)) });
    });
  });

  container.querySelectorAll<HTMLButtonElement>('[data-shape]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!selected || !btn.dataset.shape) return;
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

export function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
