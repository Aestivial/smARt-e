import { OneEuroScalar } from './oneEuroFilter';

export interface HandPoint {
  x: number;
  y: number;
  z: number;
}

export type HandPose = 'idle' | 'open-palm' | 'fist' | 'pinch' | 'point';

export type HandGestureType =
  | 'pinch-start'
  | 'pinch-move'
  | 'pinch-end'
  | 'double-tap'
  | 'palm-open'
  | 'palm-close'
  | 'fist-start'
  | 'fist-move'
  | 'fist-end'
  | 'two-hand-scale';

export interface HandGestureEvent {
  type: HandGestureType;
  x: number;
  y: number;
  scaleRatio?: number;
}

export interface HandCursorState {
  x: number;
  y: number;
  pinching: boolean;
  pinchStrength: number;
  /** Estimated metric depth from camera to palm center (meters), when projection info is provided. */
  depthM?: number;
}

export interface HandProjectionInfo {
  /** Column-major WebXR / Three.js projection matrix elements (reads [0] and [5]). */
  projMatrixElements: ArrayLike<number> | null;
  viewportW: number;
  viewportH: number;
}

export interface HandGestureContext {
  /** True when the scene is currently collapsed into the floating singularity Orb. */
  orbMode?: boolean;
  /** True when a widget is currently selected in table mode (enables fist-to-move). */
  widgetSelected?: boolean;
  /** When false (e.g., hand is near the selected widget), a fist prioritizes moving over collapsing. */
  allowPalmClose?: boolean;
}

export interface HandFrameState {
  landmarks: HandPoint[][];
  handedness: string[];
  cursor: HandCursorState | null;
  events: HandGestureEvent[];
  /** Primary hand's current gesture pose (used to highlight ONLY active gestures). */
  pose: HandPose;
  /** Per-hand pose aligned 1:1 with `landmarks`. */
  poses: HandPose[];
  /** Progress in [0, 1] for the active gesture highlight (e.g., palm hold, pinch charge, fist drag). */
  poseCharge: number;
  /** Smoothed palm center when primary hand is making a fist. */
  fistCentroid?: { x: number; y: number } | null;
}

export interface HandGestureDetectorOptions {
  /** Normalized thumb-index distance (relative to palm scale) below which pinch engages. */
  pinchEnter?: number;
  /** Normalized thumb-index distance above which pinch releases. */
  pinchExit?: number;
  /** Normalized distance used as 0% pinch strength for progressive charge feedback. */
  pinchOpenRef?: number;
  /** Hold duration (ms) to confirm an intentional open palm before emitting `palm-open`. */
  palmOpenHoldMs?: number;
  /** Minimum average adjacent fingertip spread (palm-scale units) required for `open-palm`. */
  openPalmMinSpread?: number;
  /** Window (ms) after seeing an open palm during which closing into a stationary fist triggers `palm-close`. */
  palmCloseWindowMs?: number;
  /** Stationary hold duration (ms) in a closed fist to emit `palm-close`. */
  palmCloseHoldMs?: number;
  /** Hold duration (ms) in a closed fist to engage `fist-start` when dragging a selected widget. */
  fistEngageMs?: number;
  /** Maximum normalized centroid drift allowed during a stationary `palm-close`. */
  palmCloseMaxDrift?: number;
  /** Minimum normalized cooldown (ms) between `palm-open` / `palm-close` Orb transitions. */
  orbCooldownMs?: number;
  /** Minimum gap (ms) between the two taps of a `double-tap`. */
  doubleTapMinGapMs?: number;
  /** Maximum gap (ms) between the two taps of a `double-tap`. */
  doubleTapMaxGapMs?: number;
  /** Maximum normalized screen distance between the two taps of a `double-tap`. */
  doubleTapMaxDist?: number;
  /** Minimum cooldown (ms) after emitting `double-tap`. */
  doubleTapCooldownMs?: number;
  /** Maximum duration (ms) of a single quick pinch-tap (longer pinches are resize grabs). */
  quickPinchMaxMs?: number;
  /** Minimum normalized palm scale (wrist 0 to middle MCP 9) to accept detections. */
  minPalmScale?: number;
  /** One-Euro filter minCutoff for cursor smoothing. */
  cursorMinCutoff?: number;
  /** One-Euro filter beta for responsive cursor velocity adaptation. */
  cursorBeta?: number;
}

const HAND_CONNECTIONS: ReadonlyArray<readonly [number, number]> = [
  [0, 1],
  [1, 2],
  [2, 3],
  [3, 4],
  [0, 5],
  [5, 6],
  [6, 7],
  [7, 8],
  [5, 9],
  [9, 10],
  [10, 11],
  [11, 12],
  [9, 13],
  [13, 14],
  [14, 15],
  [15, 16],
  [13, 17],
  [0, 17],
  [17, 18],
  [18, 19],
  [19, 20],
];

const LM_WRIST = 0;
const LM_THUMB_TIP = 4;
const LM_INDEX_MCP = 5;
const LM_INDEX_PIP = 6;
const LM_INDEX_TIP = 8;
const LM_MIDDLE_MCP = 9;
const LM_MIDDLE_PIP = 10;
const LM_MIDDLE_TIP = 12;
const LM_RING_MCP = 13;
const LM_RING_PIP = 14;
const LM_RING_TIP = 16;
const LM_PINKY_MCP = 17;
const LM_PINKY_PIP = 18;
const LM_PINKY_TIP = 20;
const REQUIRED_LANDMARKS = 21;

