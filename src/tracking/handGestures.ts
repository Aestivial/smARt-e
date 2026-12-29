import { OneEuroScalar } from './oneEuroFilter';

export interface HandPoint {
  x: number;
  y: number;
  z: number;
}

export type HandGestureType = 'pinch-start' | 'pinch-move' | 'pinch-end' | 'snap' | 'two-hand-scale';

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

export interface HandFrameState {
  landmarks: HandPoint[][];
  handedness: string[];
  cursor: HandCursorState | null;
  events: HandGestureEvent[];
  /** True while a hand has armed middle-to-thumb contact or is inside the post-contact snap window. */
  snapArmed?: boolean;
  /** Visual snap readiness/charge normalized in [0, 1]. */
  snapCharge?: number;
}

export interface HandGestureDetectorOptions {
  /** Normalized thumb-index distance (relative to palm scale) below which pinch engages. */
  pinchEnter?: number;
  /** Normalized thumb-index distance above which pinch releases. */
  pinchExit?: number;
  /** Normalized distance used as 0% pinch strength for progressive charge feedback. */
  pinchOpenRef?: number;
  /** Normalized middle-thumb contact distance that arms the snap state machine. */
  snapContactDist?: number;
  /** Maximum elapsed time (ms) from losing middle-thumb contact to completing a snap. */
  snapWindowMs?: number;
  /** Global refractory cooldown (ms) between emitted snap events. */
  snapCooldownMs?: number;
  /** Minimum middle-to-thumb separation increase (in palm-scale units) for a snap. */
  snapMinSepDelta?: number;
  /** Minimum relative middle-to-thumb separation velocity (palm-scale units / sec). */
  snapVelocityThreshold?: number;
  /** Minimum inward travel toward wrist/palm base (palm-scale units) so hand-open is rejected. */
  snapMinInwardDrop?: number;
  /** Minimum middle-to-wrist distance drop (palm-scale units) during snap motion. */
  snapMinWristDrop?: number;
  /** Minimum normalized palm scale (wrist 0 to middle MCP 9) to accept detections. */
  minPalmScale?: number;
  /** One-Euro filter minCutoff for cursor smoothing. */
  cursorMinCutoff?: number;
  /** One-Euro filter beta for responsive cursor velocity adaptation. */
  cursorBeta?: number;
}

const HAND_CONNECTIONS: ReadonlyArray<readonly [number, number]> = [
  // Thumb
  [0, 1],
  [1, 2],
  [2, 3],
  [3, 4],
  // Index
  [0, 5],
  [5, 6],
  [6, 7],
  [7, 8],
  // Middle + palm arch
  [5, 9],
  [9, 10],
  [10, 11],
  [11, 12],
  // Ring + palm arch
  [9, 13],
  [13, 14],
  [14, 15],
  [15, 16],
  // Pinky + palm arch
  [13, 17],
  [0, 17],
  [17, 18],
  [18, 19],
  [19, 20],
];

const LM_WRIST = 0;
const LM_THUMB_CMC = 1;
const LM_THUMB_TIP = 4;
const LM_INDEX_TIP = 8;
const LM_MIDDLE_MCP = 9;
const LM_MIDDLE_TIP = 12;
const LM_RING_MCP = 13;
const REQUIRED_LANDMARKS = 21;

interface SnapContactSample {
  tsMs: number;
  m2t: number;
  m2w: number;
  m2cmc: number;
  m2r: number;
  m2axis: number;
}

interface PerHandState {
  pinching: boolean;
  pinchStrength: number;
  rawX: number;
  rawY: number;
  lastTsMs: number | null;
  snapArmed: boolean;
  snapContact: SnapContactSample | null;
  snapPrevM2t: number | null;
  snapPrevTsMs: number | null;
}

function createPerHandState(): PerHandState {
  return {
    pinching: false,
    pinchStrength: 0,
    rawX: 0.5,
    rawY: 0.5,
    lastTsMs: null,
    snapArmed: false,
    snapContact: null,
    snapPrevM2t: null,
    snapPrevTsMs: null,
  };
}

