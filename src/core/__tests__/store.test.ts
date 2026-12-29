import { describe, expect, it } from 'vitest';
import {
  applySyncMessage,
  createDefaultState,
  createWidgetTemplate,
  HoloStore,
  sanitizeSyncMessage,
  sanitizeWidget,
} from '../store';
import { generateRoomCode, normalizeRoomCode } from '../sync';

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

  it('creates valid widget templates for all catalog types', () => {
    const types = ['arc-core', 'radar-grid', 'clock', 'telemetry', 'note', 'blueprint'] as const;
    types.forEach((t, i) => {
      const w = createWidgetTemplate(t, i);
      expect(w.type).toBe(t);
      expect(w.visible).toBe(true);
      expect(w.id.startsWith(t)).toBe(true);
    });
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
});
