import * as THREE from 'three';
import type { StyleConfig } from '../../core/types';
import { createGlassPanelMaterial } from '../shaders/holoShader';

export interface HoloPanelBundle {
  group: THREE.Group;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  texture: THREE.CanvasTexture;
  glassMat: THREE.ShaderMaterial;
  selectRing: THREE.LineSegments;
  widthM: number;
  heightM: number;
  markDirty: () => void;
  applyStyle: (style: StyleConfig) => void;
  updateShader: (elapsedSec: number, reveal: number, flash: number) => void;
  dispose: () => void;
}

/**
 * Single-pass frosted glass panel helper with anisotropic emitter streaks,
 * sleek double-hairline bevel glow, and horizontal boot/power-off filament wipes.
 */
export function createHoloPanel(
  widthM: number,
  heightM: number,
  canvasW = 768,
  canvasH = 432,
  initialStyle?: StyleConfig,
): HoloPanelBundle {
  const group = new THREE.Group();
  const canvas = document.createElement('canvas');
  canvas.width = canvasW;
  canvas.height = canvasH;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas unavailable');

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.anisotropy = 2;

  const screenGeo = new THREE.PlaneGeometry(widthM, heightM);
  const glassMat = createGlassPanelMaterial({
    texture,
    aspect: widthM / Math.max(0.01, heightM),
    primaryHex: initialStyle?.primaryHex ?? '#c4edff',
    secondaryHex: initialStyle?.secondaryHex ?? '#f5a524',
    glassTintHex: initialStyle?.glassTintHex ?? '#091422',
    glassOpacity: initialStyle?.glassOpacity ?? 0.62,
    streakStrength: initialStyle?.streakStrength ?? 0.72,
    glow: initialStyle?.glowIntensity ?? 1.02,
  });

  glassMat.uniforms.uPearl.value = Number(initialStyle?.id === 'sao');
  const screenMesh = new THREE.Mesh(screenGeo, glassMat);
  screenMesh.userData.widgetHit = true;
  screenMesh.renderOrder = 2;
  group.add(screenMesh);

  // Precision corner selection brackets (visible only when tapped/selected).
  const sw = widthM * 0.525;
  const sh = heightM * 0.54;
  const tk = Math.min(widthM, heightM) * 0.14;
  const selPts = [
    new THREE.Vector3(-sw, -sh, 0.002), new THREE.Vector3(-sw + tk, -sh, 0.002),
    new THREE.Vector3(-sw, -sh, 0.002), new THREE.Vector3(-sw, -sh + tk, 0.002),
    new THREE.Vector3(sw, -sh, 0.002), new THREE.Vector3(sw - tk, -sh, 0.002),
    new THREE.Vector3(sw, -sh, 0.002), new THREE.Vector3(sw, -sh + tk, 0.002),
    new THREE.Vector3(sw, sh, 0.002), new THREE.Vector3(sw - tk, sh, 0.002),
    new THREE.Vector3(sw, sh, 0.002), new THREE.Vector3(sw, sh - tk, 0.002),
    new THREE.Vector3(-sw, sh, 0.002), new THREE.Vector3(-sw + tk, sh, 0.002),
    new THREE.Vector3(-sw, sh, 0.002), new THREE.Vector3(-sw, sh - tk, 0.002),
  ];
  const selGeo = new THREE.BufferGeometry().setFromPoints(selPts);
  const selMat = new THREE.LineBasicMaterial({
    color: initialStyle?.secondaryHex ?? '#f5a524',
    transparent: true,
    opacity: 0.92,
    blending: THREE.AdditiveBlending,
  });
  const selectRing = new THREE.LineSegments(selGeo, selMat);
  selectRing.visible = false;
  selectRing.renderOrder = 4;
  group.add(selectRing);

  return {
    group,
    canvas,
    ctx,
    texture,
    glassMat,
    selectRing,
    widthM,
    heightM,
    markDirty() {
      texture.needsUpdate = true;
    },
    applyStyle(style: StyleConfig) {
      glassMat.uniforms.uPrimaryColor.value.set(style.primaryHex);
      glassMat.uniforms.uSecondaryColor.value.set(style.secondaryHex);
      glassMat.uniforms.uGlassTint.value.set(style.glassTintHex);
      glassMat.uniforms.uPearl.value = Number(style.id === 'sao');
      glassMat.uniforms.uGlassOpacity.value = style.glassOpacity;
      glassMat.uniforms.uStreakStrength.value = style.streakStrength;
      glassMat.uniforms.uGlow.value = style.glowIntensity;
      selMat.color.set(style.secondaryHex);
    },
    updateShader(elapsedSec: number, reveal: number, flash: number) {
      glassMat.uniforms.uTime.value = elapsedSec;
      glassMat.uniforms.uReveal.value = reveal;
      glassMat.uniforms.uSelected.value = Number(selectRing.visible);
      glassMat.uniforms.uFlash.value = flash;
    },
    dispose() {
      screenGeo.dispose();
      glassMat.dispose();
      selGeo.dispose();
      selMat.dispose();
      texture.dispose();
    },
  };
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rad = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

/**
 * Refined Swiss-aerospace / editorial cyberpunk card chrome drawn onto the transparent UI canvas:
 * crisp 1.2px hairline frame, clean precision L-bracket corners, tight index pill ("01 //"),
 * restrained badge frame, and minimal right-side live status indicator.
 */
export function drawPanelBackdrop(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  style: StyleConfig,
  title: string,
  subtitle = '',
  indexTag = '01',
): void {
  ctx.clearRect(0, 0, w, h);

  // Clean ultra-thin inner hairline frame matching sleeker GLSL corner radius.
  const pad = 22;
  ctx.strokeStyle = `${style.primaryHex}33`;
  ctx.lineWidth = 1.25;
  roundRectPath(ctx, pad, pad, w - pad * 2, h - pad * 2, 18);
  ctx.stroke();

  // Crisp precision L-bracket registration ticks at the 4 corners.
  const tick = 14;
  ctx.strokeStyle = `${style.accentHex}b8`;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(pad, pad + tick); ctx.lineTo(pad, pad + 6); ctx.quadraticCurveTo(pad, pad, pad + 6, pad); ctx.lineTo(pad + tick, pad);
  ctx.moveTo(w - pad - tick, pad); ctx.lineTo(w - pad - 6, pad); ctx.quadraticCurveTo(w - pad, pad, w - pad, pad + 6); ctx.lineTo(w - pad, pad + tick);
  ctx.moveTo(w - pad, h - pad - tick); ctx.lineTo(w - pad, h - pad - 6); ctx.quadraticCurveTo(w - pad, h - pad, w - pad - 6, h - pad); ctx.lineTo(w - pad - tick, h - pad);
  ctx.moveTo(pad + tick, h - pad); ctx.lineTo(pad + 6, h - pad); ctx.quadraticCurveTo(pad, h - pad, pad, h - pad - 6); ctx.lineTo(pad, h - pad - tick);
  ctx.stroke();

  // Top-left index tag ("01 //").
  const headerY = 58;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.font = '600 18px "JetBrains Mono", monospace';
  ctx.fillStyle = `${style.accentHex}d8`;
  const prefix = `${indexTag} // `;
  ctx.fillText(prefix, 48, headerY);
  const prefixW = ctx.measureText(prefix).width;

  // Sleek low-profile title badge with crisp border and restrained tint.
  const badgeText = title.toUpperCase();
  ctx.font = '700 18px "Space Grotesk", "Rajdhani", system-ui, sans-serif';
  const badgeW = Math.min(280, ctx.measureText(badgeText).width + 24);
  const badgeX = 48 + prefixW + 2;
  const badgeY = headerY - 14;
  const badgeH = 28;

  ctx.save();
  ctx.fillStyle = `${style.secondaryHex}22`;
  roundRectPath(ctx, badgeX, badgeY, badgeW, badgeH, 4);
  ctx.fill();
  ctx.strokeStyle = `${style.secondaryHex}cc`;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = style.secondaryHex;
  ctx.fillText(badgeText, badgeX + 12, headerY + 0.5);
  ctx.restore();

  // Clean hairline rule with precision end-cap ticks.
  const ruleY = 86;
  ctx.strokeStyle = `${style.primaryHex}2c`;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(48, ruleY);
  ctx.lineTo(w - 48, ruleY);
  ctx.stroke();

  ctx.strokeStyle = `${style.accentHex}a0`;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(48, ruleY);
  ctx.lineTo(66, ruleY);
  ctx.moveTo(w - 60, ruleY);
  ctx.lineTo(w - 48, ruleY);
  ctx.stroke();

  // Right-side restrained metadata + crisp live status pip.
  if (subtitle) {
    ctx.fillStyle = `${style.accentHex}88`;
    ctx.font = '500 12px "JetBrains Mono", monospace';
    ctx.textAlign = 'right';
    ctx.fillText(subtitle.toUpperCase(), w - 62, headerY);

    ctx.fillStyle = style.primaryHex;
    ctx.beginPath();
    ctx.arc(w - 51, headerY, 3, 0, Math.PI * 2);
    ctx.fill();
  }
}

/** Deterministic character-decode effect matching the boot settle transition. */
const SCRAMBLE_GLYPHS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
export function scrambleLabel(target: string, progress: number): string {
  if (progress >= 0.99) return target;
  const clamped = Math.max(0, progress);
  let out = '';
  for (let i = 0; i < target.length; i++) {
    const ch = target[i];
    if (ch === ' ' || ch === ':' || ch === '/' || ch === '.') {
      out += ch;
      continue;
    }
    const threshold = (i + 1) / Math.max(1, target.length);
    if (clamped >= threshold) {
      out += ch;
    } else {
      const idx = Math.floor((clamped * 37 + i * 13) % SCRAMBLE_GLYPHS.length);
      out += SCRAMBLE_GLYPHS[idx];
    }
  }
  return out;
}
