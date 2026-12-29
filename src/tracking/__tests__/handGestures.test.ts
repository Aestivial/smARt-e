import { describe, expect, it } from 'vitest';
import { getHandConnections, HandGestureDetector } from '../handGestures';
import type { HandPoint } from '../handGestures';

/**
 * Build a synthetic 21-landmark upright hand centered at (cx, cy) scaled by `scale`.
 * At scale = 1.0, palm length (wrist 0 -> middle MCP 9) is exactly 0.20.
 */
function makeHand(opts: {
  cx?: number;
  cy?: number;
  scale?: number;
  pinchRatio?: number;
  middleTipOffset?: [number, number];
  thumbTipOffset?: [number, number];
  indexTipOffset?: [number, number];
  z?: number;
} = {}): HandPoint[] {
  const cx = opts.cx ?? 0.5;
  const cy = opts.cy ?? 0.55;
  const s = opts.scale ?? 1.0;
  const z = opts.z ?? 0;
  const palm = 0.2 * s;

  const pt = (ox: number, oy: number): HandPoint => ({
    x: cx + ox * palm,
    y: cy + oy * palm,
    z,
  });

  // Base geometry expressed in palm-scale units relative to wrist (0, 0.75) -> middle MCP (0, -0.25).
  const wrist = pt(0, 0.75);
  const thumbCmc = pt(-0.2, 0.5);
  const thumbMcp = pt(-0.35, 0.25);
  const thumbIp = pt(-0.4, -0.05);
  const defaultThumbTip = opts.thumbTipOffset ? pt(opts.thumbTipOffset[0], opts.thumbTipOffset[1]) : pt(-0.25, -0.35);

  const indexMcp = pt(-0.2, -0.15);
  const indexPip = pt(-0.25, -0.5);
  const indexDip = pt(-0.25, -0.75);
  let indexTip: HandPoint;
  if (opts.indexTipOffset) {
    indexTip = pt(opts.indexTipOffset[0], opts.indexTipOffset[1]);
  } else if (opts.pinchRatio !== undefined) {
    // Place index tip at exact `pinchRatio * palm` distance directly above thumb tip.
    indexTip = {
      x: defaultThumbTip.x,
      y: defaultThumbTip.y - opts.pinchRatio * palm,
      z,
    };
  } else {
    indexTip = pt(-0.25, -0.95);
  }

  const middleMcp = pt(0, -0.25);
  const middlePip = pt(0, -0.62);
  const middleDip = pt(0, -0.9);
  const middleTip = opts.middleTipOffset ? pt(opts.middleTipOffset[0], opts.middleTipOffset[1]) : pt(0, -1.1);

  const ringMcp = pt(0.2, -0.15);
  const ringPip = pt(0.22, -0.52);
  const ringDip = pt(0.22, -0.78);
  const ringTip = pt(0.22, -0.98);

  const pinkyMcp = pt(0.4, 0.05);
  const pinkyPip = pt(0.45, -0.28);
  const pinkyDip = pt(0.46, -0.5);
  const pinkyTip = pt(0.47, -0.68);

  return [
    wrist,
    thumbCmc,
    thumbMcp,
    thumbIp,
    defaultThumbTip,
    indexMcp,
    indexPip,
    indexDip,
    indexTip,
    middleMcp,
    middlePip,
    middleDip,
    middleTip,
    ringMcp,
    ringPip,
    ringDip,
    ringTip,
    pinkyMcp,
    pinkyPip,
    pinkyDip,
    pinkyTip,
  ];
}

describe('getHandConnections', () => {
  it('returns 21 valid bone index pairs covering landmarks 0..20', () => {
    const conns = getHandConnections();
    expect(conns.length).toBe(21);
    const seen = new Set<number>();
    for (const [a, b] of conns) {
      expect(a).toBeGreaterThanOrEqual(0);
      expect(a).toBeLessThan(21);
      expect(b).toBeGreaterThanOrEqual(0);
      expect(b).toBeLessThan(21);
      expect(a).not.toBe(b);
      seen.add(a);
      seen.add(b);
    }
    expect(seen.size).toBe(21);
  });
});

