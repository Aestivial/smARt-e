import type { HandFrameState, HandPoint, HandPose } from './handGestures';

export interface HandOverlayTheme {
  primary: string;
  secondary: string;
  accent: string;
}

type PulseKind = 'palm-open' | 'palm-close' | 'double-tap' | 'pinch-start';

interface GesturePulse {
  x: number;
  y: number;
  startedAtMs: number;
  durationMs: number;
  startR: number;
  endR: number;
  color: 'accent' | 'primary' | 'secondary';
  kind: PulseKind;
}

const MAX_DPR = 2;
const MAX_MASK_DPR = 1.25;

const WRIST = 0;
const THUMB_TIP = 4;
const INDEX_TIP = 8;
const MIDDLE_MCP = 9;
const RING_TIP = 16;
const PINKY_TIP = 20;

// Continuous anatomical palm silhouette outline (wrist -> thumb web -> knuckle arch -> wrist).
const PALM_CONTOUR = [0, 1, 2, 5, 9, 13, 17] as const;

// Smooth tapered finger capsule ratios relative to screen palm length (`wrist 0 -> middle MCP 9`).
const FINGER_CAPSULES: ReadonlyArray<readonly [number, number, number, number]> = [
  // Thumb (fuller base into natural rounded tip)
  [1, 2, 0.145, 0.118],
  [2, 3, 0.118, 0.098],
  [3, 4, 0.098, 0.082],
  // Index
  [5, 6, 0.104, 0.090],
  [6, 7, 0.090, 0.078],
  [7, 8, 0.078, 0.066],
  // Middle
  [9, 10, 0.106, 0.092],
  [10, 11, 0.092, 0.080],
  [11, 12, 0.080, 0.066],
  // Ring
  [13, 14, 0.100, 0.086],
  [14, 15, 0.086, 0.074],
  [15, 16, 0.074, 0.062],
  // Pinky
  [17, 18, 0.088, 0.075],
  [18, 19, 0.075, 0.064],
  [19, 20, 0.064, 0.054],
];

// Knuckle webbing bridges that seal gaps between fingers into one smooth glove silhouette.
const WEB_BRIDGES: ReadonlyArray<readonly [number, number, number]> = [
  [5, 9, 0.105],
  [9, 13, 0.102],
  [13, 17, 0.096],
  [1, 5, 0.115],
  [0, 5, 0.115],
  [0, 17, 0.105],
];

function withAlpha(color: string, alpha: number): string {
  const a = Math.max(0, Math.min(1, alpha));
  const trimmed = color.trim();

  if (trimmed.startsWith('#')) {
    let hex = trimmed.slice(1);
    if (hex.length === 3) {
      hex = hex[0] + hex[0] + hex[1] + hex[1] + hex[2] + hex[2];
    }
    if (hex.length >= 6) {
      const r = Number.parseInt(hex.slice(0, 2), 16);
      const g = Number.parseInt(hex.slice(2, 4), 16);
      const b = Number.parseInt(hex.slice(4, 6), 16);
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
        return `rgba(${r}, ${g}, ${b}, ${a.toFixed(3)})`;
      }
    }
  }

  const rgbMatch = trimmed.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i);
  if (rgbMatch) {
    return `rgba(${rgbMatch[1]}, ${rgbMatch[2]}, ${rgbMatch[3]}, ${a.toFixed(3)})`;
  }

  return trimmed;
}

function easeOutCubic(t: number): number {
  const u = 1 - t;
  return 1 - u * u * u;
}

function easeInCubic(t: number): number {
  return t * t * t;
}

function mapX(normX: number, width: number, mirror: boolean): number {
  return (mirror ? 1 - normX : normX) * width;
}

function mapY(normY: number, height: number): number {
  return normY * height;
}