type FingerName = 'index' | 'middle' | 'ring' | 'pinky';
type FingerState = 'extended' | 'curled' | 'neutral';

interface TapRecord {
  tsMs: number;
  x: number;
  y: number;
  palmX: number;
  palmY: number;
  kind: 'pinch' | 'poke';
}

interface FingerFlags {
  thumb: boolean;
  index: FingerState;
  middle: FingerState;
  ring: FingerState;
  pinky: FingerState;
}

interface PerHandState {
  pinching: boolean;
  pinchStrength: number;
  pinchStartedMs: number | null;
  pinchStartX: number;
  pinchStartY: number;
  pinchMaxDrift: number;
  rawX: number;
  rawY: number;
  palmX: number;
  palmY: number;
  lastTsMs: number | null;
  fingers: FingerFlags;

  // Open-palm tracking (hysteresis + hold to prevent single-frame false opens).
  openPalmSinceMs: number | null;
  openPalmArmedMs: number | null; // Armed after brief confirm so quick open->close triggers palm-close.
  openPalmEmitted: boolean;

  // Fist / closing-palm tracking.
  fistSinceMs: number | null;
  fistAnchorX: number;
  fistAnchorY: number;
  fistStartedFromOpen: boolean;
  fistDragging: boolean;
  palmCloseEmitted: boolean;

  // Index-poke impulse detector for mid-air double-tap.
  prevIndexLocalX: number | null;
  prevIndexLocalY: number | null;
  prevPalmX: number | null;
  prevPalmY: number | null;
  prevPokeTsMs: number | null;
  pokePhase: 'idle' | 'out';
  pokePeakDisp: number;
  pokeStartMs: number;
  pokeStartLocalX: number;
  pokeStartLocalY: number;
  pokeStartPalmX: number;
  pokeStartPalmY: number;

  // Paired double-tap history.
  lastTap: TapRecord | null;

  pose: HandPose;
  poseCharge: number;
}

function createPerHandState(): PerHandState {
  return {
    pinching: false,
    pinchStrength: 0,
    pinchStartedMs: null,
    pinchStartX: 0.5,
    pinchStartY: 0.5,
    pinchMaxDrift: 0,
    rawX: 0.5,
    rawY: 0.5,
    palmX: 0.5,
    palmY: 0.5,
    lastTsMs: null,
    fingers: {
      thumb: false,
      index: 'neutral',
      middle: 'neutral',
      ring: 'neutral',
      pinky: 'neutral',
    },
    openPalmSinceMs: null,
    openPalmArmedMs: null,
    openPalmEmitted: false,
    fistSinceMs: null,
    fistAnchorX: 0.5,
    fistAnchorY: 0.5,
    fistStartedFromOpen: false,
    fistDragging: false,
    palmCloseEmitted: false,
    prevIndexLocalX: null,
    prevIndexLocalY: null,
    prevPalmX: null,
    prevPalmY: null,
    prevPokeTsMs: null,
    pokePhase: 'idle',
    pokePeakDisp: 0,
    pokeStartMs: 0,
    pokeStartLocalX: 0,
    pokeStartLocalY: 0,
    pokeStartPalmX: 0,
    pokeStartPalmY: 0,
    lastTap: null,
    pose: 'idle',
    poseCharge: 0,
  };
}

function dist2D(a: HandPoint, b: HandPoint): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function isValidHand(hand: HandPoint[] | undefined): hand is HandPoint[] {
  if (!hand || hand.length < REQUIRED_LANDMARKS) return false;
  for (let i = 0; i < REQUIRED_LANDMARKS; i++) {
    const p = hand[i];
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y) || !Number.isFinite(p.z)) {
      return false;
    }
  }
  return true;
}

function computePalmCenter(hand: HandPoint[]): { x: number; y: number } {
  const sumX =
    hand[LM_WRIST].x +
    hand[LM_INDEX_MCP].x +
    hand[LM_MIDDLE_MCP].x +
    hand[LM_RING_MCP].x +
    hand[LM_PINKY_MCP].x;
  const sumY =
    hand[LM_WRIST].y +
    hand[LM_INDEX_MCP].y +
    hand[LM_MIDDLE_MCP].y +
    hand[LM_RING_MCP].y +
    hand[LM_PINKY_MCP].y;
  return { x: sumX * 0.2, y: sumY * 0.2 };
}