describe('HandGestureDetector', () => {
  it('enforces thumb-index pinch hysteresis (< 0.36 enter, > 0.48 exit)', () => {
    const detector = new HandGestureDetector();

    // Open hand (0.60) -> no pinch events.
    let state = detector.update([makeHand({ pinchRatio: 0.60 })], ['Right'], 0);
    expect(state.cursor?.pinching).toBe(false);
    expect(state.events).toEqual([]);

    // Deadband before enter (0.40) -> still not pinching.
    state = detector.update([makeHand({ pinchRatio: 0.40 })], ['Right'], 33);
    expect(state.cursor?.pinching).toBe(false);
    expect(state.events).toEqual([]);

    // Cross below 0.36 -> pinch-start!
    state = detector.update([makeHand({ pinchRatio: 0.32 })], ['Right'], 66);
    expect(state.cursor?.pinching).toBe(true);
    expect(state.cursor?.pinchStrength).toBe(1);
    expect(state.events.map((e) => e.type)).toEqual(['pinch-start']);

    // Inside hysteresis band (0.45) -> stays pinching and emits pinch-move!
    state = detector.update([makeHand({ pinchRatio: 0.45 })], ['Right'], 100);
    expect(state.cursor?.pinching).toBe(true);
    expect(state.events.map((e) => e.type)).toEqual(['pinch-move']);

    // Still at 0.48 (not strictly > 0.48) -> stays pinching.
    state = detector.update([makeHand({ pinchRatio: 0.48 })], ['Right'], 133);
    expect(state.cursor?.pinching).toBe(true);
    expect(state.events.map((e) => e.type)).toEqual(['pinch-move']);

    // Cross above 0.48 -> pinch-end!
    state = detector.update([makeHand({ pinchRatio: 0.52 })], ['Right'], 166);
    expect(state.cursor?.pinching).toBe(false);
    expect(state.events.map((e) => e.type)).toEqual(['pinch-end']);
  });

  it('keeps pinch detection invariant across camera distances (palm scale)', () => {
    const scales = [0.35, 1.0, 2.2];
    for (const scale of scales) {
      const detector = new HandGestureDetector();
      const sOpen = detector.update([makeHand({ scale, pinchRatio: 0.52 })], ['Right'], 0);
      expect(sOpen.cursor?.pinching).toBe(false);

      const sPinch = detector.update([makeHand({ scale, pinchRatio: 0.30 })], ['Right'], 40);
      expect(sPinch.cursor?.pinching).toBe(true);
      expect(sPinch.events.some((e) => e.type === 'pinch-start')).toBe(true);

      const sHold = detector.update([makeHand({ scale, pinchRatio: 0.44 })], ['Right'], 80);
      expect(sHold.cursor?.pinching).toBe(true);

      const sRelease = detector.update([makeHand({ scale, pinchRatio: 0.55 })], ['Right'], 120);
      expect(sRelease.cursor?.pinching).toBe(false);
      expect(sRelease.events.some((e) => e.type === 'pinch-end')).toBe(true);
    }
  });

  it('detects a crisp finger snap within 260ms and enforces >= 750ms cooldown', () => {
    const detector = new HandGestureDetector();
    const contactPose = makeHand({
      thumbTipOffset: [-0.22, -0.35],
      middleTipOffset: [-0.18, -0.30], // d(12,4) ~ 0.064 < 0.42
      indexTipOffset: [-0.26, -0.95],
    });
    const snappedPose = makeHand({
      thumbTipOffset: [-0.22, -0.35],
      middleTipOffset: [-0.08, 0.35], // snaps downward into palm base near wrist/CMC/ring base
      indexTipOffset: [-0.26, -0.95],
    });

    // Contact arms snap detector.
    let s = detector.update([contactPose], ['Right'], 100);
    expect(s.events.some((e) => e.type === 'snap')).toBe(false);

    // Rapid snap release 80ms later -> emits snap!
    s = detector.update([snappedPose], ['Right'], 180);
    expect(s.events.filter((e) => e.type === 'snap')).toHaveLength(1);

    // Attempt a second snap 400ms after first snap (within 750ms cooldown) -> suppressed!
    detector.update([contactPose], ['Right'], 500);
    s = detector.update([snappedPose], ['Right'], 580);
    expect(s.events.some((e) => e.type === 'snap')).toBe(false);

    // Attempt another snap after cooldown (180 + 820 = 1000ms) -> fires again!
    detector.update([contactPose], ['Right'], 920);
    s = detector.update([snappedPose], ['Right'], 1000);
    expect(s.events.filter((e) => e.type === 'snap')).toHaveLength(1);
  });

  it('ignores slow waves, slow releases, expired snap windows, and rapid hand-open motions', () => {
    const detector = new HandGestureDetector();

    // 1) Slow wave across the frame with open hand -> zero snaps.
    for (let i = 0; i < 12; i++) {
      const s = detector.update([makeHand({ cx: 0.2 + i * 0.05 })], ['Right'], i * 60);
      expect(s.events.some((e) => e.type === 'snap')).toBe(false);
    }

    // 2) Contact followed by rapid wave of the whole hand (internal geometry unchanged) -> zero snaps.
    const contactLeft = makeHand({
      cx: 0.3,
      thumbTipOffset: [-0.22, -0.35],
      middleTipOffset: [-0.18, -0.30],
    });
    const contactRight = makeHand({
      cx: 0.7,
      thumbTipOffset: [-0.22, -0.35],
      middleTipOffset: [-0.18, -0.30],
    });
    detector.update([contactLeft], ['Right'], 1000);
    let res = detector.update([contactRight], ['Right'], 1050);
    expect(res.events.some((e) => e.type === 'snap')).toBe(false);

    // 3) Contact followed by fast hand-open (middle shoots UP away from wrist, not into palm) -> zero snaps.
    detector.update([contactLeft], ['Right'], 1200);
    const openUp = makeHand({
      cx: 0.3,
      thumbTipOffset: [-0.22, -0.35],
      middleTipOffset: [0.0, -1.15],
    });
    res = detector.update([openUp], ['Right'], 1260);
    expect(res.events.some((e) => e.type === 'snap')).toBe(false);

    // 4) Contact followed by snap outside 260ms window -> expired, zero snaps.
    detector.update([contactLeft], ['Right'], 2000);
    const midDrift = makeHand({
      cx: 0.3,
      thumbTipOffset: [-0.22, -0.35],
      middleTipOffset: [-0.15, -0.10],
    });
    const snappedLate = makeHand({
      cx: 0.3,
      thumbTipOffset: [-0.22, -0.35],
      middleTipOffset: [-0.08, 0.35],
    });
    detector.update([midDrift], ['Right'], 2150);
    res = detector.update([snappedLate], ['Right'], 2320); // 320ms after contact
    expect(res.events.some((e) => e.type === 'snap')).toBe(false);

    // 5) Contact followed by slow downward curl (below velocity threshold) -> zero snaps.
    detector.update([contactLeft], ['Right'], 3000);
    const slightMove = makeHand({
      cx: 0.3,
      thumbTipOffset: [-0.22, -0.35],
      middleTipOffset: [-0.16, -0.22], // small delta over 200ms -> low velocity
    });
    res = detector.update([slightMove], ['Right'], 3200);
    expect(res.events.some((e) => e.type === 'snap')).toBe(false);
  });

  it('emits two-hand-scale with accurate scaleRatio when both hands pinch', () => {
    const detector = new HandGestureDetector();

    // Baseline two-hand pinch: hands at cx = 0.35 and 0.65 (distance = 0.30).
    let s = detector.update(
      [makeHand({ cx: 0.35, pinchRatio: 0.25 }), makeHand({ cx: 0.65, pinchRatio: 0.25 })],
      ['Left', 'Right'],
      0,
    );
    const initialScale = s.events.find((e) => e.type === 'two-hand-scale');
    expect(initialScale).toBeDefined();
    expect(initialScale?.scaleRatio).toBeCloseTo(1.0, 2);

    // Expand hands to cx = 0.20 and 0.80 (distance = 0.60 -> ratio = 2.0).
    s = detector.update(
      [makeHand({ cx: 0.20, pinchRatio: 0.25 }), makeHand({ cx: 0.80, pinchRatio: 0.25 })],
      ['Left', 'Right'],
      50,
    );
    const expandScale = s.events.find((e) => e.type === 'two-hand-scale');
    expect(expandScale?.scaleRatio).toBeCloseTo(2.0, 2);
    expect(expandScale?.x).toBeCloseTo(0.5, 1);

    // Swap array order with same handedness labels -> keeps tracking cleanly without dropping pinch!
    s = detector.update(
      [makeHand({ cx: 0.725, pinchRatio: 0.25 }), makeHand({ cx: 0.275, pinchRatio: 0.25 })],
      ['Right', 'Left'],
      100,
    );
    const shrinkScale = s.events.find((e) => e.type === 'two-hand-scale');
    expect(shrinkScale?.scaleRatio).toBeCloseTo(1.5, 2);

    // Release one hand -> two-hand-scale stops.
    s = detector.update(
      [makeHand({ cx: 0.275, pinchRatio: 0.70 }), makeHand({ cx: 0.725, pinchRatio: 0.25 })],
      ['Left', 'Right'],
      150,
    );
    expect(s.events.some((e) => e.type === 'two-hand-scale')).toBe(false);
  });

  it('smooths jittery cursor coordinates with OneEuroScalar and resets cleanly when hand disappears', () => {
    const detector = new HandGestureDetector();
    const first = detector.update([makeHand({ cx: 0.50, pinchRatio: 0.60 })], ['Right'], 0);
    const x0 = first.cursor!.x;

    // Sharp micro-jitter spike should be damped rather than jumping raw 1:1.
    const jitter = detector.update([makeHand({ cx: 0.56, pinchRatio: 0.60 })], ['Right'], 16);
    expect(jitter.cursor!.x).toBeGreaterThan(x0);
    expect(jitter.cursor!.x).toBeLessThan(first.cursor!.x + 0.059);

    // Hand disappears -> cursor is null.
    const empty = detector.update([], [], 50);
    expect(empty.cursor).toBeNull();
    expect(empty.events).toEqual([]);
  });
});
