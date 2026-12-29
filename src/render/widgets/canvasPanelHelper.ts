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
 * Single-pass frosted glass panel helper (replaces the old 2-plane dark-back + additive stack).
 * Halves draw calls per panel, fixes 360° back-face alpha sorting, adds anisotropic emitter
 * light streaks + rounded bevel glow, and drives horizontal boot/power-off wipes via uReveal.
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
    primaryHex: initialStyle?.primaryHex ?? '#b8e8ff',
    secondaryHex: initialStyle?.secondaryHex ?? '#f5a524',
    glassTintHex: initialStyle?.glassTintHex ?? '#0f1d2e',
    glassOpacity: initialStyle?.glassOpacity ?? 0.56,
    streakStrength: initialStyle?.streakStrength ?? 0.85,
    glow: initialStyle?.glowIntensity ?? 1.08,
  });

  const screenMesh = new THREE.Mesh(screenGeo, glassMat);
  screenMesh.userData.widgetHit = true;
  screenMesh.renderOrder = 2;
  group.add(screenMesh);

  // Subtle selection highlight brackets (visible only when tapped/selected).
  const sw = widthM * 0.535;
  const sh = heightM * 0.55;
  const tk = Math.min(widthM, heightM) * 0.16;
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
    opacity: 0.95,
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
      glassMat.uniforms.uGlassOpacity.value = style.glassOpacity;
      glassMat.uniforms.uStreakStrength.value = style.streakStrength;
      glassMat.uniforms.uGlow.value = style.glowIntensity;
      selMat.color.set(style.secondaryHex);
    },
    updateShader(elapsedSec: number, reveal: number, flash: number) {
      glassMat.uniforms.uTime.value = elapsedSec;
      glassMat.uniforms.uReveal.value = reveal;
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
 * Crisp Swiss-aerospace card chrome matching the Holo B-Pad reference:
 * index pill ("01 //"), glowing surgical-amber badge ("CHRONO"), subtle corner ticks,
 * and clean corner micro-metadata. Drawn cleanly on transparent canvas so the GLSL
 * frosted glass sheet shows through smoothly underneath.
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

  // Inner technical hairline border with corner notches (outer glass bevel is rendered by GLSL).
  ctx.strokeStyle = `${style.primaryHex}44`;
  ctx.lineWidth = 1.5;
  roundRectPath(ctx, 22, 22, w - 44, h - 44, 24);
  ctx.stroke();

  // Crisp corner registration ticks.
  const pad = 22;
  const tick = 16;
  ctx.strokeStyle = `${style.accentHex}b0`;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(pad, pad + 34); ctx.lineTo(pad, pad + 18); ctx.lineTo(pad + 18, pad);
  ctx.moveTo(w - pad - 18, pad); ctx.lineTo(w - pad, pad + 18); ctx.lineTo(w - pad, pad + 34);
  ctx.moveTo(w - pad, h - pad - tick - 12); ctx.lineTo(w - pad, h - pad - 12); ctx.lineTo(w - pad - 16, h - pad);
  ctx.moveTo(pad + 16, h - pad); ctx.lineTo(pad, h - pad - 12); ctx.lineTo(pad, h - pad - tick - 12);
  ctx.stroke();

  // Top-left index + "//" label.
  const headerY = 60;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.font = '600 22px "JetBrains Mono", monospace';
  ctx.fillStyle = `${style.accentHex}ee`;
  const prefix = `${indexTag} // `;
  ctx.fillText(prefix, 48, headerY);
  const prefixW = ctx.measureText(prefix).width;

  // Signature amber rounded pill badge for active card title.
  const badgeText = title.toUpperCase();
  ctx.font = '700 21px "Rajdhani", system-ui, sans-serif';
  const badgeW = Math.min(280, ctx.measureText(badgeText).width + 26);
  const badgeX = 48 + prefixW + 2;
  const badgeY = headerY - 16;
  const badgeH = 32;

  ctx.save();
  ctx.fillStyle = `${style.secondaryHex}30`;
  roundRectPath(ctx, badgeX, badgeY, badgeW, badgeH, 6);
  ctx.fill();
  ctx.strokeStyle = `${style.secondaryHex}ee`;
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = style.secondaryHex;
  ctx.fillText(badgeText, badgeX + 13, headerY + 1);
  ctx.restore();

  // Thin horizontal header underline.
  ctx.strokeStyle = `${style.primaryHex}38`;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(48, 88);
  ctx.lineTo(w - 48, 88);
  ctx.stroke();

  // Right-side restrained monospace micro-metadata.
  if (subtitle) {
    ctx.fillStyle = `${style.accentHex}99`;
    ctx.font = '500 13px "JetBrains Mono", monospace';
    ctx.textAlign = 'right';
    ctx.fillText(subtitle.toUpperCase(), w - 48, headerY - 8);
    ctx.fillStyle = `${style.primaryHex}88`;
    ctx.font = '500 12px "JetBrains Mono", monospace';
    ctx.fillText('OPTIC // LIVE', w - 48, headerY + 12);
  }
}

/** Simple deterministic character-decode effect matching the boot settle in the reference video. */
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
