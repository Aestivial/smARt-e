import { describe, expect, it } from 'vitest';
import { estimateHandDepthM, getHandConnections, HandGestureDetector } from '../handGestures';
import type { HandPoint } from '../handGestures';

type HandPosePreset = 'open' | 'relaxed' | 'fist' | 'point' | 'closed-spread';

/**
 * Build a synthetic 21-landmark upright hand centered at (cx, cy) scaled by `scale`.
 * At scale = 1.0, palm length (wrist 0 -> middle MCP 9) is exactly 0.20.
 */
function makeHand(opts: {
  cx?: number;
  cy?: number;
  scale?: number;
  preset?: HandPosePreset;
  pinchRatio?: number;
  thumbTipOffset?: [number, number];
  indexTipOffset?: [number, number];
  z?: number;
} = {}): HandPoint[] {
  const cx = opts.cx ?? 0.5;
  const cy = opts.cy ?? 0.55;
  const s = opts.scale ?? 1.0;
  const z = opts.z ?? 0;
  const preset = opts.preset ?? 'open';
  const palm = 0.2 * s;

  const pt = (ox: number, oy: number): HandPoint => ({
    x: cx + ox * palm,
    y: cy + oy * palm,
    z,
  });

  const wrist = pt(0, 0.75);
  const thumbCmc = pt(-0.2, 0.5);
  const thumbMcp = pt(-0.35, 0.25);
  const thumbIp = pt(-0.4, -0.05);

  // Base MCPs.
  const indexMcp = pt(-0.2, -0.15);
  const middleMcp = pt(0, -0.25);
  const ringMcp = pt(0.2, -0.15);
  const pinkyMcp = pt(0.4, 0.05);

  // Finger presets expressed relative to wrist (0, 0.75) -> middle MCP (0, -0.25).
  let thumbTip: HandPoint;
  let indexPip: HandPoint;
  let indexDip: HandPoint;
  let indexTip: HandPoint;
  let middlePip: HandPoint;
  let middleDip: HandPoint;
  let middleTip: HandPoint;
  let ringPip: HandPoint;
  let ringDip: HandPoint;
  let ringTip: HandPoint;
  let pinkyPip: HandPoint;
  let pinkyDip: HandPoint;
  let pinkyTip: HandPoint;

  if (preset === 'fist') {
    thumbTip = pt(-0.08, 0.02); // tucked across palm close to index/middle
    indexPip = pt(-0.20, -0.22);
    indexDip = pt(-0.18, 0.02);
    indexTip = pt(-0.16, 0.14);
    middlePip = pt(0, -0.30);
    middleDip = pt(0, -0.04);
    middleTip = pt(0, 0.12);
    ringPip = pt(0.20, -0.22);
    ringDip = pt(0.18, 0.04);
    ringTip = pt(0.16, 0.16);
    pinkyPip = pt(0.36, -0.04);
    pinkyDip = pt(0.34, 0.18);
    pinkyTip = pt(0.30, 0.28);
  } else if (preset === 'relaxed') {
    // Mid-curl deadband (~1.32 tip/mcp) -> neutral / idle hand (thumb comfortably separated).
    thumbTip = pt(-0.46, -0.02);
    indexPip = pt(-0.23, -0.44);
    indexDip = pt(-0.24, -0.50);
    indexTip = pt(-0.24, -0.46);
    middlePip = pt(0, -0.54);
    middleDip = pt(0, -0.60);
    middleTip = pt(0, -0.56);
    ringPip = pt(0.21, -0.44);
    ringDip = pt(0.21, -0.50);
    ringTip = pt(0.21, -0.46);
    pinkyPip = pt(0.41, -0.22);
    pinkyDip = pt(0.41, -0.26);
    pinkyTip = pt(0.41, -0.23);
  } else if (preset === 'point') {
    thumbTip = pt(-0.18, 0.04);
    indexPip = pt(-0.22, -0.5);
    indexDip = pt(-0.22, -0.78);
    indexTip = pt(-0.22, -1.0);
    middlePip = pt(0, -0.30);
    middleDip = pt(0, -0.04);
    middleTip = pt(0, 0.12);
    ringPip = pt(0.20, -0.22);
    ringDip = pt(0.18, 0.04);
    ringTip = pt(0.16, 0.16);
    pinkyPip = pt(0.36, -0.04);
    pinkyDip = pt(0.34, 0.18);
    pinkyTip = pt(0.30, 0.28);
  } else if (preset === 'closed-spread') {
    // All fingers straight but pressed tight together (karate chop / wave).
    thumbTip = pt(-0.52, -0.28);
    indexPip = pt(-0.14, -0.5);
    indexDip = pt(-0.14, -0.76);
    indexTip = pt(-0.14, -0.96);
    middlePip = pt(-0.02, -0.62);
    middleDip = pt(-0.02, -0.9);
    middleTip = pt(-0.02, -1.08);
    ringPip = pt(0.09, -0.52);
    ringDip = pt(0.09, -0.78);
    ringTip = pt(0.09, -0.98);
    pinkyPip = pt(0.20, -0.28);
    pinkyDip = pt(0.20, -0.52);
    pinkyTip = pt(0.20, -0.70);
  } else {
    // Splayed open palm (thumb well out from palm, fingers extended and spread).
    thumbTip = pt(-0.62, -0.30);
    indexPip = pt(-0.34, -0.5);
    indexDip = pt(-0.40, -0.75);
    indexTip = pt(-0.46, -0.95);
    middlePip = pt(-0.03, -0.62);
    middleDip = pt(-0.04, -0.9);
    middleTip = pt(-0.05, -1.1);
    ringPip = pt(0.26, -0.52);
    ringDip = pt(0.31, -0.78);
    ringTip = pt(0.35, -0.98);
    pinkyPip = pt(0.50, -0.28);
    pinkyDip = pt(0.58, -0.50);
    pinkyTip = pt(0.66, -0.68);
  }

  if (opts.thumbTipOffset) {
    thumbTip = pt(opts.thumbTipOffset[0], opts.thumbTipOffset[1]);
  }
  if (opts.indexTipOffset) {
    indexTip = pt(opts.indexTipOffset[0], opts.indexTipOffset[1]);
  } else if (opts.pinchRatio !== undefined) {
    indexTip = {
      x: thumbTip.x,
      y: thumbTip.y - opts.pinchRatio * palm,
      z,
    };
  }

  return [
    wrist,
    thumbCmc,
    thumbMcp,
    thumbIp,
    thumbTip,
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
  it('enforces thumb-index pinch hysteresis (< 0.34 enter, > 0.46 exit)', () => {
    const detector = new HandGestureDetector();

    let state = detector.update([makeHand({ pinchRatio: 0.60 })], ['Right'], 0);
    expect(state.cursor?.pinching).toBe(false);
    expect(state.events).toEqual([]);

    state = detector.update([makeHand({ pinchRatio: 0.40 })], ['Right'], 33);
    expect(state.cursor?.pinching).toBe(false);

    state = detector.update([makeHand({ pinchRatio: 0.32 })], ['Right'], 66);
    expect(state.cursor?.pinching).toBe(true);
    expect(state.pose).toBe('pinch');
    expect(state.events.map((e) => e.type)).toEqual(['pinch-start']);

    state = detector.update([makeHand({ pinchRatio: 0.44 })], ['Right'], 100);
    expect(state.cursor?.pinching).toBe(true);
    expect(state.events.map((e) => e.type)).toEqual(['pinch-move']);

    state = detector.update([makeHand({ pinchRatio: 0.46 })], ['Right'], 133);
    expect(state.cursor?.pinching).toBe(true);

    state = detector.update([makeHand({ pinchRatio: 0.52 })], ['Right'], 166);
    expect(state.cursor?.pinching).toBe(false);
    expect(state.events.map((e) => e.type)).toEqual(['pinch-end']);
  });

  it('keeps pinch detection invariant across camera distances (palm scale)', () => {
    for (const scale of [0.35, 1.0, 2.2]) {
      const detector = new HandGestureDetector();
      expect(detector.update([makeHand({ scale, pinchRatio: 0.52 })], ['Right'], 0).cursor?.pinching).toBe(false);
      expect(detector.update([makeHand({ scale, pinchRatio: 0.30 })], ['Right'], 40).events.some((e) => e.type === 'pinch-start')).toBe(true);
      expect(detector.update([makeHand({ scale, pinchRatio: 0.44 })], ['Right'], 80).cursor?.pinching).toBe(true);
      expect(detector.update([makeHand({ scale, pinchRatio: 0.55 })], ['Right'], 120).events.some((e) => e.type === 'pinch-end')).toBe(true);
    }
  });

  it('emits palm-open after >= 180ms hold, rejects relaxed/unsplayed hands, and enforces cooldown', () => {
    const detector = new HandGestureDetector();

    // Relaxed neutral hand -> idle, zero open events.
    for (let t = 0; t <= 400; t += 80) {
      const s = detector.update([makeHand({ preset: 'relaxed' })], ['Right'], t);
      expect(s.pose).toBe('idle');
      expect(s.events.some((e) => e.type === 'palm-open')).toBe(false);
    }

    // Pressed-together fingers -> rejected by spread threshold.
    for (let t = 500; t <= 900; t += 80) {
      const s = detector.update([makeHand({ preset: 'closed-spread' })], ['Right'], t);
      expect(s.events.some((e) => e.type === 'palm-open')).toBe(false);
    }

    // Single splayed open frame -> armed charge, NOT yet emitted.
    let s = detector.update([makeHand({ preset: 'open' })], ['Right'], 1000);
    expect(s.pose).toBe('open-palm');
    expect(s.events.some((e) => e.type === 'palm-open')).toBe(false);

    // Still under 180ms hold (100ms elapsed).
    s = detector.update([makeHand({ preset: 'open' })], ['Right'], 1100);
    expect(s.events.some((e) => e.type === 'palm-open')).toBe(false);

    // Crosses 180ms hold -> emits palm-open ONCE!
    s = detector.update([makeHand({ preset: 'open' })], ['Right'], 1190);
    expect(s.events.filter((e) => e.type === 'palm-open')).toHaveLength(1);

    // Holding open continuously never spams duplicates.
    s = detector.update([makeHand({ preset: 'open' })], ['Right'], 1500);
    expect(s.events.some((e) => e.type === 'palm-open')).toBe(false);

    // Re-opening within 850ms cooldown is suppressed.
    detector.update([makeHand({ preset: 'relaxed' })], ['Right'], 1600);
    detector.update([makeHand({ preset: 'open' })], ['Right'], 1700);
    s = detector.update([makeHand({ preset: 'open' })], ['Right'], 1900);
    expect(s.events.some((e) => e.type === 'palm-open')).toBe(false);

    // Re-opening after cooldown (> 1190 + 850 = 2040ms) fires again.
    s = detector.update([makeHand({ preset: 'open' })], ['Right'], 2100);
    expect(s.events.filter((e) => e.type === 'palm-open')).toHaveLength(1);
  });

  it('emits palm-close on open -> stationary fist and suppresses false closes or fist pinches', () => {
    const detector = new HandGestureDetector();

    // Closing fist straight from neutral (no prior open palm) must NOT trigger palm-close.
    for (let t = 0; t <= 400; t += 80) {
      const s = detector.update([makeHand({ preset: 'fist' })], ['Right'], t);
      expect(s.pose).toBe('fist');
      expect(s.cursor?.pinching).toBe(false); // fist must never falsely engage pinch
      expect(s.events.some((e) => e.type === 'palm-close')).toBe(false);
    }

    // Open palm briefly (~110ms -> arms close window without emitting palm-open cooldown!).
    detector.update([makeHand({ preset: 'open' })], ['Right'], 1000);
    detector.update([makeHand({ preset: 'open' })], ['Right'], 1110);

    // Close inwards into a stationary fist -> triggers palm-close after >= 170ms hold.
    let s = detector.update([makeHand({ preset: 'fist' })], ['Right'], 1200);
    expect(s.events.some((e) => e.type === 'palm-close')).toBe(false);
    s = detector.update([makeHand({ preset: 'fist' })], ['Right'], 1390);
    expect(s.events.filter((e) => e.type === 'palm-close')).toHaveLength(1);

    // Even if user held open palm >= 200ms while table is already open (orbMode: false),
    // closing right afterwards must NOT be blocked by a no-op palm-open cooldown!
    detector.update([makeHand({ preset: 'open' })], ['Right'], 3000, undefined, { orbMode: false });
    const heldOpen = detector.update([makeHand({ preset: 'open' })], ['Right'], 3220, undefined, { orbMode: false });
    expect(heldOpen.events.some((e) => e.type === 'palm-open')).toBe(false);
    detector.update([makeHand({ preset: 'fist' })], ['Right'], 3320, undefined, { orbMode: false });
    const quickClose = detector.update([makeHand({ preset: 'fist' })], ['Right'], 3520, undefined, { orbMode: false });
    expect(quickClose.events.filter((e) => e.type === 'palm-close')).toHaveLength(1);
  });

  it('prioritizes fist-start/move/end when moving a selected widget instead of collapsing to Orb', () => {
    const detector = new HandGestureDetector();

    // Even if user briefly opened palm above the selected widget, `allowPalmClose: false` locks into fist-move!
    detector.update([makeHand({ preset: 'open' })], ['Right'], 0, undefined, {
      widgetSelected: true,
      allowPalmClose: false,
    });
    detector.update([makeHand({ preset: 'open' })], ['Right'], 110, undefined, {
      widgetSelected: true,
      allowPalmClose: false,
    });

    // Make fist near selected widget -> fist-start after >= 130ms, ZERO palm-close!
    detector.update([makeHand({ preset: 'fist', cx: 0.5 })], ['Right'], 200, undefined, {
      widgetSelected: true,
      allowPalmClose: false,
    });
    let s = detector.update([makeHand({ preset: 'fist', cx: 0.5 })], ['Right'], 340, undefined, {
      widgetSelected: true,
      allowPalmClose: false,
    });
    expect(s.events.some((e) => e.type === 'palm-close')).toBe(false);
    expect(s.events.some((e) => e.type === 'fist-start')).toBe(true);

    // Drag fist across screen -> fist-move tracks centroid smoothly.
    const startX = s.fistCentroid!.x;
    s = detector.update([makeHand({ preset: 'fist', cx: 0.68 })], ['Right'], 420, undefined, {
      widgetSelected: true,
      allowPalmClose: false,
    });
    expect(s.events.some((e) => e.type === 'fist-move')).toBe(true);
    expect(s.fistCentroid!.x).toBeGreaterThan(startX);

    // Open hand slightly -> fist-end!
    s = detector.update([makeHand({ preset: 'relaxed', cx: 0.68 })], ['Right'], 500, undefined, {
      widgetSelected: true,
      allowPalmClose: false,
    });
    expect(s.events.some((e) => e.type === 'fist-end')).toBe(true);
    expect(s.events.some((e) => e.type === 'palm-close')).toBe(false);

    // Also: drifting fist even when `allowPalmClose: true` converts cleanly into fist-move, never collapsing.
    detector.update([makeHand({ preset: 'open', cx: 0.5 })], ['Right'], 1000, undefined, {
      widgetSelected: true,
      allowPalmClose: true,
    });
    detector.update([makeHand({ preset: 'open', cx: 0.5 })], ['Right'], 1110, undefined, {
      widgetSelected: true,
      allowPalmClose: true,
    });
    detector.update([makeHand({ preset: 'fist', cx: 0.5 })], ['Right'], 1200, undefined, {
      widgetSelected: true,
      allowPalmClose: true,
    });
    s = detector.update([makeHand({ preset: 'fist', cx: 0.62 })], ['Right'], 1350, undefined, {
      widgetSelected: true,
      allowPalmClose: true,
    });
    expect(s.events.some((e) => e.type === 'palm-close')).toBe(false);
    expect(s.events.some((e) => e.type === 'fist-start')).toBe(true);
  });

  it('detects double-tap via quick pinch pair and rejects slow holds or distant taps', () => {
    const detector = new HandGestureDetector();

    // Tap 1 (80ms duration).
    detector.update([makeHand({ cx: 0.5, pinchRatio: 0.28 })], ['Right'], 0);
    detector.update([makeHand({ cx: 0.5, pinchRatio: 0.60 })], ['Right'], 80);

    // Tap 2 (300ms after Tap 1, same location) -> emits double-tap!
    detector.update([makeHand({ cx: 0.52, pinchRatio: 0.28 })], ['Right'], 310);
    let s = detector.update([makeHand({ cx: 0.52, pinchRatio: 0.60 })], ['Right'], 380);
    expect(s.events.filter((e) => e.type === 'double-tap')).toHaveLength(1);

    // Long pinch hold (500ms, like corner resizing) + quick release must NOT trigger double-tap.
    detector.update([makeHand({ cx: 0.5, pinchRatio: 0.28 })], ['Right'], 1500);
    detector.update([makeHand({ cx: 0.5, pinchRatio: 0.60 })], ['Right'], 2000);
    detector.update([makeHand({ cx: 0.5, pinchRatio: 0.28 })], ['Right'], 2250);
    s = detector.update([makeHand({ cx: 0.5, pinchRatio: 0.60 })], ['Right'], 2320);
    expect(s.events.some((e) => e.type === 'double-tap')).toBe(false);

    // Distant second tap (> 0.14 normalized distance) must NOT pair.
    detector.update([makeHand({ cx: 0.2, pinchRatio: 0.28 })], ['Right'], 3000);
    detector.update([makeHand({ cx: 0.2, pinchRatio: 0.60 })], ['Right'], 3080);
    detector.update([makeHand({ cx: 0.55, pinchRatio: 0.28 })], ['Right'], 3300);
    s = detector.update([makeHand({ cx: 0.55, pinchRatio: 0.60 })], ['Right'], 3380);
    expect(s.events.some((e) => e.type === 'double-tap')).toBe(false);
  });

  it('detects double-tap via mid-air index poke impulses and rejects whole-hand waving', () => {
    const detector = new HandGestureDetector();

    // Baseline pointing frame.
    detector.update([makeHand({ preset: 'point', cx: 0.5, indexTipOffset: [-0.22, -1.0] })], ['Right'], 0);
    // Poke 1 out -> rebound.
    detector.update([makeHand({ preset: 'point', cx: 0.5, indexTipOffset: [-0.22, -0.78] })], ['Right'], 65);
    detector.update([makeHand({ preset: 'point', cx: 0.5, indexTipOffset: [-0.22, -0.98] })], ['Right'], 140);
    // Poke 2 out -> rebound (~240ms after Poke 1).
    detector.update([makeHand({ preset: 'point', cx: 0.5, indexTipOffset: [-0.22, -0.76] })], ['Right'], 300);
    let s = detector.update([makeHand({ preset: 'point', cx: 0.5, indexTipOffset: [-0.22, -0.98] })], ['Right'], 380);
    expect(s.events.filter((e) => e.type === 'double-tap')).toHaveLength(1);

    // Rapid whole-hand wave while pointing -> zero false double-taps.
    for (let i = 0; i < 8; i++) {
      s = detector.update(
        [makeHand({ preset: 'point', cx: 0.2 + i * 0.1, indexTipOffset: [-0.22, i % 2 === 0 ? -0.78 : -1.0] })],
        ['Right'],
        1500 + i * 65,
      );
      expect(s.events.some((e) => e.type === 'double-tap')).toBe(false);
    }
  });

  it('estimates metric hand depth accurately from palm chord and projection matrix', () => {
    const proj = [3.4641, 0, 0, 0, 0, 1.73205, 0, 0, 0, 0, -1, -1, 0, 0, -0.1, 0];
    const closeHand = makeHand({ scale: 1.0 });
    const dClose = estimateHandDepthM(closeHand, proj, 400, 800);
    expect(dClose).toBeCloseTo(0.381, 2);

    const farHand = makeHand({ scale: 0.5 });
    expect(estimateHandDepthM(farHand, proj, 400, 800)).toBeCloseTo(dClose * 2, 2);
    expect(estimateHandDepthM(makeHand({ scale: 4.0 }), proj, 400, 800)).toBe(0.16);
    expect(estimateHandDepthM(makeHand({ scale: 0.1 }), proj, 400, 800)).toBe(1.4);

    const dFallback = estimateHandDepthM(closeHand, null, 400, 800);
    expect(dFallback).toBeGreaterThan(0.25);
    expect(dFallback).toBeLessThan(0.6);

    const detector = new HandGestureDetector();
    const state = detector.update([closeHand], ['Right'], 0, {
      projMatrixElements: proj,
      viewportW: 400,
      viewportH: 800,
    });
    expect(state.cursor?.depthM).toBeCloseTo(0.381, 2);
  });

  it('emits two-hand-scale with accurate scaleRatio when both hands pinch', () => {
    const detector = new HandGestureDetector();

    let s = detector.update(
      [makeHand({ cx: 0.35, pinchRatio: 0.25 }), makeHand({ cx: 0.65, pinchRatio: 0.25 })],
      ['Left', 'Right'],
      0,
    );
    expect(s.events.find((e) => e.type === 'two-hand-scale')?.scaleRatio).toBeCloseTo(1.0, 2);

    s = detector.update(
      [makeHand({ cx: 0.20, pinchRatio: 0.25 }), makeHand({ cx: 0.80, pinchRatio: 0.25 })],
      ['Left', 'Right'],
      50,
    );
    expect(s.events.find((e) => e.type === 'two-hand-scale')?.scaleRatio).toBeCloseTo(2.0, 2);

    // Order swap keeps tracking cleanly.
    s = detector.update(
      [makeHand({ cx: 0.725, pinchRatio: 0.25 }), makeHand({ cx: 0.275, pinchRatio: 0.25 })],
      ['Right', 'Left'],
      100,
    );
    expect(s.events.find((e) => e.type === 'two-hand-scale')?.scaleRatio).toBeCloseTo(1.5, 2);

    s = detector.update(
      [makeHand({ cx: 0.275, pinchRatio: 0.70 }), makeHand({ cx: 0.725, pinchRatio: 0.25 })],
      ['Left', 'Right'],
      150,
    );
    expect(s.events.some((e) => e.type === 'two-hand-scale')).toBe(false);
  });

  it('smooths jittery cursor coordinates and resets cleanly when hand disappears', () => {
    const detector = new HandGestureDetector();
    const first = detector.update([makeHand({ cx: 0.50, pinchRatio: 0.60 })], ['Right'], 0);
    const x0 = first.cursor!.x;

    const jitter = detector.update([makeHand({ cx: 0.56, pinchRatio: 0.60 })], ['Right'], 16);
    expect(jitter.cursor!.x).toBeGreaterThan(x0);
    expect(jitter.cursor!.x).toBeLessThan(first.cursor!.x + 0.059);

    const empty = detector.update([], [], 50);
    expect(empty.cursor).toBeNull();
    expect(empty.pose).toBe('idle');
    expect(empty.events).toEqual([]);
  });
});
