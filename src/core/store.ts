import type {
  BlueprintShape,
  HologramWidget,
  LayoutMode,
  SceneState,
  StylePresetId,
  SyncMessage,
  WidgetConfig,
  WidgetType,
} from './types';

const STORAGE_KEY = 'jarvis-holo-state-v1';
const MAX_WIDGETS = 32;
const MAX_TEXT_LEN = 280;
const MAX_LABEL_LEN = 48;

const VALID_STYLES = new Set<StylePresetId>(['sao', 'bpad-glass', 'jarvis', 'cyberpunk', 'arc-blue', 'crimson', 'stealth']);
const VALID_LAYOUTS = new Set<LayoutMode>(['table', 'deck']);
const VALID_TYPES = new Set<WidgetType>([
  'arc-core',
  'radar-grid',
  'clock',
  'telemetry',
  'note',
  'blueprint',
  'globe',
]);
const VALID_SHAPES = new Set<BlueprintShape>(['torus-knot', 'icosahedron', 'cube']);

export function getDeckEligibleWidgets(widgets: HologramWidget[]): HologramWidget[] {
  return widgets.filter((w) => w.visible && w.type !== 'radar-grid');
}

export function createDefaultWidgets(): HologramWidget[] {
  return [
    {
      id: 'arc-core-main',
      type: 'arc-core',
      label: 'Arc Core Emitter',
      position: { x: 0, y: 0.145, z: 0 },
      rotationY: 0,
      scale: 1,
      visible: true,
    },
    {
      id: 'radar-grid-table',
      type: 'radar-grid',
      label: 'Tabletop Grid',
      position: { x: 0, y: 0.002, z: 0 },
      rotationY: 0,
      scale: 1,
      visible: true,
    },
    {
      id: 'clock-left',
      type: 'clock',
      label: 'Chronometer',
      position: { x: -0.3, y: 0.135, z: -0.04 },
      rotationY: 0.34,
      scale: 1,
      visible: true,
      config: { showSecondsArc: true, subtitle: 'LOCAL SYSTEM TIME' },
    },
    {
      id: 'telemetry-right',
      type: 'telemetry',
      label: 'System Telemetry',
      position: { x: 0.3, y: 0.14, z: -0.05 },
      rotationY: -0.34,
      scale: 1,
      visible: true,
      config: { subtitle: 'SPATIAL LOCK DIAGNOSTICS' },
    },
    {
      id: 'globe-orbit',
      type: 'globe',
      label: 'Orbital Globe',
      position: { x: 0, y: 0.135, z: -0.28 },
      rotationY: 0,
      scale: 1,
      visible: true,
      config: { subtitle: 'SIMULATED TRACK' },
    },
    {
      id: 'blueprint-rear-right',
      type: 'blueprint',
      label: 'Mk-VII Torus Node',
      position: { x: 0.27, y: 0.125, z: -0.26 },
      rotationY: -0.22,
      scale: 0.85,
      visible: true,
      config: { shape: 'torus-knot', subtitle: 'SCHEMATIC // 01' },
    },
    {
      id: 'note-rear-left',
      type: 'note',
      label: 'Spatial Note',
      position: { x: -0.27, y: 0.115, z: -0.26 },
      rotationY: 0.22,
      scale: 0.95,
      visible: true,
      config: {
        subtitle: 'STARK LAB // MEMO',
        text: 'Table anchor online.\nDrag widgets or switch to Deck.',
      },
    },
  ];
}

export function createDefaultState(): SceneState {
  return {
    styleId: 'sao',
    tableScale: 1.0,
    baseScreenWidthM: 0.068,
    baseScreenAspect: 2.1,
    ultraBloom: false,
    powered: true,
    layoutMode: 'table',
    deckIndex: 0,
    orbMode: false,
    yuiEnabled: true,
    widgets: createDefaultWidgets(),
    selectedWidgetId: null,
    emitterBrightnessHint: 65,
  };
}

let widgetCounter = 1;