function traceTaperedCapsule(
  ctx: CanvasRenderingContext2D,
  ax: number,
  ay: number,
  rA: number,
  bx: number,
  by: number,
  rB: number,
): void {
  const dx = bx - ax;
  const dy = by - ay;
  const dist = Math.hypot(dx, dy);
  if (dist < 0.5) {
    ctx.beginPath();
    ctx.arc(ax, ay, Math.max(rA, rB), 0, Math.PI * 2);
    return;
  }

  const baseAngle = Math.atan2(dy, dx);
  const sinSpread = Math.max(-0.98, Math.min(0.98, (rA - rB) / dist));
  const spread = Math.asin(sinSpread);

  const aStart = baseAngle + Math.PI * 0.5 - spread;
  const aEnd = baseAngle - Math.PI * 0.5 + spread;

  ctx.beginPath();
  ctx.arc(ax, ay, rA, aStart, aEnd, false);
  ctx.arc(bx, by, rB, aEnd, aStart, false);
  ctx.closePath();
}

/**
 * Vision Pro / Meta Quest-inspired single seamless translucent glove overlay.
 *
 * Composites the full hand silhouette (palm + webbed knuckles + rounded wrist cuff +
 * tapered fingers) opaque into an offscreen mask canvas ONCE, then derives a pure outer-only
 * glass rim via `destination-out` (zero overlapping knuckle alpha seams, zero stick bones,
 * zero noisy joint dots). Idle hands render as a whisper-subtle frosted glass glove;
 * luminous accents appear strictly while actively performing a gesture.
 */
export class HandOverlay {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;

  private readonly maskCanvas: HTMLCanvasElement | null;
  private readonly maskCtx: CanvasRenderingContext2D | null;
  private readonly rimCanvas: HTMLCanvasElement | null;
  private readonly rimCtx: CanvasRenderingContext2D | null;

  private width = 0;
  private height = 0;
  private dpr = 1;
  private maskDpr = 1;
  private pulses: GesturePulse[] = [];
  private disposed = false;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');

    if (typeof document !== 'undefined') {
      this.maskCanvas = document.createElement('canvas');
      this.maskCtx = this.maskCanvas.getContext('2d');
      this.rimCanvas = document.createElement('canvas');
      this.rimCtx = this.rimCanvas.getContext('2d');
    } else {
      this.maskCanvas = null;
      this.maskCtx = null;
      this.rimCanvas = null;
      this.rimCtx = null;
    }

