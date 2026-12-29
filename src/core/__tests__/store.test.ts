import { describe, expect, it, vi } from 'vitest';
import {
  applySyncMessage,
  createDefaultState,
  createWidgetTemplate,
  getDeckEligibleWidgets,
  HoloStore,
  sanitizeSceneState,
  sanitizeSyncMessage,
  sanitizeWidget,
  stepWidgetScale,
} from '../store';
import { generateRoomCode, normalizeRoomCode, SyncTransport } from '../sync';

describe('HoloStore & sync reducer', () => {
  it('switches styles and clamps table expansion bounds', () => {
    const initial = createDefaultState();
    const styled = applySyncMessage(initial, { type: 'SET_STYLE', styleId: 'crimson' });
    expect(styled.styleId).toBe('crimson');

    const tooBig = applySyncMessage(styled, { type: 'SET_TABLE_SCALE', scale: 99 });
    expect(tooBig.tableScale).toBe(2.0);
    const tooSmall = applySyncMessage(styled, { type: 'SET_TABLE_SCALE', scale: 0.01 });
    expect(tooSmall.tableScale).toBe(0.5);
  });

  it('adds, updates, selects, and removes widgets cleanly', () => {
    const store = new HoloStore(createDefaultState(), false);
    const initialCount = store.getState().widgets.length;
    const added = store.addWidget('note');

    expect(store.getState().widgets.length).toBe(initialCount + 1);
    expect(store.getState().selectedWidgetId).toBe(added.id);

    store.updateWidgetPosition(added.id, 0.25, 0.1, -0.15);
    const updated = store.getState().widgets.find((w) => w.id === added.id)!;
    expect(updated.position.x).toBeCloseTo(added.position.x + 0.25, 2);

    store.removeWidget(added.id);
    expect(store.getState().widgets.length).toBe(initialCount);
    expect(store.getState().selectedWidgetId).toBeNull();
  });

  it('creates valid widget templates for all catalog types including globe', () => {
    const types = ['arc-core', 'radar-grid', 'clock', 'telemetry', 'note', 'blueprint', 'globe'] as const;
    types.forEach((t, i) => {
      const w = createWidgetTemplate(t, i);
      expect(w.type).toBe(t);
      expect(w.visible).toBe(true);
      expect(w.id.startsWith(t)).toBe(true);
    });
  });

  it('supports powered toggle, layoutMode, deckIndex wrap, and legacy state migration', () => {
    const store = new HoloStore(createDefaultState(), false);
    expect(store.getState().styleId).toBe('sao');
    expect(store.getState().yuiEnabled).toBe(true);
    expect(store.getState().powered).toBe(true);
    expect(store.getState().layoutMode).toBe('table');

    store.setYuiEnabled(false);
    expect(store.getState().yuiEnabled).toBe(false);
    store.toggleYui();
    expect(store.getState().yuiEnabled).toBe(true);

    store.setPowered(false);
    expect(store.getState().powered).toBe(false);

    store.setLayoutMode('deck');
    expect(store.getState().layoutMode).toBe('deck');

    const count = getDeckEligibleWidgets(store.getState().widgets).length;
    expect(count).toBeGreaterThanOrEqual(5);
    store.setDeckIndex(0);
    store.cycleDeck(-1);
    expect(store.getState().deckIndex).toBe(count - 1);
    store.cycleDeck(1);
    expect(store.getState().deckIndex).toBe(0);

    // Legacy snapshot without powered/layoutMode/deckIndex migrates cleanly.
    const migrated = sanitizeSceneState({
      styleId: 'jarvis',
      widgets: [],
    });
    expect(migrated).not.toBeNull();
    expect(migrated!.powered).toBe(true);
    expect(migrated!.layoutMode).toBe('table');
    expect(migrated!.deckIndex).toBe(0);
  });

  it('rejects malformed power/layout sync payloads', () => {
    expect(sanitizeSyncMessage({ type: 'SET_POWERED', powered: 'yes' })).toBeNull();
    expect(sanitizeSyncMessage({ type: 'SET_LAYOUT_MODE', mode: 'floating' })).toBeNull();
    expect(sanitizeSyncMessage({ type: 'SET_DECK_INDEX', index: Number.NaN })).toBeNull();
    expect(sanitizeSyncMessage({ type: 'SET_ORB_MODE', orbMode: 'on' })).toBeNull();
    expect(sanitizeSyncMessage({ type: 'SET_ORB_MODE', orbMode: true })).toEqual({
      type: 'SET_ORB_MODE',
      orbMode: true,
    });
    expect(sanitizeSyncMessage({ type: 'SET_STYLE', styleId: 'bpad-glass' })).toEqual({
      type: 'SET_STYLE',
      styleId: 'bpad-glass',
    });
    expect(sanitizeSyncMessage({ type: 'SET_STYLE', styleId: 'cyberpunk' })).toEqual({
      type: 'SET_STYLE',
      styleId: 'cyberpunk',
    });
    expect(sanitizeSyncMessage({ type: 'SET_STYLE', styleId: 'sao' })).toEqual({
      type: 'SET_STYLE',
      styleId: 'sao',
    });
    expect(sanitizeSyncMessage({ type: 'SET_YUI_ENABLED', enabled: 'yes' })).toBeNull();
    expect(sanitizeSyncMessage({ type: 'SET_YUI_ENABLED', enabled: false })).toEqual({
      type: 'SET_YUI_ENABLED',
      enabled: false,
    });
  });

  it('supports orbMode state, toggleOrbMode, SET_ORB_MODE sync, cyberpunk preset, and legacy migration', () => {
    const store = new HoloStore(createDefaultState(), false);
    expect(store.getState().orbMode).toBe(false);

    store.setOrbMode(true);
    expect(store.getState().orbMode).toBe(true);

    store.toggleOrbMode();
    expect(store.getState().orbMode).toBe(false);

    store.toggleOrbMode();
    expect(store.getState().orbMode).toBe(true);

    store.setStyle('cyberpunk');
    expect(store.getState().styleId).toBe('cyberpunk');

    const viaSync = applySyncMessage(createDefaultState(), { type: 'SET_ORB_MODE', orbMode: true });
    expect(viaSync.orbMode).toBe(true);

    const legacy = sanitizeSceneState({ styleId: 'cyberpunk', widgets: [] });
    expect(legacy).not.toBeNull();
    expect(legacy!.styleId).toBe('cyberpunk');
    expect(legacy!.orbMode).toBe(false);

    const persistedTrue = sanitizeSceneState({ styleId: 'jarvis', orbMode: true, widgets: [] });
    expect(persistedTrue!.orbMode).toBe(true);
    expect(persistedTrue!.yuiEnabled).toBe(false);

    const migratedSao = sanitizeSceneState({ styleId: 'sao', widgets: [] });
    expect(migratedSao!.yuiEnabled).toBe(true);

    store.resetLayout();
    expect(store.getState().orbMode).toBe(false);
  });

  it('throttles UPSERT_WIDGET per widget id without dropping concurrent widget updates', () => {
    vi.useFakeTimers();
    const posted: unknown[] = [];
    const origBC = globalThis.BroadcastChannel;

    class MockBC {
      onmessage: ((ev: { data: unknown }) => void) | null = null;
      constructor(_name: string) {}
      postMessage(data: unknown) {
        posted.push(data);
      }
      close() {}
    }
    (globalThis as unknown as { BroadcastChannel: unknown }).BroadcastChannel = MockBC;

    try {
      const transport = new SyncTransport({ onMessage: () => {}, onStatus: () => {} });
      const st = createDefaultState();
      const wA = st.widgets[2];
      const wB = st.widgets[3];

      transport.send({ type: 'UPSERT_WIDGET', widget: { ...wA, label: 'A1' } });
      transport.send({ type: 'UPSERT_WIDGET', widget: { ...wB, label: 'B1' } });
      transport.send({ type: 'UPSERT_WIDGET', widget: { ...wA, label: 'A2' } });
      transport.send({ type: 'UPSERT_WIDGET', widget: { ...wB, label: 'B2' } });

      vi.advanceTimersByTime(60);
      const labels = posted.map((p) => (p as { msg: { widget: { label: string } } }).msg.widget.label);
      expect(labels).toContain('A2');
      expect(labels).toContain('B2');
      transport.dispose();
    } finally {
      (globalThis as unknown as { BroadcastChannel: unknown }).BroadcastChannel = origBC;
      vi.useRealTimers();
    }
  });

  it('generates and normalizes pairing room codes', () => {
    const code = generateRoomCode(4);
    expect(code).toMatch(/^[A-Z0-9]{4}$/);
    expect(normalizeRoomCode(' ab-99! ')).toBe('AB99');
  });

  it('rejects malformed network messages and sanitizes untrusted widget IDs & NaN values', () => {
    expect(sanitizeSyncMessage({ type: 'SET_STYLE', styleId: 'evil' })).toBeNull();
    expect(sanitizeSyncMessage({ type: 'SET_TABLE_SCALE', scale: Number.NaN })).toBeNull();

    const cleaned = sanitizeWidget({
      id: 'id" onclick="alert(1)',
      type: 'note',
      label: 'A'.repeat(200),
      position: { x: Infinity, y: -5, z: 0.2 },
      scale: 99,
      config: { text: 'X'.repeat(500) },
    });
    expect(cleaned).not.toBeNull();
    expect(cleaned!.id).not.toContain('"');
    expect(cleaned!.id).not.toContain('(');
    expect(cleaned!.position.x).toBe(0);
    expect(cleaned!.position.y).toBe(0.002);
    expect(cleaned!.scale).toBe(2.5);
    expect(cleaned!.label.length).toBe(48);
    expect(cleaned!.config!.text!.length).toBe(280);
  });

  it('steps widget scale cleanly in ±25% increments clamped to [0.50, 2.00]', () => {
    expect(stepWidgetScale(1.0, 1)).toBe(1.25);
    expect(stepWidgetScale(1.25, 1)).toBe(1.5);
    expect(stepWidgetScale(2.0, 1)).toBe(2.0);
    expect(stepWidgetScale(1.0, -1)).toBe(0.75);
    expect(stepWidgetScale(0.75, -1)).toBe(0.5);
    expect(stepWidgetScale(0.5, -1)).toBe(0.5);
    expect(stepWidgetScale(0.85, 1)).toBe(1.0);
  });
});