export function createWidgetTemplate(type: WidgetType, existingCount = 0): HologramWidget {
  const uid = `${type}-${Date.now().toString(36).slice(-4)}-${widgetCounter++}`;
  const angle = ((existingCount % 6) / 6) * Math.PI * 1.15 - Math.PI * 0.58;
  const radius = 0.28 + (existingCount % 2) * 0.08;
  const px = Number((Math.sin(angle) * radius).toFixed(3));
  const pz = Number((-Math.cos(angle) * radius * 0.72).toFixed(3));

  switch (type) {
    case 'arc-core':
      return {
        id: uid,
        type,
        label: 'Aux Arc Core',
        position: { x: px, y: 0.14, z: pz },
        rotationY: 0,
        scale: 0.65,
        visible: true,
      };
    case 'radar-grid':
      return {
        id: uid,
        type,
        label: 'Aux Grid',
        position: { x: 0, y: 0.004, z: 0 },
        rotationY: 0,
        scale: 1.25,
        visible: true,
      };
    case 'clock':
      return {
        id: uid,
        type,
        label: 'Chronometer',
        position: { x: px, y: 0.13, z: pz },
        rotationY: -angle * 0.55,
        scale: 0.95,
        visible: true,
        config: { showSecondsArc: true, subtitle: 'CHRONO SYNC' },
      };
    case 'telemetry':
      return {
        id: uid,
        type,
        label: 'Telemetry Node',
        position: { x: px, y: 0.135, z: pz },
        rotationY: -angle * 0.55,
        scale: 0.95,
        visible: true,
        config: { subtitle: 'DIAGNOSTIC FEED' },
      };
    case 'note':
      return {
        id: uid,
        type,
        label: 'Floating Note',
        position: { x: px, y: 0.125, z: pz },
        rotationY: -angle * 0.5,
        scale: 0.95,
        visible: true,
        config: {
          subtitle: 'LIVE NOTE',
          text: 'Edit this note from either phone.',
        },
      };
    case 'blueprint': {
      const shapes: BlueprintShape[] = ['torus-knot', 'icosahedron', 'cube'];
      const shape = shapes[existingCount % shapes.length];
      return {
        id: uid,
        type,
        label: `Blueprint (${shape})`,
        position: { x: px, y: 0.13, z: pz },
        rotationY: -angle * 0.4,
        scale: 0.85,
        visible: true,
        config: { shape, subtitle: 'HOLO SCHEMATIC' },
      };
    }
    case 'globe':
      return {
        id: uid,
        type,
        label: 'Orbital Globe',
        position: { x: px, y: 0.135, z: pz },
        rotationY: 0,
        scale: 1.0,
        visible: true,
        config: { subtitle: 'SIMULATED TRACK' },
      };
  }
}

function finiteClamp(val: unknown, fallback: number, min: number, max: number): number {
  const num = typeof val === 'number' && Number.isFinite(val) ? val : fallback;
  return clamp(num, min, max);
}

function sanitizeId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  return cleaned.length > 0 ? cleaned : null;
}

export function sanitizeWidget(raw: unknown): HologramWidget | null {
  if (!raw || typeof raw !== 'object') return null;
  const w = raw as Record<string, unknown>;
  const id = sanitizeId(w.id);
  const type = typeof w.type === 'string' && VALID_TYPES.has(w.type as WidgetType)
    ? (w.type as WidgetType)
    : null;
  if (!id || !type) return null;

  const pos = (w.position && typeof w.position === 'object' ? w.position : {}) as Record<string, unknown>;
  const cfgIn = (w.config && typeof w.config === 'object' ? w.config : undefined) as Record<string, unknown> | undefined;

  let config: WidgetConfig | undefined;
  if (cfgIn) {
    config = {};
    if (typeof cfgIn.text === 'string') config.text = cfgIn.text.slice(0, MAX_TEXT_LEN);
    if (typeof cfgIn.subtitle === 'string') config.subtitle = cfgIn.subtitle.slice(0, MAX_LABEL_LEN);
    if (typeof cfgIn.showSecondsArc === 'boolean') config.showSecondsArc = cfgIn.showSecondsArc;
    if (typeof cfgIn.shape === 'string' && VALID_SHAPES.has(cfgIn.shape as BlueprintShape)) {
      config.shape = cfgIn.shape as BlueprintShape;
    }
  }

  return {
    id,
    type,
    label: typeof w.label === 'string' && w.label.trim() ? w.label.slice(0, MAX_LABEL_LEN) : type,
    position: {
      x: finiteClamp(pos.x, 0, -2, 2),
      y: finiteClamp(pos.y, 0.12, 0.002, 1.2),
      z: finiteClamp(pos.z, 0, -2, 2),
    },
    rotationY: finiteClamp(w.rotationY, 0, -Math.PI * 4, Math.PI * 4),
    scale: finiteClamp(w.scale, 1, 0.25, 2.5),
    visible: typeof w.visible === 'boolean' ? w.visible : true,
    config,
  };
}

