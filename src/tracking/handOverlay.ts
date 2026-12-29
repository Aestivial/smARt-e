import { getHandConnections } from './handGestures';
import type { HandFrameState, HandPoint } from './handGestures';

export interface HandOverlayTheme {
  primary: string;
  secondary: string;
  accent: string;
}

interface Shockwave {
  x: number;
  y: number;
  startedAtMs: number;
  durationMs: number;
  maxRadius: number;
  color: 'accent' | 'primary';
  kind: 'snap' | 'pinch';
}

const TIP_INDICES = new Set([4, 8, 12]);
const MINOR_TIPS = new Set([16, 20]);
const THUMB_TIP = 4;
const INDEX_TIP = 8;
const MIDDLE_TIP = 12;

const MAX_DPR = 2;
const HAND_CONNECTIONS = getHandConnections();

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

function mapX(normX: number, width: number, mirror: boolean): number {
  return (mirror ? 1 - normX : normX) * width;
}

function mapY(normY: number, height: number): number {
  return normY * height;
}

/**
 * Razor-sharp Canvas2D wireframe overlay for 21-landmark hand tracking.
 * Uses crisp hairline passes (zero heavy shadowBlur smudge) and DPR capped at 2.
 */
export class HandOverlay {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private width = 0;
  private height = 0;
  private dpr = 1;
  private shockwaves: Shockwave[] = [];
  private disposed = false;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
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

    this.width = safeW;
    this.height = safeH;
    this.dpr = nextDpr;