    const rect = canvas.getBoundingClientRect();
    const initW = rect.width > 0 ? rect.width : canvas.width;
    const initH = rect.height > 0 ? rect.height : canvas.height;
    if (initW > 0 && initH > 0) {
      this.resize(initW, initH);
    }
  }

  resize(w: number, h: number): void {
    if (this.disposed) return;
    const safeW = Math.max(1, Math.round(w));
    const safeH = Math.max(1, Math.round(h));
    const nextDpr = Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, MAX_DPR);
    const nextMaskDpr = Math.min(nextDpr, MAX_MASK_DPR);

    this.width = safeW;
    this.height = safeH;
    this.dpr = nextDpr;
    this.maskDpr = nextMaskDpr;

    const targetW = Math.round(safeW * nextDpr);
    const targetH = Math.round(safeH * nextDpr);
    if (this.canvas.width !== targetW) this.canvas.width = targetW;
    if (this.canvas.height !== targetH) this.canvas.height = targetH;
    this.canvas.style.width = `${safeW}px`;
    this.canvas.style.height = `${safeH}px`;

    const mW = Math.max(1, Math.round(safeW * nextMaskDpr));
    const mH = Math.max(1, Math.round(safeH * nextMaskDpr));
    if (this.maskCanvas && (this.maskCanvas.width !== mW || this.maskCanvas.height !== mH)) {
      this.maskCanvas.width = mW;
      this.maskCanvas.height = mH;
    }
    if (this.rimCanvas && (this.rimCanvas.width !== mW || this.rimCanvas.height !== mH)) {
      this.rimCanvas.width = mW;
      this.rimCanvas.height = mH;
    }
  }

  render(state: HandFrameState, theme: HandOverlayTheme, mirror = false): void {
    if (this.disposed || !this.ctx) return;
    const ctx = this.ctx;

    if (this.width <= 0 || this.height <= 0) {
      const rect = this.canvas.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        this.resize(rect.width, rect.height);
      } else {
        return;
      }
    }

    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const w = this.width;
    const h = this.height;

    // Queue transient feedback pulses strictly for discrete gesture triggers.
    for (const ev of state.events) {
      const px = mapX(ev.x, w, mirror);
      const py = mapY(ev.y, h);
      if (ev.type === 'palm-open') {
        this.pulses.push({
          x: px,
          y: py,
          startedAtMs: nowMs,
          durationMs: 520,
          startR: 18,
          endR: Math.min(w, h) * 0.16 + 44,
          color: 'primary',
          kind: 'palm-open',
        });
      } else if (ev.type === 'palm-close') {
        this.pulses.push({
          x: px,
          y: py,
          startedAtMs: nowMs,
          durationMs: 420,
          startR: Math.min(w, h) * 0.14 + 34,
          endR: 10,
          color: 'secondary',
          kind: 'palm-close',
        });
      } else if (ev.type === 'double-tap') {
        this.pulses.push({
          x: px,
          y: py,
          startedAtMs: nowMs,
          durationMs: 440,
          startR: 6,
          endR: 48,
          color: 'accent',
          kind: 'double-tap',
        });
      } else if (ev.type === 'pinch-start') {
        this.pulses.push({
          x: px,
          y: py,
          startedAtMs: nowMs,
          durationMs: 260,
          startR: 5,
          endR: 28,
          color: 'accent',
          kind: 'pinch-start',
        });
      }
    }

    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const singleHandCursor = state.landmarks.length === 1 ? state.cursor : null;
    for (let handIdx = 0; handIdx < state.landmarks.length; handIdx++) {
      const hand = state.landmarks[handIdx];
      if (!hand || hand.length < 21) continue;

      const pose: HandPose = state.poses?.[handIdx] ?? (handIdx === 0 ? state.pose : 'idle');
      const isPrimary = handIdx === 0;
      const charge = isPrimary ? state.poseCharge : pose === 'idle' ? 0 : 0.7;
      const pinchStrength =
        singleHandCursor !== null ? singleHandCursor.pinchStrength : this.estimatePinchStrength(hand);
      const isPinching = pose === 'pinch' || (singleHandCursor?.pinching ?? false);

      this.drawSingleGlove(ctx, hand, w, h, mirror, theme, pose, charge);
      this.drawActiveGestureHighlight(
        ctx,
        hand,
        w,
        h,
        mirror,
        theme,
        pose,
        charge,
        isPinching,
        pinchStrength,
        nowMs,
      );
    }

    // Two-hand pinch scaling bridge (only visible while actively two-hand scaling).
    const scaleEvent = state.events.find((e) => e.type === 'two-hand-scale');
    if (scaleEvent && state.landmarks.length >= 2) {
      const hA = state.landmarks[0];
      const hB = state.landmarks[1];
      if (hA.length >= 21 && hB.length >= 21) {
        this.drawScaleBridge(ctx, hA, hB, w, h, mirror, theme, scaleEvent.scaleRatio ?? 1);
      }
    }

    this.drawPulses(ctx, nowMs, theme);
    ctx.restore();
  }

  clear(): void {
    this.pulses.length = 0;
    if (!this.ctx) return;
    this.ctx.save();
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.ctx.restore();
  }

  dispose(): void {
    this.clear();
    if (this.maskCanvas) {
      this.maskCanvas.width = 0;
      this.maskCanvas.height = 0;
    }
    if (this.rimCanvas) {
      this.rimCanvas.width = 0;
      this.rimCanvas.height = 0;
    }
    this.disposed = true;
  }

  private estimatePinchStrength(hand: HandPoint[]): number {
    const palm = Math.hypot(hand[WRIST].x - hand[MIDDLE_MCP].x, hand[WRIST].y - hand[MIDDLE_MCP].y);
    if (palm < 1e-4) return 0;
    const ratio = Math.hypot(hand[THUMB_TIP].x - hand[INDEX_TIP].x, hand[THUMB_TIP].y - hand[INDEX_TIP].y) / palm;
    return Math.max(0, Math.min(1, (0.95 - ratio) / (0.95 - 0.36)));
  }

  /** Draws one unified solid silhouette (radius expanded by `padPx`) onto the target offscreen context. */
  private fillHandSilhouette(
    mctx: CanvasRenderingContext2D,
    hand: HandPoint[],
    w: number,
    h: number,
    mirror: boolean,
    padPx: number,
  ): { wristX: number; wristY: number; tipX: number; tipY: number; palmPx: number } {
    const wristX = mapX(hand[WRIST].x, w, mirror);
    const wristY = mapY(hand[WRIST].y, h);
    const mcp9X = mapX(hand[MIDDLE_MCP].x, w, mirror);
    const mcp9Y = mapY(hand[MIDDLE_MCP].y, h);
    const palmPx = Math.max(22, Math.hypot(mcp9X - wristX, mcp9Y - wristY));

    const dirX = (mcp9X - wristX) / palmPx;
    const dirY = (mcp9Y - wristY) / palmPx;
    const cuffX = wristX - dirX * (palmPx * 0.24);
    const cuffY = wristY - dirY * (palmPx * 0.24);

    // 1) Solid rounded palm polygon + wrist cuff extension.
    mctx.beginPath();
    for (let i = 0; i < PALM_CONTOUR.length; i++) {
      const p = hand[PALM_CONTOUR[i]];
      const px = mapX(p.x, w, mirror);
      const py = mapY(p.y, h);
      if (i === 0) mctx.moveTo(px, py);
      else mctx.lineTo(px, py);
    }
    mctx.closePath();
    mctx.fill();
    mctx.lineWidth = Math.max(2, palmPx * 0.08 + padPx * 2);
    mctx.stroke();

    // Soft rounded wrist cuff sealing into wrist base.
    traceTaperedCapsule(mctx, cuffX, cuffY, palmPx * 0.26 + padPx, wristX, wristY, palmPx * 0.29 + padPx);
    mctx.fill();

    // 2) Webbing bridges connecting adjacent knuckles smoothly.
    for (let i = 0; i < WEB_BRIDGES.length; i++) {
      const [a, b, rRatio] = WEB_BRIDGES[i];
      const ax = mapX(hand[a].x, w, mirror);
      const ay = mapY(hand[a].y, h);
      const bx = mapX(hand[b].x, w, mirror);
      const by = mapY(hand[b].y, h);
      const r = palmPx * rRatio + padPx;
      traceTaperedCapsule(mctx, ax, ay, r, bx, by, r);
      mctx.fill();
    }

    // 3) Tapered rounded capsules for all 5 fingers.
    let tipX = mcp9X;
    let tipY = mcp9Y;
    let maxDistSq = 0;
    for (let i = 0; i < FINGER_CAPSULES.length; i++) {
      const [a, b, raRatio, rbRatio] = FINGER_CAPSULES[i];
      const ax = mapX(hand[a].x, w, mirror);
      const ay = mapY(hand[a].y, h);
      const bx = mapX(hand[b].x, w, mirror);
      const by = mapY(hand[b].y, h);
      const rA = Math.max(2.4, palmPx * raRatio) + padPx;
      const rB = Math.max(2.0, palmPx * rbRatio) + padPx;
      traceTaperedCapsule(mctx, ax, ay, rA, bx, by, rB);
      mctx.fill();

      const d2 = (bx - cuffX) * (bx - cuffX) + (by - cuffY) * (by - cuffY);
      if (d2 > maxDistSq) {
        maxDistSq = d2;
        tipX = bx;
        tipY = by;
      }
    }

    return { wristX: cuffX, wristY: cuffY, tipX, tipY, palmPx };
  }

  private drawSingleGlove(
    ctx: CanvasRenderingContext2D,
    hand: HandPoint[],
    w: number,
    h: number,
    mirror: boolean,
    theme: HandOverlayTheme,
    pose: HandPose,
    charge: number,
  ): void {
    if (!this.maskCanvas || !this.maskCtx || !this.rimCanvas || !this.rimCtx) return;

    const mctx = this.maskCtx;
    const rctx = this.rimCtx;
    const isGestureActive = pose === 'open-palm' || pose === 'fist' || pose === 'pinch';

    const fillHex =
      pose === 'pinch'
        ? theme.accent
        : pose === 'fist'
          ? theme.secondary
          : theme.primary;
    const rimHex =
      pose === 'pinch'
        ? theme.accent
        : pose === 'fist'
          ? theme.secondary
          : theme.primary;

    // 1) Draw exact opaque white solid silhouette ONCE (zero overlapping alpha seams).
    mctx.save();
    mctx.setTransform(this.maskDpr, 0, 0, this.maskDpr, 0, 0);
    mctx.globalCompositeOperation = 'source-over';
    mctx.clearRect(0, 0, w, h);
    mctx.fillStyle = '#ffffff';
    mctx.strokeStyle = '#ffffff';
    mctx.lineCap = 'round';
    mctx.lineJoin = 'round';
    const geom = this.fillHandSilhouette(mctx, hand, w, h, mirror, 0);
    mctx.restore();

    // 2) Derive pure outer-only glass rim shell (dilated silhouette minus exact interior mask).
    const rimThickness = isGestureActive ? 2.1 : 1.35;
    rctx.save();
    rctx.setTransform(this.maskDpr, 0, 0, this.maskDpr, 0, 0);
    rctx.globalCompositeOperation = 'source-over';
    rctx.clearRect(0, 0, w, h);
    rctx.fillStyle = '#ffffff';
    rctx.strokeStyle = '#ffffff';
    rctx.lineCap = 'round';
    rctx.lineJoin = 'round';
    this.fillHandSilhouette(rctx, hand, w, h, mirror, rimThickness);

    rctx.setTransform(1, 0, 0, 1, 0, 0);
    rctx.globalCompositeOperation = 'destination-out';
    rctx.drawImage(this.maskCanvas, 0, 0);

    // Tint outer rim with subtle fingertip-bright -> wrist-faded gradient.
    rctx.setTransform(this.maskDpr, 0, 0, this.maskDpr, 0, 0);
    rctx.globalCompositeOperation = 'source-in';
    const rimGrad = rctx.createLinearGradient(geom.wristX, geom.wristY, geom.tipX, geom.tipY);
    rimGrad.addColorStop(0, withAlpha(rimHex, 0.0));
    rimGrad.addColorStop(0.24, withAlpha(rimHex, isGestureActive ? 0.45 : 0.25));
    rimGrad.addColorStop(1, withAlpha(rimHex, isGestureActive ? 0.92 : 0.65));
    rctx.fillStyle = rimGrad;
    rctx.fillRect(0, 0, w, h);
    rctx.restore();

    // 3) Tint solid glove interior with soft frosted glass gradient dissolving naturally past the wrist.
    mctx.save();
    mctx.setTransform(this.maskDpr, 0, 0, this.maskDpr, 0, 0);
    mctx.globalCompositeOperation = 'source-in';
    const fillGrad = mctx.createLinearGradient(geom.wristX, geom.wristY, geom.tipX, geom.tipY);
    fillGrad.addColorStop(0, withAlpha(fillHex, 0.0));
    fillGrad.addColorStop(0.25, withAlpha(fillHex, 0.55));
    fillGrad.addColorStop(1, withAlpha(fillHex, 1.0));
    mctx.fillStyle = fillGrad;
    mctx.fillRect(0, 0, w, h);
    mctx.restore();

    // 4) Blit seamless glove + outer glass contour ONCE onto main canvas.
    const fillAlpha = isGestureActive ? 0.14 + charge * 0.06 : 0.095;
    const rimAlpha = isGestureActive ? 0.42 + charge * 0.34 : 0.28;

    ctx.save();
    ctx.globalAlpha = fillAlpha;
    ctx.drawImage(this.maskCanvas, 0, 0, w, h);
    ctx.globalAlpha = rimAlpha;
    ctx.drawImage(this.rimCanvas, 0, 0, w, h);
    ctx.restore();
  }

  /** Renders subtle, restrained optical feedback strictly when performing an active gesture. */
  private drawActiveGestureHighlight(
    ctx: CanvasRenderingContext2D,
    hand: HandPoint[],
    w: number,
    h: number,
    mirror: boolean,
    theme: HandOverlayTheme,
    pose: HandPose,
    charge: number,
    isPinching: boolean,
    pinchStrength: number,
    nowMs: number,
  ): void {
    if (pose === 'idle') return;

    const wristX = mapX(hand[WRIST].x, w, mirror);
    const wristY = mapY(hand[WRIST].y, h);
    const mcp9X = mapX(hand[MIDDLE_MCP].x, w, mirror);
    const mcp9Y = mapY(hand[MIDDLE_MCP].y, h);
    const palmPx = Math.max(24, Math.hypot(mcp9X - wristX, mcp9Y - wristY));
    const palmCX =
      (wristX +
        mapX(hand[5].x, w, mirror) +
        mcp9X +
        mapX(hand[13].x, w, mirror) +
        mapX(hand[17].x, w, mirror)) *
      0.2;
    const palmCY =
      (wristY +
        mapY(hand[5].y, h) +
        mcp9Y +
        mapY(hand[13].y, h) +
        mapY(hand[17].y, h)) *
      0.2;

    if (pose === 'pinch' || isPinching) {
      const tx = mapX(hand[THUMB_TIP].x, w, mirror);
      const ty = mapY(hand[THUMB_TIP].y, h);
      const ix = mapX(hand[INDEX_TIP].x, w, mirror);
      const iy = mapY(hand[INDEX_TIP].y, h);
      const midX = (tx + ix) * 0.5;
      const midY = (ty + iy) * 0.5;

      // Delicate glowing pinch bead + micro ring right between thumb and index tip.
      const orbR = 4.5 + pinchStrength * 8 + Math.sin(nowMs * 0.014) * 0.8;
      const grad = ctx.createRadialGradient(midX, midY, 0.5, midX, midY, orbR * 1.9);
      grad.addColorStop(0, withAlpha('#ffffff', 0.82));
      grad.addColorStop(0.45, withAlpha(theme.accent, 0.52));
      grad.addColorStop(1, withAlpha(theme.accent, 0));
      ctx.beginPath();
      ctx.arc(midX, midY, orbR * 1.9, 0, Math.PI * 2);
      ctx.fillStyle = grad;
      ctx.fill();

      ctx.beginPath();
      ctx.arc(midX, midY, 7 + pinchStrength * 3, 0, Math.PI * 2);
      ctx.strokeStyle = withAlpha(theme.accent, 0.78);
      ctx.lineWidth = 1.4;
      ctx.stroke();
      return;
    }

    if (pose === 'fist') {
      // Soft amber/secondary grip halo centered on the fist palm centroid.
      const ringR = palmPx * 0.56;
      const coreGrad = ctx.createRadialGradient(palmCX, palmCY, 2, palmCX, palmCY, ringR * 1.3);
      coreGrad.addColorStop(0, withAlpha(theme.secondary, 0.28 * charge));
      coreGrad.addColorStop(1, withAlpha(theme.secondary, 0));
      ctx.beginPath();
      ctx.arc(palmCX, palmCY, ringR * 1.3, 0, Math.PI * 2);
      ctx.fillStyle = coreGrad;
      ctx.fill();

      ctx.beginPath();
      ctx.arc(palmCX, palmCY, ringR * 0.78, -Math.PI * 0.5, -Math.PI * 0.5 + Math.PI * 2 * Math.max(0.25, charge));
      ctx.strokeStyle = withAlpha(theme.secondary, 0.62 * charge);
      ctx.lineWidth = 1.6;
      ctx.stroke();
      return;
    }

    if (pose === 'open-palm') {
      // Clean expanding optical ring around splayed palm + soft fingertip luminescence.
      const r = palmPx * (0.72 + charge * 0.22);
      ctx.beginPath();
      ctx.arc(palmCX, palmCY, r, -Math.PI * 0.5, -Math.PI * 0.5 + Math.PI * 2 * charge);
      ctx.strokeStyle = withAlpha(theme.primary, 0.36 + charge * 0.42);
      ctx.lineWidth = 1.4;
      ctx.stroke();

      const tips = [THUMB_TIP, INDEX_TIP, 12, RING_TIP, PINKY_TIP];
      for (const idx of tips) {
        const px = mapX(hand[idx].x, w, mirror);
        const py = mapY(hand[idx].y, h);
        const tGrad = ctx.createRadialGradient(px, py, 0.5, px, py, 8.5);
        tGrad.addColorStop(0, withAlpha(theme.primary, 0.58 * charge));
        tGrad.addColorStop(1, withAlpha(theme.primary, 0));
        ctx.beginPath();
        ctx.arc(px, py, 8.5, 0, Math.PI * 2);
        ctx.fillStyle = tGrad;
        ctx.fill();
      }
      return;
    }

    if (pose === 'point') {
      // Whisper-light bead strictly on the extended index tip for double-tap aiming.
      const ix = mapX(hand[INDEX_TIP].x, w, mirror);
      const iy = mapY(hand[INDEX_TIP].y, h);
      const tGrad = ctx.createRadialGradient(ix, iy, 0.5, ix, iy, 10);
      tGrad.addColorStop(0, withAlpha(theme.accent, 0.72));
      tGrad.addColorStop(0.5, withAlpha(theme.primary, 0.32));
      tGrad.addColorStop(1, withAlpha(theme.primary, 0));
      ctx.beginPath();
      ctx.arc(ix, iy, 10, 0, Math.PI * 2);
      ctx.fillStyle = tGrad;
      ctx.fill();
    }
  }

  private drawScaleBridge(
    ctx: CanvasRenderingContext2D,
    hA: HandPoint[],
    hB: HandPoint[],
    w: number,
    h: number,
    mirror: boolean,
    theme: HandOverlayTheme,
    scaleRatio: number,
  ): void {
    const ax = mapX((hA[THUMB_TIP].x + hA[INDEX_TIP].x) * 0.5, w, mirror);
    const ay = mapY((hA[THUMB_TIP].y + hA[INDEX_TIP].y) * 0.5, h);
    const bx = mapX((hB[THUMB_TIP].x + hB[INDEX_TIP].x) * 0.5, w, mirror);
    const by = mapY((hB[THUMB_TIP].y + hB[INDEX_TIP].y) * 0.5, h);
    const mx = (ax + bx) * 0.5;
    const my = (ay + by) * 0.5;

    ctx.save();
    ctx.setLineDash([4, 5]);
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(bx, by);
    ctx.strokeStyle = withAlpha(theme.accent, 0.65);
    ctx.lineWidth = 1.25;
    ctx.stroke();
    ctx.restore();

    const label = `${scaleRatio.toFixed(2)}×`;
    ctx.save();
    ctx.font = '600 11px "JetBrains Mono", ui-monospace, monospace';
    const textW = ctx.measureText(label).width;
    const boxW = textW + 14;
    const boxH = 20;
    ctx.fillStyle = 'rgba(8, 12, 20, 0.78)';
    ctx.strokeStyle = withAlpha(theme.accent, 0.56);
    ctx.lineWidth = 1;
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') {
      ctx.roundRect(mx - boxW * 0.5, my - boxH * 0.5, boxW, boxH, 999);
    } else {
      ctx.rect(mx - boxW * 0.5, my - boxH * 0.5, boxW, boxH);
    }
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = theme.accent;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, mx, my + 0.5);
    ctx.restore();
  }

  private drawPulses(ctx: CanvasRenderingContext2D, nowMs: number, theme: HandOverlayTheme): void {
    const alive: GesturePulse[] = [];
    for (const p of this.pulses) {
      const t = (nowMs - p.startedAtMs) / p.durationMs;
      if (t >= 1) continue;
      if (t < 0) {
        alive.push(p);
        continue;
      }

      alive.push(p);
      const eased = p.kind === 'palm-close' ? easeInCubic(t) : easeOutCubic(t);
      const radius = p.startR + (p.endR - p.startR) * eased;
      const alpha = (1 - t) * (1 - t);
      const hex =
        p.color === 'accent'
          ? theme.accent
          : p.color === 'secondary'
            ? theme.secondary
            : theme.primary;

      ctx.beginPath();
      ctx.arc(p.x, p.y, Math.max(2, radius), 0, Math.PI * 2);
      ctx.strokeStyle = withAlpha(hex, alpha * 0.85);
      ctx.lineWidth = Math.max(0.8, (p.kind === 'double-tap' ? 2.2 : 1.8) * (1 - t * 0.6));
      ctx.stroke();

      if (p.kind === 'double-tap' && t > 0.14) {
        const innerR = Math.max(2, radius * 0.58);
        ctx.beginPath();
        ctx.arc(p.x, p.y, innerR, 0, Math.PI * 2);
        ctx.strokeStyle = withAlpha(theme.primary, alpha * 0.65);
        ctx.lineWidth = 1.1;
        ctx.stroke();
      }
    }
    this.pulses = alive;
  }
}