export function sanitizeSceneState(raw: unknown): SceneState | null {
  if (!raw || typeof raw !== 'object') return null;
  const s = raw as Record<string, unknown>;
  const widgetsRaw = Array.isArray(s.widgets) ? s.widgets : [];
  const widgets: HologramWidget[] = [];
  for (const item of widgetsRaw) {
    if (widgets.length >= MAX_WIDGETS) break;
    const clean = sanitizeWidget(item);
    if (clean && !widgets.some((existing) => existing.id === clean.id)) {
      widgets.push(clean);
    }
  }

  const styleId = typeof s.styleId === 'string' && VALID_STYLES.has(s.styleId as StylePresetId)
    ? (s.styleId as StylePresetId)
    : 'sao';

  const selectedRaw = sanitizeId(s.selectedWidgetId);
  const selectedWidgetId = selectedRaw && widgets.some((w) => w.id === selectedRaw) ? selectedRaw : null;

  return {
    styleId,
    tableScale: finiteClamp(s.tableScale, 1.0, 0.5, 2.0),
    baseScreenWidthM: finiteClamp(s.baseScreenWidthM, 0.068, 0.04, 0.2),
    baseScreenAspect: finiteClamp(s.baseScreenAspect, 2.1, 0.4, 2.6),
    ultraBloom: typeof s.ultraBloom === 'boolean' ? s.ultraBloom : false,
    powered: typeof s.powered === 'boolean' ? s.powered : true,
    layoutMode:
      typeof s.layoutMode === 'string' && VALID_LAYOUTS.has(s.layoutMode as LayoutMode)
        ? (s.layoutMode as LayoutMode)
        : 'table',
    deckIndex: Math.floor(finiteClamp(s.deckIndex, 0, 0, MAX_WIDGETS - 1)),
    orbMode: typeof s.orbMode === 'boolean' ? s.orbMode : false,
    yuiEnabled: typeof s.yuiEnabled === 'boolean' ? s.yuiEnabled : styleId === 'sao',
    widgets: widgets.length > 0 ? widgets : createDefaultWidgets(),
    selectedWidgetId,
    emitterBrightnessHint: finiteClamp(s.emitterBrightnessHint, 65, 20, 100),
  };
}

/**
 * Validates and sanitizes untrusted SyncMessage objects arriving from PeerJS / BroadcastChannel.
 */
export function sanitizeSyncMessage(raw: unknown): SyncMessage | null {
  if (!raw || typeof raw !== 'object') return null;
  const m = raw as Record<string, unknown>;
  switch (m.type) {
    case 'STATE_SNAPSHOT': {
      const payload = sanitizeSceneState(m.payload);
      return payload ? { type: 'STATE_SNAPSHOT', payload } : null;
    }
    case 'SET_STYLE':
      return typeof m.styleId === 'string' && VALID_STYLES.has(m.styleId as StylePresetId)
        ? { type: 'SET_STYLE', styleId: m.styleId as StylePresetId }
        : null;
    case 'SET_TABLE_SCALE':
      return typeof m.scale === 'number' && Number.isFinite(m.scale)
        ? { type: 'SET_TABLE_SCALE', scale: clamp(m.scale, 0.5, 2.0) }
        : null;
    case 'SET_BASE_DIMENSIONS':
      return typeof m.widthM === 'number' &&
        Number.isFinite(m.widthM) &&
        typeof m.aspect === 'number' &&
        Number.isFinite(m.aspect)
        ? {
            type: 'SET_BASE_DIMENSIONS',
            widthM: clamp(m.widthM, 0.04, 0.2),
            aspect: clamp(m.aspect, 0.4, 2.6),
          }
        : null;
    case 'SET_ULTRA_BLOOM':
      return typeof m.enabled === 'boolean' ? { type: 'SET_ULTRA_BLOOM', enabled: m.enabled } : null;
    case 'SET_POWERED':
      return typeof m.powered === 'boolean' ? { type: 'SET_POWERED', powered: m.powered } : null;
    case 'SET_LAYOUT_MODE':
      return typeof m.mode === 'string' && VALID_LAYOUTS.has(m.mode as LayoutMode)
        ? { type: 'SET_LAYOUT_MODE', mode: m.mode as LayoutMode }
        : null;
    case 'SET_DECK_INDEX':
      return typeof m.index === 'number' && Number.isFinite(m.index)
        ? { type: 'SET_DECK_INDEX', index: Math.floor(clamp(m.index, 0, MAX_WIDGETS - 1)) }
        : null;
    case 'SET_ORB_MODE':
      return typeof m.orbMode === 'boolean' ? { type: 'SET_ORB_MODE', orbMode: m.orbMode } : null;
    case 'SET_YUI_ENABLED':
      return typeof m.enabled === 'boolean' ? { type: 'SET_YUI_ENABLED', enabled: m.enabled } : null;
    case 'UPSERT_WIDGET': {
      const widget = sanitizeWidget(m.widget);
      return widget ? { type: 'UPSERT_WIDGET', widget } : null;
    }
    case 'REMOVE_WIDGET': {
      const id = sanitizeId(m.id);
      return id ? { type: 'REMOVE_WIDGET', id } : null;
    }
    case 'SELECT_WIDGET': {
      if (m.id === null) return { type: 'SELECT_WIDGET', id: null };
      const id = sanitizeId(m.id);
      return id ? { type: 'SELECT_WIDGET', id } : null;
    }
    case 'REANCHOR_REQUEST':
      return { type: 'REANCHOR_REQUEST' };
    case 'PING':
      return typeof m.ts === 'number' && Number.isFinite(m.ts) ? { type: 'PING', ts: m.ts } : null;
    default:
      return null;
  }
}