    const targetW = Math.round(safeW * nextDpr);
    const targetH = Math.round(safeH * nextDpr);
    if (this.canvas.width !== targetW) this.canvas.width = targetW;
    if (this.canvas.height !== targetH) this.canvas.height = targetH;
    this.canvas.style.width = `${safeW}px`;
    this.canvas.style.height = `${safeH}px`;
  }

  render(state: HandFrameState, theme: HandOverlayTheme, mirror = false): void {
    if (this.disposed || !this.ctx) return;
    const ctx = this.ctx;

    // Auto-size cleanly if consumer never invoked resize() after mount.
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

    // Queue transient shockwaves from discrete events.
    for (const ev of state.events) {
      if (ev.type === 'snap') {
        this.shockwaves.push({
          x: mapX(ev.x, w, mirror),
          y: mapY(ev.y, h),
          startedAtMs: nowMs,
          durationMs: 560,
          maxRadius: Math.min(w, h) * 0.14 + 36,
          color: 'accent',
          kind: 'snap',
        });
      } else if (ev.type === 'pinch-start') {
        this.shockwaves.push({
          x: mapX(ev.x, w, mirror),
          y: mapY(ev.y, h),
          startedAtMs: nowMs,
          durationMs: 280,
          maxRadius: 34,
          color: 'primary',
          kind: 'pinch',
        });
      }
    }

    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const singleHandCursor = state.landmarks.length === 1 ? state.cursor : null;

    // 1) Draw each hand's translucent wireframe skeleton, nodes, tips, and pinch charge arc.
    for (let handIdx = 0; handIdx < state.landmarks.length; handIdx++) {
      const hand = state.landmarks[handIdx];
      if (!hand || hand.length < 21) continue;
      const estimatedStrength = this.estimatePinchStrength(hand);
      const handStrength = singleHandCursor ? singleHandCursor.pinchStrength : estimatedStrength;
      const handPinching = singleHandCursor ? singleHandCursor.pinching : this.estimateIsPinching(hand);
      this.drawHand(ctx, hand, w, h, mirror, theme, handStrength, handPinching, nowMs);
    }

    // 2) Draw two-hand scale bridge if active.
    const scaleEvent = state.events.find((e) => e.type === 'two-hand-scale');
    if (scaleEvent && state.landmarks.length >= 2) {
      const hA = state.landmarks[0];
      const hB = state.landmarks[1];
      if (hA.length >= 21 && hB.length >= 21) {
        this.drawScaleBridge(ctx, hA, hB, w, h, mirror, theme, scaleEvent.scaleRatio ?? 1);
      }
    }

    // 3) Draw primary cursor crosshair reticle.
    if (state.cursor) {
      const cx = mapX(state.cursor.x, w, mirror);
      const cy = mapY(state.cursor.y, h);
      this.drawCursor(ctx, cx, cy, state.cursor.pinching, state.cursor.pinchStrength, theme, nowMs);
    }

    // 4) Draw expanding snap / pinch-start shockwave rings.
    this.drawShockwaves(ctx, nowMs, theme);

    ctx.restore();
  }

  clear(): void {
    this.shockwaves.length = 0;
    if (!this.ctx) return;
    this.ctx.save();
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.ctx.restore();
  }

  dispose(): void {
    this.clear();
    this.disposed = true;
  }

  private estimatePinchStrength(hand: HandPoint[]): number {
    const palm = Math.hypot(hand[0].x - hand[9].x, hand[0].y - hand[9].y);
    if (palm < 1e-4) return 0;
    const ratio = Math.hypot(hand[THUMB_TIP].x - hand[INDEX_TIP].x, hand[THUMB_TIP].y - hand[INDEX_TIP].y) / palm;
    return Math.max(0, Math.min(1, (0.95 - ratio) / (0.95 - 0.36)));
  }

  private estimateIsPinching(hand: HandPoint[]): boolean {
    const palm = Math.hypot(hand[0].x - hand[9].x, hand[0].y - hand[9].y);
    if (palm < 1e-4) return false;
    const ratio = Math.hypot(hand[THUMB_TIP].x - hand[INDEX_TIP].x, hand[THUMB_TIP].y - hand[INDEX_TIP].y) / palm;
    return ratio < 0.40;
  }

  private drawHand(
    ctx: CanvasRenderingContext2D,
    hand: HandPoint[],
    w: number,
    h: number,
    mirror: boolean,
    theme: HandOverlayTheme,
    pinchStrength: number,
    isPinching: boolean,
    nowMs: number,
  ): void {
    // Pass 1: subtle translucent under-stroke for crisp contrast over busy camera feeds.
    ctx.beginPath();
    for (const [a, b] of HAND_CONNECTIONS) {
      const pa = hand[a];
      const pb = hand[b];
      ctx.moveTo(mapX(pa.x, w, mirror), mapY(pa.y, h));
      ctx.lineTo(mapX(pb.x, w, mirror), mapY(pb.y, h));
    }
    ctx.strokeStyle = withAlpha(theme.primary, 0.14);
    ctx.lineWidth = 3.5;
    ctx.stroke();

    // Pass 2: razor-sharp wireframe bones.
    ctx.beginPath();
    for (const [a, b] of HAND_CONNECTIONS) {
      const pa = hand[a];
      const pb = hand[b];
      ctx.moveTo(mapX(pa.x, w, mirror), mapY(pa.y, h));
      ctx.lineTo(mapX(pb.x, w, mirror), mapY(pb.y, h));
    }
    ctx.strokeStyle = withAlpha(theme.primary, 0.62);
    ctx.lineWidth = 1.15;
    ctx.stroke();

    // Highlighted thumb-index tether line while approaching pinch.
    const thumb = hand[THUMB_TIP];
    const index = hand[INDEX_TIP];
    const tx = mapX(thumb.x, w, mirror);
    const ty = mapY(thumb.y, h);
    const ix = mapX(index.x, w, mirror);
    const iy = mapY(index.y, h);

    if (pinchStrength > 0.12) {
      ctx.save();
      if (!isPinching) {
        ctx.setLineDash([3, 3]);
      }
      ctx.beginPath();
      ctx.moveTo(tx, ty);
      ctx.lineTo(ix, iy);
      ctx.strokeStyle = withAlpha(isPinching ? theme.accent : theme.secondary, 0.35 + pinchStrength * 0.55);
      ctx.lineWidth = isPinching ? 1.5 : 1.0;
      ctx.stroke();
      ctx.restore();
    }

    // Joint nodes.
    for (let i = 0; i < 21; i++) {
      const p = hand[i];
      const px = mapX(p.x, w, mirror);
      const py = mapY(p.y, h);

      if (TIP_INDICES.has(i)) {
        const isActionTip = i === THUMB_TIP || i === INDEX_TIP;
        const ringColor = isPinching && isActionTip ? theme.accent : i === MIDDLE_TIP ? theme.secondary : theme.primary;
        const ringR = isActionTip ? 6.5 : 5.5;

        // Crisp outer targeting ring.
        ctx.beginPath();
        ctx.arc(px, py, ringR, 0, Math.PI * 2);
        ctx.strokeStyle = withAlpha(ringColor, 0.85);
        ctx.lineWidth = 1.15;
        ctx.stroke();

        // Sharp core dot.
        ctx.beginPath();
        ctx.arc(px, py, 2.0, 0, Math.PI * 2);
        ctx.fillStyle = withAlpha(ringColor, 0.95);
        ctx.fill();
      } else if (MINOR_TIPS.has(i)) {
        ctx.beginPath();
        ctx.arc(px, py, 3.0, 0, Math.PI * 2);
        ctx.strokeStyle = withAlpha(theme.primary, 0.5);
        ctx.lineWidth = 0.9;
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.arc(px, py, 1.9, 0, Math.PI * 2);
        ctx.fillStyle = withAlpha(theme.primary, 0.72);
        ctx.fill();
      }
    }

    // Animated radial pinch-charge ring around the index tip.
    if (pinchStrength > 0.04) {
      const baseR = 13 + (1 - pinchStrength) * 4;
      const startAngle = -Math.PI * 0.5 + (isPinching ? (nowMs * 0.002) % (Math.PI * 2) : 0);
      const sweep = Math.PI * 2 * pinchStrength;

      // Track hairline.
      ctx.beginPath();
      ctx.arc(ix, iy, baseR, 0, Math.PI * 2);
      ctx.strokeStyle = withAlpha(theme.primary, 0.16);
      ctx.lineWidth = 1.0;
      ctx.stroke();

      // Active charge arc.
      ctx.beginPath();
      ctx.arc(ix, iy, baseR, startAngle, startAngle + sweep);
      ctx.strokeStyle = withAlpha(isPinching ? theme.accent : theme.primary, 0.65 + pinchStrength * 0.35);
      ctx.lineWidth = isPinching ? 2.0 : 1.5;
      ctx.stroke();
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
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(bx, by);
    ctx.strokeStyle = withAlpha(theme.accent, 0.72);
    ctx.lineWidth = 1.25;
    ctx.stroke();
    ctx.restore();

    const label = `${scaleRatio.toFixed(2)}×`;
    ctx.save();
    ctx.font = '600 11px "JetBrains Mono", ui-monospace, monospace';
    const textW = ctx.measureText(label).width;
    const padX = 6;
    const boxW = textW + padX * 2;
    const boxH = 18;
    ctx.fillStyle = 'rgba(8, 12, 20, 0.82)';
    ctx.strokeStyle = withAlpha(theme.accent, 0.7);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.rect(mx - boxW * 0.5, my - boxH * 0.5, boxW, boxH);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = theme.accent;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, mx, my + 0.5);
    ctx.restore();
  }

  private drawCursor(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    pinching: boolean,
    pinchStrength: number,
    theme: HandOverlayTheme,
    nowMs: number,
  ): void {
    const color = pinching ? theme.accent : theme.primary;
    const r = pinching ? 8 : 10 - pinchStrength * 1.5;
    const tickGap = r + 3;
    const tickLen = pinching ? 5.5 : 4;
    const rot = pinching ? Math.PI * 0.25 : 0;

    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);

    // Outer razor circle.
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.strokeStyle = withAlpha(color, pinching ? 0.92 : 0.65);
    ctx.lineWidth = pinching ? 1.5 : 1.1;
    ctx.stroke();

    // 4 detached crosshair hairlines.
    ctx.beginPath();
    ctx.moveTo(-tickGap - tickLen, 0);
    ctx.lineTo(-tickGap, 0);
    ctx.moveTo(tickGap, 0);
    ctx.lineTo(tickGap + tickLen, 0);
    ctx.moveTo(0, -tickGap - tickLen);
    ctx.lineTo(0, -tickGap);
    ctx.moveTo(0, tickGap);
    ctx.lineTo(0, tickGap + tickLen);
    ctx.strokeStyle = withAlpha(color, pinching ? 0.95 : 0.72);
    ctx.lineWidth = 1.25;
    ctx.stroke();

    // Precision center pip.
    if (pinching) {
      const pulse = 2.4 + Math.sin(nowMs * 0.014) * 0.4;
      ctx.beginPath();
      ctx.arc(0, 0, pulse, 0, Math.PI * 2);
      ctx.fillStyle = withAlpha(theme.accent, 0.95);
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.arc(0, 0, 1.4, 0, Math.PI * 2);
      ctx.fillStyle = withAlpha(theme.primary, 0.85);
      ctx.fill();
    }

    ctx.restore();
  }

  private drawShockwaves(ctx: CanvasRenderingContext2D, nowMs: number, theme: HandOverlayTheme): void {
    const alive: Shockwave[] = [];
    for (const sw of this.shockwaves) {
      const t = (nowMs - sw.startedAtMs) / sw.durationMs;
      if (t >= 1) continue;
      if (t < 0) {
        alive.push(sw);
        continue;
      }

      alive.push(sw);
      const eased = easeOutCubic(t);
      const alpha = (1 - t) * (1 - t);
      const baseColor = sw.color === 'accent' ? theme.accent : theme.primary;
      const radius = 8 + eased * sw.maxRadius;

      // Primary sharp expanding ring.
      ctx.beginPath();
      ctx.arc(sw.x, sw.y, radius, 0, Math.PI * 2);
      ctx.strokeStyle = withAlpha(baseColor, alpha * 0.92);
      ctx.lineWidth = Math.max(0.8, 2.2 * (1 - t));
      ctx.stroke();

      if (sw.kind === 'snap') {
        // Delicate secondary trailing echo ring.
        const innerR = Math.max(4, radius * 0.72);
        ctx.beginPath();
        ctx.arc(sw.x, sw.y, innerR, 0, Math.PI * 2);
        ctx.strokeStyle = withAlpha(theme.secondary, alpha * 0.5);
        ctx.lineWidth = 1.0;
        ctx.stroke();

        // Crisp radial cross flash fading out rapidly during first 35% of wave.
        if (t < 0.35) {
          const crossAlpha = (1 - t / 0.35) * 0.85;
          const arm = 10 + eased * 18;
          ctx.beginPath();
          ctx.moveTo(sw.x - arm, sw.y);
          ctx.lineTo(sw.x + arm, sw.y);
          ctx.moveTo(sw.x, sw.y - arm);
          ctx.lineTo(sw.x, sw.y + arm);
          ctx.strokeStyle = withAlpha(baseColor, crossAlpha);
          ctx.lineWidth = 1.25;
          ctx.stroke();
        }
      }
    }
    this.shockwaves = alive;
  }
}