function classifyFinger(
  prev: FingerState,
  hand: HandPoint[],
  mcpIdx: number,
  pipIdx: number,
  tipIdx: number,
  name: FingerName,
): FingerState {
  const wrist = hand[LM_WRIST];
  const dTip = dist2D(hand[tipIdx], wrist);
  const dPip = Math.max(1e-4, dist2D(hand[pipIdx], wrist));
  const dMcp = Math.max(1e-4, dist2D(hand[mcpIdx], wrist));

  const tipToMcp = dTip / dMcp;
  const tipToPip = dTip / dPip;

  const isOuter = name === 'ring' || name === 'pinky';
  const extMin = isOuter ? 1.44 : 1.50;
  const curlMax = isOuter ? 1.22 : 1.25;

  // Hysteresis deadband keeps relaxed/slightly curved fingers in their prior state or neutral.
  if (tipToMcp >= extMin && tipToPip >= 1.07) {
    return 'extended';
  }
  if (tipToMcp <= curlMax || tipToPip <= 1.00) {
    return 'curled';
  }
  if (prev === 'extended' && tipToMcp >= extMin - 0.10 && tipToPip >= 1.03) {
    return 'extended';
  }
  if (prev === 'curled' && tipToMcp <= curlMax + 0.08) {
    return 'curled';
  }
  return 'neutral';
}

function isThumbExtended(prev: boolean, hand: HandPoint[], palmScale: number): boolean {
  const dPinky = dist2D(hand[LM_THUMB_TIP], hand[LM_PINKY_MCP]) / palmScale;
  const dIndexMcp = dist2D(hand[LM_THUMB_TIP], hand[LM_INDEX_MCP]) / palmScale;
  const dMiddleMcp = dist2D(hand[LM_THUMB_TIP], hand[LM_MIDDLE_MCP]) / palmScale;

  if (dPinky >= 0.88 && dIndexMcp >= 0.36 && dMiddleMcp >= 0.56) {
    return true;
  }
  if (dPinky <= 0.76 || dMiddleMcp <= 0.46) {
    return false;
  }
  return prev;
}

const DEFAULT_HAND_DEPTH_M = 0.55;
const ADULT_PALM_CHORD_M = 0.088;
const FALLBACK_VFOV_RAD = (58 * Math.PI) / 180;

/**
 * Estimates metric distance (meters) from camera to palm center using real adult palm chord
 * (`wrist 0 -> middle MCP 9` ≈ 0.088 m) and WebXR projection matrix focal scales (`[0]`/`[5]`),
 * falling back to a 58° vertical FOV when projection info is unavailable.
 */
export function estimateHandDepthM(
  hand: HandPoint[],
  projMatrixElements: ArrayLike<number> | null,
  viewportW: number,
  viewportH: number,
): number {
  if (!hand || hand.length <= LM_MIDDLE_MCP) return DEFAULT_HAND_DEPTH_M;
  const wrist = hand[LM_WRIST];
  const mcp = hand[LM_MIDDLE_MCP];
  if (!wrist || !mcp) return DEFAULT_HAND_DEPTH_M;

  const dx = mcp.x - wrist.x;
  const dy = mcp.y - wrist.y;
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return DEFAULT_HAND_DEPTH_M;

  let rawDepth: number;
  const hasProj =
    projMatrixElements !== null &&
    projMatrixElements.length >= 6 &&
    Number.isFinite(projMatrixElements[0]) &&
    Number.isFinite(projMatrixElements[5]) &&
    Math.abs(projMatrixElements[0]) > 0.1 &&
    Math.abs(projMatrixElements[5]) > 0.1;

  if (hasProj) {
    const nx = (dx * 2) / Math.abs(projMatrixElements[0]);
    const ny = (dy * 2) / Math.abs(projMatrixElements[5]);
    const tanSpan = Math.hypot(nx, ny);
    if (tanSpan < 1e-4) return DEFAULT_HAND_DEPTH_M;
    rawDepth = ADULT_PALM_CHORD_M / tanSpan;
  } else {
    const w = Math.max(1, viewportW);
    const h = Math.max(1, viewportH);
    const chordPx = Math.hypot(dx * w, dy * h);
    if (chordPx < 1e-3) return DEFAULT_HAND_DEPTH_M;
    const fPx = (0.5 * h) / Math.tan(FALLBACK_VFOV_RAD * 0.5);
    rawDepth = (ADULT_PALM_CHORD_M * fPx) / chordPx;
  }

  if (!Number.isFinite(rawDepth)) return DEFAULT_HAND_DEPTH_M;
  return clamp(rawDepth, 0.16, 1.4);
}

/** Returns MediaPipe's standard 21-landmark hand bone index pairs. */
export function getHandConnections(): ReadonlyArray<readonly [number, number]> {
  return HAND_CONNECTIONS;
}

/**
 * Pure, deterministic hand gesture state machine calibrated for 12-30 Hz mobile AR and webcam feeds.
 *
 * Vocabulary:
 * - `palm-open`: opening palm outwards (all 5 digits extended + splayed, held >= 180ms) -> expand Orb
 * - `palm-close`: closing a recently-open palm inwards into a stationary fist -> collapse to Orb
 * - `double-tap`: two quick pinch-taps OR index-tip poke impulses within 160-680ms -> select widget
 * - `pinch-start/move/end`: thumb-index pinch with palm-scale hysteresis -> resize selected corner
 * - `fist-start/move/end`: sustained fist with smoothed palm centroid -> move selected widget
 * - `two-hand-scale`: dual-hand simultaneous pinch scaling
 */