export function cloneState(state: SceneState): SceneState {
  return {
    ...state,
    widgets: state.widgets.map((w) => ({
      ...w,
      position: { ...w.position },
      config: w.config ? { ...w.config } : undefined,
    })),
  };
}

export function applySyncMessage(state: SceneState, msg: SyncMessage): SceneState {
  switch (msg.type) {
    case 'STATE_SNAPSHOT':
      return cloneState(msg.payload);
    case 'SET_STYLE':
      return { ...state, styleId: msg.styleId };
    case 'SET_TABLE_SCALE':
      return { ...state, tableScale: clamp(msg.scale, 0.5, 2.0) };
    case 'SET_BASE_DIMENSIONS':
      return {
        ...state,
        baseScreenWidthM: clamp(msg.widthM, 0.04, 0.2),
        baseScreenAspect: clamp(msg.aspect, 0.4, 2.6),
      };
    case 'SET_ULTRA_BLOOM':
      return { ...state, ultraBloom: msg.enabled };
    case 'SET_POWERED':
      return { ...state, powered: msg.powered };
    case 'SET_LAYOUT_MODE':
      return { ...state, layoutMode: msg.mode };
    case 'SET_DECK_INDEX':
      return { ...state, deckIndex: Math.floor(clamp(msg.index, 0, MAX_WIDGETS - 1)) };
    case 'SET_ORB_MODE':
      return { ...state, orbMode: msg.orbMode };
    case 'SET_YUI_ENABLED':
      return { ...state, yuiEnabled: msg.enabled };
    case 'UPSERT_WIDGET': {
      const idx = state.widgets.findIndex((w) => w.id === msg.widget.id);
      if (idx < 0 && state.widgets.length >= MAX_WIDGETS) return state;
      const cloned: HologramWidget = {
        ...msg.widget,
        position: { ...msg.widget.position },
        config: msg.widget.config ? { ...msg.widget.config } : undefined,
      };
      const widgets = [...state.widgets];
      if (idx >= 0) {
        widgets[idx] = cloned;
      } else {
        widgets.push(cloned);
      }
      return { ...state, widgets };
    }
    case 'REMOVE_WIDGET':
      return {
        ...state,
        widgets: state.widgets.filter((w) => w.id !== msg.id),
        selectedWidgetId: state.selectedWidgetId === msg.id ? null : state.selectedWidgetId,
      };
    case 'SELECT_WIDGET':
      return { ...state, selectedWidgetId: msg.id };
    case 'REANCHOR_REQUEST':
    case 'PING':
      return state;
  }
}

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export const WIDGET_SCALE_MIN = 0.5;
export const WIDGET_SCALE_MAX = 2.0;
export const WIDGET_SCALE_STEP = 0.25;

/**
 * Steps widget scale cleanly in 25% increments clamped to [0.50, 2.00].
 * E.g. 1.00 -> 1.25 (+1), 1.00 -> 0.75 (-1).
 */
export function stepWidgetScale(current: number, direction: 1 | -1): number {
  const snapped = Math.round(current / WIDGET_SCALE_STEP) * WIDGET_SCALE_STEP;
  return Number(clamp(snapped + direction * WIDGET_SCALE_STEP, WIDGET_SCALE_MIN, WIDGET_SCALE_MAX).toFixed(2));
}

export type StoreListener = (state: SceneState, originatingMsg?: SyncMessage) => void;

export class HoloStore {
  private state: SceneState;
  private listeners = new Set<StoreListener>();
  private persist: boolean;
  private reanchorListeners = new Set<() => void>();

  constructor(initial?: SceneState, persist = true) {
    this.persist = persist;
    this.state = initial ? cloneState(initial) : this.loadInitial();
  }