function dist2D(a: HandPoint, b: HandPoint): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** Perpendicular distance from point p to the infinite line through a and b. */
function distPointToLine2D(p: HandPoint, a: HandPoint, b: HandPoint): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return dist2D(p, a);
  return Math.abs(dy * p.x - dx * p.y + b.x * a.y - b.y * a.x) / len;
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

/** Returns MediaPipe's standard 21-landmark hand wireframe bone index pairs. */
export function getHandConnections(): ReadonlyArray<readonly [number, number]> {
  return HAND_CONNECTIONS;
}

/**
 * Pure, deterministic hand gesture state machine.
 * Normalizes distances by palm scale (wrist 0 -> middle MCP 9) so thresholds stay
 * invariant across camera distances, and smooths the primary cursor with OneEuroScalar.
 */
export class HandGestureDetector {
  private readonly pinchEnter: number;
  private readonly pinchExit: number;
  private readonly pinchOpenRef: number;
  private readonly snapContactDist: number;
  private readonly snapWindowMs: number;
  private readonly snapCooldownMs: number;
  private readonly snapMinSepDelta: number;
  private readonly snapVelocityThreshold: number;
  private readonly snapMinInwardDrop: number;
  private readonly snapMinWristDrop: number;
  private readonly minPalmScale: number;

  private readonly cursorFilterX: OneEuroScalar;
  private readonly cursorFilterY: OneEuroScalar;
  private readonly handStates = new Map<string, PerHandState>();

  private activeCursorKey: string | null = null;
  private lastCursorPinching = false;
  private lastSnapMs = Number.NEGATIVE_INFINITY;
  private twoHandRefDist: number | null = null;

  constructor(opts: HandGestureDetectorOptions = {}) {
    this.pinchEnter = opts.pinchEnter ?? 0.36;
    this.pinchExit = opts.pinchExit ?? 0.48;
    this.pinchOpenRef = opts.pinchOpenRef ?? 0.95;
    // Tuned for 12-18 Hz mobile rear WebXR AR camera frames (dt ~55-90ms).
    this.snapContactDist = opts.snapContactDist ?? 0.48;
    this.snapWindowMs = opts.snapWindowMs ?? 380;
    this.snapCooldownMs = opts.snapCooldownMs ?? 650;
    this.snapMinSepDelta = opts.snapMinSepDelta ?? 0.22;
    this.snapVelocityThreshold = opts.snapVelocityThreshold ?? 2.0;
    this.snapMinInwardDrop = opts.snapMinInwardDrop ?? 0.14;
    this.snapMinWristDrop = opts.snapMinWristDrop ?? 0.08;
    this.minPalmScale = opts.minPalmScale ?? 0.02;

    const minCutoff = opts.cursorMinCutoff ?? 2.1;
    const beta = opts.cursorBeta ?? 0.24;
    this.cursorFilterX = new OneEuroScalar(minCutoff, beta, 1.0);
    this.cursorFilterY = new OneEuroScalar(minCutoff, beta, 1.0);
  }

  /** Reset all gesture histories, smoothing filters, and cooldowns. */
  reset(): void {
    this.handStates.clear();
    this.cursorFilterX.reset();
    this.cursorFilterY.reset();
    this.activeCursorKey = null;
    this.lastCursorPinching = false;
    this.lastSnapMs = Number.NEGATIVE_INFINITY;
    this.twoHandRefDist = null;
  }