export class HandGestureDetector {
  private readonly pinchEnter: number;
  private readonly pinchExit: number;
  private readonly pinchOpenRef: number;
  private readonly palmOpenHoldMs: number;
  private readonly openPalmMinSpread: number;
  private readonly palmCloseWindowMs: number;
  private readonly palmCloseHoldMs: number;
  private readonly fistEngageMs: number;
  private readonly palmCloseMaxDrift: number;
  private readonly orbCooldownMs: number;
  private readonly doubleTapMinGapMs: number;
  private readonly doubleTapMaxGapMs: number;
  private readonly doubleTapMaxDist: number;
  private readonly doubleTapCooldownMs: number;
  private readonly quickPinchMaxMs: number;
  private readonly minPalmScale: number;

  private readonly cursorFilterX: OneEuroScalar;
  private readonly cursorFilterY: OneEuroScalar;
  private readonly fistFilterX: OneEuroScalar;
  private readonly fistFilterY: OneEuroScalar;
  private readonly handStates = new Map<string, PerHandState>();

  private activeCursorKey: string | null = null;
  private lastCursorPinching = false;
  private lastCursorFistDragging = false;
  private lastOrbMs = Number.NEGATIVE_INFINITY;
  private lastDoubleTapMs = Number.NEGATIVE_INFINITY;
  private twoHandRefDist: number | null = null;

  constructor(opts: HandGestureDetectorOptions = {}) {
    this.pinchEnter = opts.pinchEnter ?? 0.34;
    this.pinchExit = opts.pinchExit ?? 0.46;
    this.pinchOpenRef = opts.pinchOpenRef ?? 0.95;
    this.palmOpenHoldMs = opts.palmOpenHoldMs ?? 180;
    this.openPalmMinSpread = opts.openPalmMinSpread ?? 0.24;
    this.palmCloseWindowMs = opts.palmCloseWindowMs ?? 1100;
    this.palmCloseHoldMs = opts.palmCloseHoldMs ?? 170;
    this.fistEngageMs = opts.fistEngageMs ?? 130;
    this.palmCloseMaxDrift = opts.palmCloseMaxDrift ?? 0.055;
    this.orbCooldownMs = opts.orbCooldownMs ?? 850;
    this.doubleTapMinGapMs = opts.doubleTapMinGapMs ?? 150;
    this.doubleTapMaxGapMs = opts.doubleTapMaxGapMs ?? 680;
    this.doubleTapMaxDist = opts.doubleTapMaxDist ?? 0.14;
    this.doubleTapCooldownMs = opts.doubleTapCooldownMs ?? 600;
    this.quickPinchMaxMs = opts.quickPinchMaxMs ?? 380;
    this.minPalmScale = opts.minPalmScale ?? 0.02;

    const minCutoff = opts.cursorMinCutoff ?? 2.1;
    const beta = opts.cursorBeta ?? 0.24;
    this.cursorFilterX = new OneEuroScalar(minCutoff, beta, 1.0);
    this.cursorFilterY = new OneEuroScalar(minCutoff, beta, 1.0);
    this.fistFilterX = new OneEuroScalar(1.6, 0.28, 1.0);
    this.fistFilterY = new OneEuroScalar(1.6, 0.28, 1.0);
  }

  /** Reset all gesture histories, smoothing filters, and cooldowns. */
  reset(): void {
    this.handStates.clear();
    this.cursorFilterX.reset();
    this.cursorFilterY.reset();
    this.fistFilterX.reset();
    this.fistFilterY.reset();
    this.activeCursorKey = null;
    this.lastCursorPinching = false;
    this.lastCursorFistDragging = false;
    this.lastOrbMs = Number.NEGATIVE_INFINITY;
    this.lastDoubleTapMs = Number.NEGATIVE_INFINITY;
    this.twoHandRefDist = null;
  }

