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

const MAX_DPR = 2;
const THUMB_TIP = 4;
const INDEX_TIP = 8;
const MIDDLE_TIP = 12;

const PALM_HULL_INDICES = [0, 1, 5, 9, 13, 17] as const;

// Each finger bone carries proximal & distal radius ratios relative to screen palm length.
const FINGER_CAPSULES: ReadonlyArray<readonly [number, number, number, number]> = [
  // Thumb
  [1, 2, 0.125, 0.105],
  [2, 3, 0.102, 0.088],
  [3, 4, 0.085, 0.072],
  // Index
  [5, 6, 0.095, 0.082],
  [6, 7, 0.080, 0.070],
  [7, 8, 0.068, 0.058],
  // Middle
  [9, 10, 0.098, 0.084],
  [10, 11, 0.082, 0.072],
  [11, 12, 0.070, 0.058],
  // Ring
  [13, 14, 0.092, 0.078],
  [14, 15, 0.076, 0.066],
  [15, 16, 0.065, 0.055],
  // Pinky
  [17, 18, 0.082, 0.070],
  [18, 19, 0.068, 0.058],
  [19, 20, 0.057, 0.048],
];

const KNUCKLE_INDICES = [0, 1, 2, 5, 6, 7, 9, 10, 11, 13, 14, 15, 17, 18, 19] as const;
const ACTION_TIPS = [THUMB_TIP, INDEX_TIP, MIDDLE_TIP] as const;
const MINOR_TIPS = [16, 20] as const;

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