  /**
   * Process one frame of hand landmarks at timestamp `tsMs` (milliseconds).
   * Optionally supply projection metadata to populate `cursor.depthM`.
   */
  update(
    landmarks: HandPoint[][],
    handedness: string[],
    tsMs: number,
    projInfo?: HandProjectionInfo,
  ): HandFrameState {
    const events: HandGestureEvent[] = [];
    const safeTsMs = Number.isFinite(tsMs) ? tsMs : 0;
    let snapArmed = false;
    let snapCharge = 0;

    // Collect valid hands and build stable tracking keys (avoid cross-talk when MediaPipe swaps order).
    const validIndices: number[] = [];
    for (let i = 0; i < landmarks.length; i++) {
      if (isValidHand(landmarks[i])) {
        validIndices.push(i);
      }
    }

    const keys = this.assignHandKeys(validIndices, handedness);
    const seenKeys = new Set<string>(keys);

    // Prune hands no longer visible so re-entering hands start clean.
    for (const existingKey of Array.from(this.handStates.keys())) {
      if (!seenKeys.has(existingKey)) {
        this.handStates.delete(existingKey);
      }
    }

    const processed: Array<{
      key: string;
      handedness: string;
      hand: HandPoint[];
      state: PerHandState;
      pinchEntered: boolean;
      pinchExited: boolean;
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

      // Reset temporal state if timestamp regressed (e.g., stream restart or video seek).
      if (st.lastTsMs !== null && safeTsMs < st.lastTsMs) {
        st.snapArmed = false;
        st.snapContact = null;
        st.snapPrevM2t = null;
        st.snapPrevTsMs = null;
        this.lastSnapMs = Number.NEGATIVE_INFINITY;
        this.cursorFilterX.reset();
        this.cursorFilterY.reset();
      }
      st.lastTsMs = safeTsMs;

      const thumbTip = hand[LM_THUMB_TIP];
      const indexTip = hand[LM_INDEX_TIP];
      const middleTip = hand[LM_MIDDLE_TIP];
      const wrist = hand[LM_WRIST];
      const thumbCmc = hand[LM_THUMB_CMC];
      const ringMcp = hand[LM_RING_MCP];

      // 1) Thumb-index pinch with palm-scale normalization and hysteresis.
      const pinchRatio = dist2D(thumbTip, indexTip) / palmScale;
      const denom = Math.max(0.01, this.pinchOpenRef - this.pinchEnter);
      st.pinchStrength = clamp((this.pinchOpenRef - pinchRatio) / denom, 0, 1);
      st.rawX = (thumbTip.x + indexTip.x) * 0.5;
      st.rawY = (thumbTip.y + indexTip.y) * 0.5;

      const wasPinching = st.pinching;
      if (!wasPinching && pinchRatio < this.pinchEnter) {
        st.pinching = true;
      } else if (wasPinching && pinchRatio > this.pinchExit) {
        st.pinching = false;
      }

      const pinchEntered = !wasPinching && st.pinching;
      const pinchExited = wasPinching && !st.pinching;

      // 2) Finger snap detection (middle tip contacts thumb tip, then rapidly snaps inward).
      const m2t = dist2D(middleTip, thumbTip) / palmScale;
      const m2w = dist2D(middleTip, wrist) / palmScale;
      const m2cmc = dist2D(middleTip, thumbCmc) / palmScale;
      const m2r = dist2D(middleTip, ringMcp) / palmScale;
      const m2axis = distPointToLine2D(middleTip, thumbTip, indexTip) / palmScale;

      if (m2t < this.snapContactDist) {
        st.snapArmed = true;
        st.snapContact = { tsMs: safeTsMs, m2t, m2w, m2cmc, m2r, m2axis };
        st.snapPrevM2t = m2t;
        st.snapPrevTsMs = safeTsMs;
        snapArmed = true;
        const charge = clamp((this.snapContactDist - m2t) / Math.max(0.05, this.snapContactDist - 0.12), 0.35, 1);
        if (charge > snapCharge) snapCharge = charge;
      } else if (st.snapArmed && st.snapContact) {
        const elapsedMs = safeTsMs - st.snapContact.tsMs;
        if (elapsedMs > this.snapWindowMs) {
          st.snapArmed = false;
          st.snapContact = null;
          st.snapPrevM2t = null;
          st.snapPrevTsMs = null;
        } else if (elapsedMs > 0) {
          const dtTotalSec = elapsedMs / 1000;
          const sepDelta = m2t - st.snapContact.m2t;
          const avgSepVel = sepDelta / dtTotalSec;

          let instSepVel = 0;
          if (st.snapPrevM2t !== null && st.snapPrevTsMs !== null && safeTsMs > st.snapPrevTsMs) {
            instSepVel = (m2t - st.snapPrevM2t) / ((safeTsMs - st.snapPrevTsMs) / 1000);
          }
          const sepVel = Math.max(avgSepVel, instSepVel);

          const wristDrop = st.snapContact.m2w - m2w;
          const cmcDrop = st.snapContact.m2cmc - m2cmc;
          const ringDrop = st.snapContact.m2r - m2r;
          const inwardDrop = Math.max(wristDrop, cmcDrop, ringDrop);
          const axisDeparture = m2axis - st.snapContact.m2axis;

          const cooldownOk = safeTsMs - this.lastSnapMs >= this.snapCooldownMs;
          const isSnapMotion =
            sepDelta >= this.snapMinSepDelta &&
            sepVel >= this.snapVelocityThreshold &&
            inwardDrop >= this.snapMinInwardDrop &&
            wristDrop >= this.snapMinWristDrop &&
            axisDeparture >= -0.05;

          if (cooldownOk && isSnapMotion) {
            this.lastSnapMs = safeTsMs;
            st.snapArmed = false;
            st.snapContact = null;
            st.snapPrevM2t = null;
            st.snapPrevTsMs = null;
            events.push({
              type: 'snap',
              x: (thumbTip.x + hand[LM_MIDDLE_MCP].x) * 0.5,
              y: (thumbTip.y + hand[LM_MIDDLE_MCP].y) * 0.5,
            });
          } else {
            st.snapPrevM2t = m2t;
            st.snapPrevTsMs = safeTsMs;
            snapArmed = true;
            const decay = clamp(1 - elapsedMs / this.snapWindowMs, 0.15, 0.9);
            if (decay > snapCharge) snapCharge = decay;
          }
        } else {
          snapArmed = true;
          if (0.5 > snapCharge) snapCharge = 0.5;
        }
      }

      processed.push({ key, handedness: label, hand, state: st, pinchEntered, pinchExited });
    }

    // 3) Choose primary cursor hand (prefer active pinch, then previous primary, then Right, then first).
    const primary = this.selectPrimaryHand(processed);
    let cursor: HandCursorState | null = null;

    if (primary) {
      if (this.activeCursorKey !== primary.key) {
        if (this.activeCursorKey !== null && this.lastCursorPinching) {
          events.push({
            type: 'pinch-end',
            x: primary.state.rawX,
            y: primary.state.rawY,
          });
        }
        this.cursorFilterX.reset();
        this.cursorFilterY.reset();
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

      if (primary.pinchEntered) {
        events.push({ type: 'pinch-start', x: fx, y: fy });
      } else if (primary.state.pinching) {
        events.push({ type: 'pinch-move', x: fx, y: fy });
      } else if (primary.pinchExited) {
        events.push({ type: 'pinch-end', x: fx, y: fy });
      }
      this.lastCursorPinching = primary.state.pinching;
    } else {
      this.activeCursorKey = null;
      this.lastCursorPinching = false;
      this.cursorFilterX.reset();
      this.cursorFilterY.reset();
    }

    // 4) Two-hand simultaneous pinch scale.
    const pinchingHands = processed.filter((p) => p.state.pinching);
    if (pinchingHands.length >= 2) {
      const a = pinchingHands[0].state;
      const b = pinchingHands[1].state;
      const curDist = Math.max(1e-4, Math.hypot(a.rawX - b.rawX, a.rawY - b.rawY));
      if (this.twoHandRefDist === null) {
        this.twoHandRefDist = curDist;
      }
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
      snapArmed,
      snapCharge,
    };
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
      key: string;
      handedness: string;
      hand: HandPoint[];
      state: PerHandState;
      pinchEntered: boolean;
      pinchExited: boolean;
    }>,
  ) {
    if (hands.length === 0) return null;

    if (this.activeCursorKey) {
      const current = hands.find((h) => h.key === this.activeCursorKey);
      if (current && (current.state.pinching || current.pinchExited)) {
        return current;
      }
    }

    const pinching = hands.find((h) => h.state.pinching);
    if (pinching) return pinching;

    if (this.activeCursorKey) {
      const current = hands.find((h) => h.key === this.activeCursorKey);
      if (current) return current;
    }

    return hands.find((h) => h.handedness.toLowerCase() === 'right') ?? hands[0];
  }
}