  /**
   * Process one frame of hand landmarks at timestamp `tsMs` (milliseconds).
   * Pass optional `projInfo` for metric depth and `ctx` to coordinate fist-move vs palm-close.
   */
  update(
    landmarks: HandPoint[][],
    handedness: string[],
    tsMs: number,
    projInfo?: HandProjectionInfo,
    ctx: HandGestureContext = {},
  ): HandFrameState {
    const events: HandGestureEvent[] = [];
    const safeTsMs = Number.isFinite(tsMs) ? tsMs : 0;
    const poses: HandPose[] = new Array(landmarks.length).fill('idle');

    const orbMode = Boolean(ctx.orbMode);
    const widgetSelected = Boolean(ctx.widgetSelected);
    const allowPalmClose = ctx.allowPalmClose ?? true;

    const validIndices: number[] = [];
    for (let i = 0; i < landmarks.length; i++) {
      if (isValidHand(landmarks[i])) {
        validIndices.push(i);
      }
    }

    const keys = this.assignHandKeys(validIndices, handedness);
    const seenKeys = new Set<string>(keys);

    for (const existingKey of Array.from(this.handStates.keys())) {
      if (!seenKeys.has(existingKey)) {
        this.handStates.delete(existingKey);
      }
    }

    const processed: Array<{
      slotIdx: number;
      key: string;
      handedness: string;
      hand: HandPoint[];
      state: PerHandState;
      pinchEntered: boolean;
      pinchExited: boolean;
      fistEntered: boolean;
      fistExited: boolean;
    }> = [];

    for (let v = 0; v < validIndices.length; v++) {
      const idx = validIndices[v];
      const hand = landmarks[idx];
      const key = keys[v];
      const label = handedness[idx] ?? '';
      const palmScale = dist2D(hand[LM_WRIST], hand[LM_MIDDLE_MCP]);
      if (palmScale < this.minPalmScale) {
        this.handStates.delete(key);
        continue;
      }

      let st = this.handStates.get(key);
      if (!st) {
        st = createPerHandState();
        this.handStates.set(key, st);
      }

      // Reset temporal state if timestamp regressed (stream restart / video seek).
      if (st.lastTsMs !== null && safeTsMs < st.lastTsMs) {
        st.openPalmSinceMs = null;
        st.openPalmArmedMs = null;
        st.openPalmEmitted = false;
        st.fistSinceMs = null;
        st.fistDragging = false;
        st.palmCloseEmitted = false;
        st.pinchStartedMs = null;
        st.lastTap = null;
        st.pokePhase = 'idle';
        st.prevPokeTsMs = null;
        this.lastOrbMs = Number.NEGATIVE_INFINITY;
        this.lastDoubleTapMs = Number.NEGATIVE_INFINITY;
        this.cursorFilterX.reset();
        this.cursorFilterY.reset();
        this.fistFilterX.reset();
        this.fistFilterY.reset();
      }
      st.lastTsMs = safeTsMs;

      const thumbTip = hand[LM_THUMB_TIP];
      const indexTip = hand[LM_INDEX_TIP];
      const palmCenter = computePalmCenter(hand);
      st.palmX = palmCenter.x;
      st.palmY = palmCenter.y;

      // 1) Scale-invariant finger extension classification with hysteresis.
      const prevFingers = st.fingers;
      const indexState = classifyFinger(prevFingers.index, hand, LM_INDEX_MCP, LM_INDEX_PIP, LM_INDEX_TIP, 'index');
      const middleState = classifyFinger(prevFingers.middle, hand, LM_MIDDLE_MCP, LM_MIDDLE_PIP, LM_MIDDLE_TIP, 'middle');
      const ringState = classifyFinger(prevFingers.ring, hand, LM_RING_MCP, LM_RING_PIP, LM_RING_TIP, 'ring');
      const pinkyState = classifyFinger(prevFingers.pinky, hand, LM_PINKY_MCP, LM_PINKY_PIP, LM_PINKY_TIP, 'pinky');
      const thumbExt = isThumbExtended(prevFingers.thumb, hand, palmScale);
      st.fingers = {
        thumb: thumbExt,
        index: indexState,
        middle: middleState,
        ring: ringState,
        pinky: pinkyState,
      };

      const avgSpread =
        (dist2D(hand[LM_INDEX_TIP], hand[LM_MIDDLE_TIP]) +
          dist2D(hand[LM_MIDDLE_TIP], hand[LM_RING_TIP]) +
          dist2D(hand[LM_RING_TIP], hand[LM_PINKY_TIP])) /
        (3 * palmScale);

      // 2) Thumb-index pinch with palm-scale hysteresis.
      const pinchRatio = dist2D(thumbTip, indexTip) / palmScale;
      const denom = Math.max(0.01, this.pinchOpenRef - this.pinchEnter);
      st.pinchStrength = clamp((this.pinchOpenRef - pinchRatio) / denom, 0, 1);
      st.rawX = (thumbTip.x + indexTip.x) * 0.5;
      st.rawY = (thumbTip.y + indexTip.y) * 0.5;

      const allFourCurled =
        indexState === 'curled' &&
        middleState === 'curled' &&
        ringState === 'curled' &&
        pinkyState === 'curled';

      const wasPinching = st.pinching;
      // Suppress false pinches inside a tightly closed fist (thumb naturally nears index knuckle/tip).
      if (!wasPinching && !allFourCurled && pinchRatio < this.pinchEnter) {
        st.pinching = true;
      } else if (wasPinching && (pinchRatio > this.pinchExit || allFourCurled)) {
        st.pinching = false;
      }

      const pinchEntered = !wasPinching && st.pinching;
      const pinchExited = wasPinching && !st.pinching;

      // Track quick pinch-tap candidate (short duration + minimal drift).
      if (pinchEntered) {
        st.pinchStartedMs = safeTsMs;
        st.pinchStartX = st.rawX;
        st.pinchStartY = st.rawY;
        st.pinchMaxDrift = 0;
      } else if (st.pinching) {
        const drift = Math.hypot(st.rawX - st.pinchStartX, st.rawY - st.pinchStartY);
        if (drift > st.pinchMaxDrift) st.pinchMaxDrift = drift;
      } else if (pinchExited && st.pinchStartedMs !== null) {
        const durMs = safeTsMs - st.pinchStartedMs;
        if (durMs >= 20 && durMs <= this.quickPinchMaxMs && st.pinchMaxDrift <= 0.065) {
          this.registerTap(st, safeTsMs, st.rawX, st.rawY, 'pinch', events);
        }
        st.pinchStartedMs = null;
        st.pinchMaxDrift = 0;
      }

      // 3) Open-palm pose (all 5 digits extended + splayed, not pinching).
      const isRawOpenPalm =
        !st.pinching &&
        thumbExt &&
        indexState === 'extended' &&
        middleState === 'extended' &&
        ringState === 'extended' &&
        pinkyState === 'extended' &&
        avgSpread >= this.openPalmMinSpread;

      if (isRawOpenPalm) {
        if (st.openPalmSinceMs === null) {
          st.openPalmSinceMs = safeTsMs;
          st.openPalmEmitted = false;
        }
        const heldMs = safeTsMs - st.openPalmSinceMs;
        // Arm closing-palm quickly (~100ms) so brisk open->close feels effortless.
        if (heldMs >= 90) {
          st.openPalmArmedMs = safeTsMs;
        }
        if (heldMs >= this.palmOpenHoldMs) {
          st.lastTap = null;
          st.pokePhase = 'idle';
          if (
            ctx.orbMode !== false &&
            !st.openPalmEmitted &&
            safeTsMs - this.lastOrbMs >= this.orbCooldownMs
          ) {
            st.openPalmEmitted = true;
            this.lastOrbMs = safeTsMs;
            events.push({ type: 'palm-open', x: palmCenter.x, y: palmCenter.y });
          }
        }
      } else {
        st.openPalmSinceMs = null;
        st.openPalmEmitted = false;
      }

      // 4) Fist & closing-palm inward state machine.
      const isRawFist = allFourCurled && !isRawOpenPalm && !st.pinching;
      let fistEntered = false;
      let fistExited = false;

      if (isRawFist) {
        const hadRecentOpen =
          st.openPalmArmedMs !== null && safeTsMs - st.openPalmArmedMs <= this.palmCloseWindowMs;

        if (st.fistSinceMs === null) {
          st.fistSinceMs = safeTsMs;
          st.fistAnchorX = palmCenter.x;
          st.fistAnchorY = palmCenter.y;
          st.fistStartedFromOpen = hadRecentOpen;
          st.palmCloseEmitted = false;
          st.fistDragging = false;
          st.lastTap = null;
          st.pokePhase = 'idle';
        }

        const heldMs = safeTsMs - st.fistSinceMs;
        const drift = Math.hypot(palmCenter.x - st.fistAnchorX, palmCenter.y - st.fistAnchorY);
        const canDragSelected = !orbMode && widgetSelected;

        // Disambiguate closing palm (collapse Orb) vs fist-drag (move selected widget):
        // - If dragging a selected widget and hand is near it (`!allowPalmClose`) or moved past drift,
        //   lock into fist-drag and suppress palm-close completely.
        // - If we saw an open palm recently AND the fist stays stationary AND palm-close is allowed,
        //   emit `palm-close` to collapse the table into the floating Orb!
        const wantsPalmClose =
          !orbMode &&
          !st.fistDragging &&
          !st.palmCloseEmitted &&
          st.fistStartedFromOpen &&
          allowPalmClose &&
          drift <= this.palmCloseMaxDrift &&
          safeTsMs - this.lastOrbMs >= this.orbCooldownMs;

        if (wantsPalmClose) {
          const closeWaitMs = widgetSelected ? this.palmCloseHoldMs + 50 : this.palmCloseHoldMs;
          if (heldMs >= closeWaitMs) {
            st.palmCloseEmitted = true;
            st.openPalmArmedMs = null;
            this.lastOrbMs = safeTsMs;
            events.push({ type: 'palm-close', x: palmCenter.x, y: palmCenter.y });
          }
        } else if (
          canDragSelected &&
          !st.palmCloseEmitted &&
          !st.fistDragging &&
          heldMs >= this.fistEngageMs &&
          (!st.fistStartedFromOpen || !allowPalmClose || drift > this.palmCloseMaxDrift)
        ) {
          st.fistDragging = true;
          fistEntered = true;
        }
      } else {
        if (st.fistDragging) {
          fistExited = true;
        }
        st.fistSinceMs = null;
        st.fistDragging = false;
        st.fistStartedFromOpen = false;
        st.palmCloseEmitted = false;
      }

      // 5) Index-finger mid-air poke detector (for double-tapping a widget without pinching).
      const isPointing =
        !st.pinching &&
        !isRawFist &&
        !isRawOpenPalm &&
        indexState === 'extended' &&
        (middleState !== 'extended' || ringState !== 'extended' || pinkyState !== 'extended');

      const localIdxX = (indexTip.x - hand[LM_WRIST].x) / palmScale;
      const localIdxY = (indexTip.y - hand[LM_WRIST].y) / palmScale;
      if (isPointing && st.prevPokeTsMs !== null && safeTsMs > st.prevPokeTsMs) {
        const dtSec = Math.min(0.15, (safeTsMs - st.prevPokeTsMs) / 1000);
        const palmStep = Math.hypot(
          palmCenter.x - (st.prevPalmX ?? palmCenter.x),
          palmCenter.y - (st.prevPalmY ?? palmCenter.y),
        );
        const palmSpeed = palmStep / dtSec;

        if (palmSpeed > 1.2) {
          // Whole hand is waving/translating rapidly -> cancel poke candidate.
          st.pokePhase = 'idle';
        } else if (st.pokePhase === 'idle') {
          const idxSpeed =
            Math.hypot(
              localIdxX - (st.prevIndexLocalX ?? localIdxX),
              localIdxY - (st.prevIndexLocalY ?? localIdxY),
            ) / dtSec;
          if (idxSpeed >= 1.25) {
            st.pokePhase = 'out';
            st.pokeStartMs = safeTsMs;
            st.pokeStartLocalX = st.prevIndexLocalX ?? localIdxX;
            st.pokeStartLocalY = st.prevIndexLocalY ?? localIdxY;
            st.pokePeakDisp = Math.hypot(localIdxX - st.pokeStartLocalX, localIdxY - st.pokeStartLocalY);
            st.pokeStartPalmX = palmCenter.x;
            st.pokeStartPalmY = palmCenter.y;
          }
        } else {
          const disp = Math.hypot(localIdxX - st.pokeStartLocalX, localIdxY - st.pokeStartLocalY);
          const palmDrift = Math.hypot(palmCenter.x - st.pokeStartPalmX, palmCenter.y - st.pokeStartPalmY);
          const elapsedMs = safeTsMs - st.pokeStartMs;
          if (disp > st.pokePeakDisp) st.pokePeakDisp = disp;

          if (elapsedMs > 380 || palmDrift > 0.065) {
            st.pokePhase = 'idle';
          } else if (st.pokePeakDisp >= 0.14 && disp <= st.pokePeakDisp * 0.55) {
            // Sharp poke out & rebound -> register one tap at index tip.
            this.registerTap(st, safeTsMs, indexTip.x, indexTip.y, 'poke', events);
            st.pokePhase = 'idle';
          }
        }
      } else if (!isPointing) {
        st.pokePhase = 'idle';
      }

      st.prevIndexLocalX = localIdxX;
      st.prevIndexLocalY = localIdxY;
      st.prevPalmX = palmCenter.x;
      st.prevPalmY = palmCenter.y;
      st.prevPokeTsMs = safeTsMs;

      // 6) Assign active pose & highlight charge for the translucent glove overlay.
      if (st.pinching) {
        st.pose = 'pinch';
        st.poseCharge = Math.max(0.45, st.pinchStrength);
      } else if (isRawFist) {
        st.pose = 'fist';
        if (st.fistDragging) {
          st.poseCharge = 1.0;
        } else if (st.fistSinceMs !== null) {
          st.poseCharge = clamp((safeTsMs - st.fistSinceMs) / Math.max(1, this.palmCloseHoldMs), 0.25, 1.0);
        } else {
          st.poseCharge = 0.4;
        }
      } else if (isRawOpenPalm) {
        st.pose = 'open-palm';
        st.poseCharge =
          st.openPalmSinceMs !== null
            ? clamp((safeTsMs - st.openPalmSinceMs) / Math.max(1, this.palmOpenHoldMs), 0.25, 1.0)
            : 0.4;
      } else if (isPointing) {
        st.pose = 'point';
        st.poseCharge = 0.55;
      } else {
        st.pose = 'idle';
        st.poseCharge = st.pinchStrength > 0.32 ? st.pinchStrength * 0.5 : 0;
      }
      poses[idx] = st.pose;

      processed.push({
        slotIdx: idx,
        key,
        handedness: label,
        hand,
        state: st,
        pinchEntered,
        pinchExited,
        fistEntered,
        fistExited,
      });
    }

    // 7) Choose primary cursor hand (prefer active pinch or fist drag, then previous primary, then Right, then first).
    const primary = this.selectPrimaryHand(processed);
    let cursor: HandCursorState | null = null;
    let primaryPose: HandPose = 'idle';
    let primaryCharge = 0;
    let fistCentroid: { x: number; y: number } | null = null;

    if (primary) {
      if (this.activeCursorKey !== primary.key) {
        if (this.activeCursorKey !== null && this.lastCursorPinching) {
          events.push({ type: 'pinch-end', x: primary.state.rawX, y: primary.state.rawY });
        }
        if (this.activeCursorKey !== null && this.lastCursorFistDragging) {
          events.push({ type: 'fist-end', x: primary.state.palmX, y: primary.state.palmY });
        }
        this.cursorFilterX.reset();
        this.cursorFilterY.reset();
        this.fistFilterX.reset();
        this.fistFilterY.reset();
        this.activeCursorKey = primary.key;
      }

      const tsSec = safeTsMs / 1000;
      const fx = this.cursorFilterX.filter(primary.state.rawX, tsSec);
      const fy = this.cursorFilterY.filter(primary.state.rawY, tsSec);

      cursor = {
        x: fx,
        y: fy,
        pinching: primary.state.pinching,
        pinchStrength: primary.state.pinchStrength,
      };
      if (projInfo) {
        cursor.depthM = estimateHandDepthM(
          primary.hand,
          projInfo.projMatrixElements,
          projInfo.viewportW,
          projInfo.viewportH,
        );
      }

      primaryPose = primary.state.pose;
      primaryCharge = primary.state.poseCharge;

      if (primary.state.pose === 'fist') {
        fistCentroid = {
          x: this.fistFilterX.filter(primary.state.palmX, tsSec),
          y: this.fistFilterY.filter(primary.state.palmY, tsSec),
        };
      } else {
        this.fistFilterX.reset();
        this.fistFilterY.reset();
      }

      if (primary.pinchEntered) {
        events.push({ type: 'pinch-start', x: fx, y: fy });
      } else if (primary.state.pinching) {
        events.push({ type: 'pinch-move', x: fx, y: fy });
      } else if (primary.pinchExited) {
        events.push({ type: 'pinch-end', x: fx, y: fy });
      }
      this.lastCursorPinching = primary.state.pinching;

      if (primary.fistEntered) {
        const fc = fistCentroid ?? { x: primary.state.palmX, y: primary.state.palmY };
        events.push({ type: 'fist-start', x: fc.x, y: fc.y });
      } else if (primary.state.fistDragging) {
        const fc = fistCentroid ?? { x: primary.state.palmX, y: primary.state.palmY };
        events.push({ type: 'fist-move', x: fc.x, y: fc.y });
      } else if (primary.fistExited) {
        events.push({ type: 'fist-end', x: primary.state.palmX, y: primary.state.palmY });
      }
      this.lastCursorFistDragging = primary.state.fistDragging;
    } else {
      this.activeCursorKey = null;
      this.lastCursorPinching = false;
      this.lastCursorFistDragging = false;
      this.cursorFilterX.reset();
      this.cursorFilterY.reset();
      this.fistFilterX.reset();
      this.fistFilterY.reset();
    }

    // 8) Two-hand simultaneous pinch scale.
    const pinchingHands = processed.filter((p) => p.state.pinching);
    if (pinchingHands.length >= 2) {
      const a = pinchingHands[0].state;
      const b = pinchingHands[1].state;
      const curDist = Math.max(1e-4, Math.hypot(a.rawX - b.rawX, a.rawY - b.rawY));
      if (this.twoHandRefDist === null) {
        this.twoHandRefDist = curDist;
      }
      a.lastTap = null;
      b.lastTap = null;
      events.push({
        type: 'two-hand-scale',
        x: (a.rawX + b.rawX) * 0.5,
        y: (a.rawY + b.rawY) * 0.5,
        scaleRatio: clamp(curDist / this.twoHandRefDist, 0.25, 4.0),
      });
    } else {
      this.twoHandRefDist = null;
    }

    return {
      landmarks,
      handedness,
      cursor,
      events,
      pose: primaryPose,
      poses,
      poseCharge: primaryCharge,
      fistCentroid,
    };
  }