/** Traces a smooth tapered capsule connecting (ax,ay) radius rA to (bx,by) radius rB. */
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
 * Meta Quest-style volumetric translucent holographic hand shell overlay.
 * Renders filled translucent palm hulls, tapered rounded finger capsules,
 * luminous knuckle/tip pips, magnetic pinch energy beam/orb, snap-charge arcs,
 * and expanding snap shockwaves (DPR capped at 2, zero heavy shadowBlur smudge).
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

    for (const ev of state.events) {
      if (ev.type === 'snap') {
        this.shockwaves.push({
          x: mapX(ev.x, w, mirror),
          y: mapY(ev.y, h),
          startedAtMs: nowMs,
          durationMs: 620,
          maxRadius: Math.min(w, h) * 0.16 + 44,
          color: 'accent',
          kind: 'snap',
        });
      } else if (ev.type === 'pinch-start') {
        this.shockwaves.push({
          x: mapX(ev.x, w, mirror),
          y: mapY(ev.y, h),
          startedAtMs: nowMs,
          durationMs: 300,
          maxRadius: 36,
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
    const snapArmed = Boolean(state.snapArmed);
    const snapCharge = Math.max(0, Math.min(1, state.snapCharge ?? (snapArmed ? 0.65 : 0)));

    for (let handIdx = 0; handIdx < state.landmarks.length; handIdx++) {
      const hand = state.landmarks[handIdx];
      if (!hand || hand.length < 21) continue;
      const handStrength = singleHandCursor ? singleHandCursor.pinchStrength : this.estimatePinchStrength(hand);
      const handPinching = singleHandCursor ? singleHandCursor.pinching : this.estimateIsPinching(hand);
      const handSnapCharge = this.estimateSnapCharge(hand, snapArmed, snapCharge, state.landmarks.length === 1);
      this.drawVolumetricHand(ctx, hand, w, h, mirror, theme, handStrength, handPinching, handSnapCharge, nowMs);
    }

    const scaleEvent = state.events.find((e) => e.type === 'two-hand-scale');
    if (scaleEvent && state.landmarks.length >= 2) {
      const hA = state.landmarks[0];
      const hB = state.landmarks[1];
      if (hA.length >= 21 && hB.length >= 21) {
        this.drawScaleBridge(ctx, hA, hB, w, h, mirror, theme, scaleEvent.scaleRatio ?? 1);
      }
    }

    if (state.cursor) {
      const cx = mapX(state.cursor.x, w, mirror);
      const cy = mapY(state.cursor.y, h);
      this.drawCursor(ctx, cx, cy, state.cursor.pinching, state.cursor.pinchStrength, state.cursor.depthM, theme, nowMs);
    }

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

  private estimateSnapCharge(hand: HandPoint[], frameArmed: boolean, frameCharge: number, isSingleHand: boolean): number {
    if (isSingleHand && frameArmed) return frameCharge;
    const palm = Math.hypot(hand[0].x - hand[9].x, hand[0].y - hand[9].y);
    if (palm < 1e-4) return 0;
    const m2t = Math.hypot(hand[MIDDLE_TIP].x - hand[THUMB_TIP].x, hand[MIDDLE_TIP].y - hand[THUMB_TIP].y) / palm;
    if (m2t < 0.48) {
      return Math.max(0.35, Math.min(1, (0.48 - m2t) / (0.48 - 0.12)));
    }
    return frameArmed ? frameCharge : 0;
  }

  private drawVolumetricHand(
    ctx: CanvasRenderingContext2D,
    hand: HandPoint[],
    w: number,
    h: number,
    mirror: boolean,
    theme: HandOverlayTheme,
    pinchStrength: number,
    isPinching: boolean,
    snapCharge: number,
    nowMs: number,
  ): void {
    const wristX = mapX(hand[0].x, w, mirror);
    const wristY = mapY(hand[0].y, h);
    const mcp9X = mapX(hand[9].x, w, mirror);
    const mcp9Y = mapY(hand[9].y, h);
    const palmPx = Math.max(24, Math.hypot(mcp9X - wristX, mcp9Y - wristY));
    const shellColor = isPinching ? theme.accent : theme.primary;

    // 1) Translucent sculpted palm hull with radial glass gradient + soft rim stroke.
    const palmCenterX = (wristX + mcp9X + mapX(hand[5].x, w, mirror) + mapX(hand[13].x, w, mirror)) * 0.25;
    const palmCenterY = (wristY + mcp9Y + mapY(hand[5].y, h) + mapY(hand[13].y, h)) * 0.25;

    ctx.beginPath();
    for (let i = 0; i < PALM_HULL_INDICES.length; i++) {
      const p = hand[PALM_HULL_INDICES[i]];
      const px = mapX(p.x, w, mirror);
      const py = mapY(p.y, h);
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();

    const palmGrad = ctx.createRadialGradient(
      palmCenterX,
      palmCenterY,
      palmPx * 0.08,
      palmCenterX,
      palmCenterY,
      palmPx * 0.92,
    );
    palmGrad.addColorStop(0, withAlpha(theme.primary, 0.06));
    palmGrad.addColorStop(0.68, withAlpha(shellColor, 0.14));
    palmGrad.addColorStop(1, withAlpha(shellColor, 0.28));
    ctx.fillStyle = palmGrad;
    ctx.fill();

    // Soft outer rim glow line + crisp inner specular outline.
    ctx.strokeStyle = withAlpha(shellColor, 0.22);
    ctx.lineWidth = Math.max(3, palmPx * 0.048);
    ctx.stroke();
    ctx.strokeStyle = withAlpha(shellColor, 0.62);
    ctx.lineWidth = 1.25;
    ctx.stroke();

    // Subtle palm arch ridge (5-9-13-17) to give 3D volume.
    ctx.beginPath();
    ctx.moveTo(mapX(hand[5].x, w, mirror), mapY(hand[5].y, h));
    ctx.lineTo(mcp9X, mcp9Y);
    ctx.lineTo(mapX(hand[13].x, w, mirror), mapY(hand[13].y, h));
    ctx.lineTo(mapX(hand[17].x, w, mirror), mapY(hand[17].y, h));
    ctx.strokeStyle = withAlpha(theme.primary, 0.28);
    ctx.lineWidth = 1.0;
    ctx.stroke();

    // 2) Tapered rounded capsule finger tubes (volumetric glass shell, not skinny sticks).
    for (let i = 0; i < FINGER_CAPSULES.length; i++) {
      const [a, b, raRatio, rbRatio] = FINGER_CAPSULES[i];
      const ax = mapX(hand[a].x, w, mirror);
      const ay = mapY(hand[a].y, h);
      const bx = mapX(hand[b].x, w, mirror);
      const by = mapY(hand[b].y, h);
      const rA = Math.max(2.6, palmPx * raRatio);
      const rB = Math.max(2.2, palmPx * rbRatio);

      const isActionFinger = b === THUMB_TIP || b === INDEX_TIP || a === 2 || a === 3 || a === 6 || a === 7;
      const boneColor = isPinching && isActionFinger ? theme.accent : theme.primary;

      traceTaperedCapsule(ctx, ax, ay, rA, bx, by, rB);
      ctx.fillStyle = withAlpha(boneColor, isActionFinger ? 0.16 : 0.12);
      ctx.fill();
      ctx.strokeStyle = withAlpha(boneColor, isActionFinger ? 0.66 : 0.48);
      ctx.lineWidth = 1.05;
      ctx.stroke();

      // Thin central highlight filament evoking refracted holographic glass.
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.strokeStyle = withAlpha('#ffffff', isActionFinger ? 0.2 : 0.11);
      ctx.lineWidth = 0.85;
      ctx.stroke();
    }

    // 3) Luminous knuckle pips.
    for (let i = 0; i < KNUCKLE_INDICES.length; i++) {
      const idx = KNUCKLE_INDICES[i];
      const px = mapX(hand[idx].x, w, mirror);
      const py = mapY(hand[idx].y, h);
      ctx.beginPath();
      ctx.arc(px, py, Math.max(2.2, palmPx * 0.036), 0, Math.PI * 2);
      ctx.fillStyle = withAlpha(theme.primary, 0.28);
      ctx.fill();

      ctx.beginPath();
      ctx.arc(px, py, 1.8, 0, Math.PI * 2);
      ctx.fillStyle = withAlpha('#ffffff', 0.68);
      ctx.fill();
    }

    // Minor fingertips (ring & pinky).
    for (let i = 0; i < MINOR_TIPS.length; i++) {
      const p = hand[MINOR_TIPS[i]];
      const px = mapX(p.x, w, mirror);
      const py = mapY(p.y, h);
      ctx.beginPath();
      ctx.arc(px, py, 3.6, 0, Math.PI * 2);
      ctx.strokeStyle = withAlpha(theme.primary, 0.56);
      ctx.lineWidth = 1.0;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(px, py, 1.6, 0, Math.PI * 2);
      ctx.fillStyle = withAlpha(theme.primary, 0.88);
      ctx.fill();
    }

    // 4) Action fingertips (thumb 4, index 8, middle 12) with radiant halos & double rings.
    const tx = mapX(hand[THUMB_TIP].x, w, mirror);
    const ty = mapY(hand[THUMB_TIP].y, h);
    const ix = mapX(hand[INDEX_TIP].x, w, mirror);
    const iy = mapY(hand[INDEX_TIP].y, h);
    const mx = mapX(hand[MIDDLE_TIP].x, w, mirror);
    const my = mapY(hand[MIDDLE_TIP].y, h);

    for (let i = 0; i < ACTION_TIPS.length; i++) {
      const idx = ACTION_TIPS[i];
      const px = idx === THUMB_TIP ? tx : idx === INDEX_TIP ? ix : mx;
      const py = idx === THUMB_TIP ? ty : idx === INDEX_TIP ? iy : my;
      const tipColor =
        idx === MIDDLE_TIP && snapCharge > 0.1
          ? theme.secondary
          : isPinching && (idx === THUMB_TIP || idx === INDEX_TIP)
            ? theme.accent
            : idx === MIDDLE_TIP
              ? theme.secondary
              : theme.primary;
      const haloR = idx === MIDDLE_TIP ? 9.5 + snapCharge * 4 : 10.5 + pinchStrength * 3;
      const grad = ctx.createRadialGradient(px, py, 1, px, py, haloR);
      grad.addColorStop(0, withAlpha(tipColor, 0.62));
      grad.addColorStop(1, withAlpha(tipColor, 0));
      ctx.beginPath();
      ctx.arc(px, py, haloR, 0, Math.PI * 2);
      ctx.fillStyle = grad;
      ctx.fill();

      ctx.beginPath();
      ctx.arc(px, py, idx === MIDDLE_TIP ? 5.6 : 6.4, 0, Math.PI * 2);
      ctx.strokeStyle = withAlpha(tipColor, 0.9);
      ctx.lineWidth = 1.25;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(px, py, 2.2, 0, Math.PI * 2);
      ctx.fillStyle = withAlpha('#ffffff', 0.92);
      ctx.fill();
    }

    // 5) Magnetic thumb-index pinch beam condensing into a glowing energy orb as strength -> 1.
    if (pinchStrength > 0.08) {
      const midX = (tx + ix) * 0.5;
      const midY = (ty + iy) * 0.5;
      const dx = ix - tx;
      const dy = iy - ty;
      const dist = Math.hypot(dx, dy);
      const normX = dist > 1 ? -dy / dist : 0;
      const normY = dist > 1 ? dx / dist : 0;
      const bend = (1 - pinchStrength) * 8;

      // Soft outer energy beam.
      ctx.beginPath();
      ctx.moveTo(tx, ty);
      ctx.quadraticCurveTo(midX + normX * bend, midY + normY * bend, ix, iy);
      ctx.strokeStyle = withAlpha(isPinching ? theme.accent : theme.primary, 0.24 + pinchStrength * 0.4);
      ctx.lineWidth = 2.5 + pinchStrength * 5.0;
      ctx.stroke();

      // Razor core filament.
      ctx.beginPath();
      ctx.moveTo(tx, ty);
      ctx.quadraticCurveTo(midX - normX * bend * 0.6, midY - normY * bend * 0.6, ix, iy);
      ctx.strokeStyle = withAlpha(isPinching ? '#ffffff' : theme.accent, 0.42 + pinchStrength * 0.52);
      ctx.lineWidth = 1.0 + pinchStrength * 1.4;
      ctx.stroke();

      // Magnetic midpoint energy orb thickening as pinch engages.
      const orbR = 3.5 + pinchStrength * 10 + (isPinching ? Math.sin(nowMs * 0.015) * 1.4 : 0);
      const orbGrad = ctx.createRadialGradient(midX, midY, 0.5, midX, midY, orbR * 1.5);
      orbGrad.addColorStop(0, withAlpha('#ffffff', 0.35 + pinchStrength * 0.6));
      orbGrad.addColorStop(0.45, withAlpha(isPinching ? theme.accent : theme.primary, 0.3 + pinchStrength * 0.55));
      orbGrad.addColorStop(1, withAlpha(isPinching ? theme.accent : theme.primary, 0));
      ctx.beginPath();
      ctx.arc(midX, midY, orbR * 1.5, 0, Math.PI * 2);
      ctx.fillStyle = orbGrad;
      ctx.fill();

      // Radial pinch charge ring around index tip.
      const ringR = 13 + (1 - pinchStrength) * 4;
      const startAngle = -Math.PI * 0.5 + (isPinching ? (nowMs * 0.0024) % (Math.PI * 2) : 0);
      ctx.beginPath();
      ctx.arc(ix, iy, ringR, startAngle, startAngle + Math.PI * 2 * pinchStrength);
      ctx.strokeStyle = withAlpha(isPinching ? theme.accent : theme.primary, 0.72 + pinchStrength * 0.28);
      ctx.lineWidth = isPinching ? 2.1 : 1.5;
      ctx.stroke();
    }

    // 6) Thumb-middle snap-charge arc while snap gesture is armed.
    if (snapCharge > 0.06) {
      const midX = (tx + mx) * 0.5;
      const midY = (ty + my) * 0.5;
      const arcR = Math.max(12, Math.hypot(mx - tx, my - ty) * 0.5 + 8);
      const pulse = 0.7 + 0.3 * Math.sin(nowMs * 0.02);

      // Outer snap energy ring around thumb-middle contact zone.
      ctx.beginPath();
      ctx.arc(midX, midY, arcR, -Math.PI * 0.5, -Math.PI * 0.5 + Math.PI * 2 * snapCharge);
      ctx.strokeStyle = withAlpha(theme.accent, snapCharge * 0.9 * pulse);
      ctx.lineWidth = 2.0;
      ctx.stroke();

      // Curved inner bridge connecting thumb 4 -> middle 12.
      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(tx, ty);
      ctx.lineTo(mx, my);
      ctx.strokeStyle = withAlpha(theme.secondary, 0.55 + snapCharge * 0.4);
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.restore();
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
    ctx.strokeStyle = withAlpha(theme.accent, 0.78);
    ctx.lineWidth = 1.4;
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
    ctx.strokeStyle = withAlpha(theme.accent, 0.74);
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
    depthM: number | undefined,
    theme: HandOverlayTheme,
    nowMs: number,
  ): void {
    const color = pinching ? theme.accent : theme.primary;
    const r = pinching ? 8.5 : 10 - pinchStrength * 1.5;
    const tickGap = r + 3.5;
    const tickLen = pinching ? 5.5 : 4;
    const rot = pinching ? Math.PI * 0.25 : 0;

    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);

    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.strokeStyle = withAlpha(color, pinching ? 0.92 : 0.65);
    ctx.lineWidth = pinching ? 1.6 : 1.1;
    ctx.stroke();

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

    if (pinching) {
      const pulse = 2.5 + Math.sin(nowMs * 0.014) * 0.45;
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

    // Subtle tabular depth micro-chip beside cursor when WebXR depth is known.
    if (depthM !== undefined && Number.isFinite(depthM)) {
      ctx.save();
      ctx.font = '600 10px "JetBrains Mono", ui-monospace, monospace';
      const label = `${depthM.toFixed(2)}m`;
      const lx = x + r + 11;
      const ly = y - r - 6;
      ctx.fillStyle = withAlpha(color, 0.86);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, lx, ly);
      ctx.restore();
    }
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
      const radius = 10 + eased * sw.maxRadius;

      // Primary sharp expanding ring.
      ctx.beginPath();
      ctx.arc(sw.x, sw.y, radius, 0, Math.PI * 2);
      ctx.strokeStyle = withAlpha(baseColor, alpha * 0.95);
      ctx.lineWidth = Math.max(0.8, 2.5 * (1 - t));
      ctx.stroke();

      if (sw.kind === 'snap') {
        // Echo ring trailing behind primary shockwave.
        const innerR = Math.max(5, radius * 0.68);
        ctx.beginPath();
        ctx.arc(sw.x, sw.y, innerR, 0, Math.PI * 2);
        ctx.strokeStyle = withAlpha(theme.secondary, alpha * 0.56);
        ctx.lineWidth = 1.15;
        ctx.stroke();

        // Crisp 8-ray burst flash during initial expansion.
        if (t < 0.42) {
          const rayAlpha = (1 - t / 0.42) * 0.88;
          const rIn = 8 + eased * 10;
          const rOut = rIn + 14 + (1 - t) * 10;
          ctx.beginPath();
          for (let k = 0; k < 8; k++) {
            const ang = (k * Math.PI) / 4;
            ctx.moveTo(sw.x + Math.cos(ang) * rIn, sw.y + Math.sin(ang) * rIn);
            ctx.lineTo(sw.x + Math.cos(ang) * rOut, sw.y + Math.sin(ang) * rOut);
          }
          ctx.strokeStyle = withAlpha(baseColor, rayAlpha);
          ctx.lineWidth = 1.3;
          ctx.stroke();
        }
      }
    }
    this.shockwaves = alive;
  }
}