  private loadInitial(): SceneState {
    if (!this.persist || typeof localStorage === 'undefined') {
      return createDefaultState();
    }
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return createDefaultState();
      const parsed = sanitizeSceneState(JSON.parse(raw));
      return parsed ?? createDefaultState();
    } catch {
      return createDefaultState();
    }
  }

  private save(): void {
    if (!this.persist || typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state));
    } catch {
      // Ignore storage quota issues on private browsing modes.
    }
  }

  getState(): SceneState {
    return this.state;
  }

  subscribe(fn: StoreListener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  onReanchor(fn: () => void): () => void {
    this.reanchorListeners.add(fn);
    return () => this.reanchorListeners.delete(fn);
  }

  dispatch(msg: SyncMessage, fromRemote = false): void {
    const clean = fromRemote ? sanitizeSyncMessage(msg) : msg;
    if (!clean) return;

    if (clean.type === 'REANCHOR_REQUEST') {
      for (const fn of this.reanchorListeners) fn();
      if (!fromRemote) {
        for (const fn of this.listeners) fn(this.state, clean);
      }
      return;
    }

    const next = applySyncMessage(this.state, clean);
    if (next === this.state && clean.type !== 'PING') return;
    this.state = next;
    this.save();
    for (const fn of this.listeners) {
      fn(this.state, fromRemote ? undefined : clean);
    }
  }

  setStyle(styleId: StylePresetId): void {
    this.dispatch({ type: 'SET_STYLE', styleId });
  }

  setTableScale(scale: number): void {
    this.dispatch({ type: 'SET_TABLE_SCALE', scale });
  }

  setBaseDimensions(widthM: number, aspect: number): void {
    this.dispatch({ type: 'SET_BASE_DIMENSIONS', widthM, aspect });
  }

  setUltraBloom(enabled: boolean): void {
    this.dispatch({ type: 'SET_ULTRA_BLOOM', enabled });
  }

  setPowered(powered: boolean): void {
    this.dispatch({ type: 'SET_POWERED', powered });
  }

  setLayoutMode(mode: LayoutMode): void {
    this.dispatch({ type: 'SET_LAYOUT_MODE', mode });
  }

  setDeckIndex(index: number): void {
    const eligible = getDeckEligibleWidgets(this.state.widgets);
    if (eligible.length === 0) {
      this.dispatch({ type: 'SET_DECK_INDEX', index: 0 });
      return;
    }
    const wrapped = ((Math.floor(index) % eligible.length) + eligible.length) % eligible.length;
    this.dispatch({ type: 'SET_DECK_INDEX', index: wrapped });
  }

  setOrbMode(orbMode: boolean): void {
    this.dispatch({ type: 'SET_ORB_MODE', orbMode });
  }

  toggleOrbMode(): void {
    this.setOrbMode(!this.state.orbMode);
  }

  setYuiEnabled(enabled: boolean): void {
    this.dispatch({ type: 'SET_YUI_ENABLED', enabled });
  }

  toggleYui(): void {
    this.setYuiEnabled(!this.state.yuiEnabled);
  }

  cycleDeck(delta: number): void {
    this.setDeckIndex(this.state.deckIndex + delta);
  }

  upsertWidget(widget: HologramWidget): void {
    this.dispatch({ type: 'UPSERT_WIDGET', widget });
  }

  addWidget(type: WidgetType): HologramWidget {
    const widget = createWidgetTemplate(type, this.state.widgets.length);
    this.upsertWidget(widget);
    this.selectWidget(widget.id);
    return widget;
  }

  removeWidget(id: string): void {
    this.dispatch({ type: 'REMOVE_WIDGET', id });
  }

  selectWidget(id: string | null): void {
    this.dispatch({ type: 'SELECT_WIDGET', id });
  }

  updateWidgetPosition(id: string, dx: number, dy: number, dz: number): void {
    const w = this.state.widgets.find((item) => item.id === id);
    if (!w) return;
    this.upsertWidget({
      ...w,
      position: {
        x: Number(clamp(w.position.x + dx, -1.2, 1.2).toFixed(3)),
        y: Number(clamp(w.position.y + dy, 0.002, 0.9).toFixed(3)),
        z: Number(clamp(w.position.z + dz, -1.2, 1.2).toFixed(3)),
      },
    });
  }

  resetLayout(): void {
    this.dispatch({ type: 'STATE_SNAPSHOT', payload: createDefaultState() });
  }

  requestReanchor(): void {
    this.dispatch({ type: 'REANCHOR_REQUEST' });
  }
}