  private registerTap(
    st: PerHandState,
    tsMs: number,
    x: number,
    y: number,
    kind: 'pinch' | 'poke',
    events: HandGestureEvent[],
  ): void {
    const prev = st.lastTap;
    if (prev && prev.kind === kind) {
      const gapMs = tsMs - prev.tsMs;
      const tapDist = Math.hypot(x - prev.x, y - prev.y);
      const palmDist = Math.hypot(st.palmX - prev.palmX, st.palmY - prev.palmY);
      const cooldownOk = tsMs - this.lastDoubleTapMs >= this.doubleTapCooldownMs;
      if (
        cooldownOk &&
        gapMs >= this.doubleTapMinGapMs &&
        gapMs <= this.doubleTapMaxGapMs &&
        tapDist <= this.doubleTapMaxDist &&
        palmDist <= 0.085
      ) {
        this.lastDoubleTapMs = tsMs;
        st.lastTap = null;
        events.push({
          type: 'double-tap',
          x: (prev.x + x) * 0.5,
          y: (prev.y + y) * 0.5,
        });
        return;
      }
    }
    st.lastTap = { tsMs, x, y, palmX: st.palmX, palmY: st.palmY, kind };
  }

  private assignHandKeys(validIndices: number[], handedness: string[]): string[] {
    const labelCounts = new Map<string, number>();
    for (const idx of validIndices) {
      const label = handedness[idx];
      if (label) {
        labelCounts.set(label, (labelCounts.get(label) ?? 0) + 1);
      }
    }

    return validIndices.map((idx, slot) => {
      const label = handedness[idx];
      if (label && labelCounts.get(label) === 1) {
        return `hand:${label}`;
      }
      return `slot:${slot}`;
    });
  }

  private selectPrimaryHand(
    hands: Array<{
      slotIdx: number;
      key: string;
      handedness: string;
      hand: HandPoint[];
      state: PerHandState;
      pinchEntered: boolean;
      pinchExited: boolean;
      fistEntered: boolean;
      fistExited: boolean;
    }>,
  ) {
    if (hands.length === 0) return null;

    if (this.activeCursorKey) {
      const current = hands.find((h) => h.key === this.activeCursorKey);
      if (current && (current.state.pinching || current.pinchExited || current.state.fistDragging || current.fistExited)) {
        return current;
      }
    }

    const activeDrag = hands.find((h) => h.state.fistDragging || h.state.pinching);
    if (activeDrag) return activeDrag;

    if (this.activeCursorKey) {
      const current = hands.find((h) => h.key === this.activeCursorKey);
      if (current) return current;
    }

    return hands.find((h) => h.handedness.toLowerCase() === 'right') ?? hands[0];
  }
}
