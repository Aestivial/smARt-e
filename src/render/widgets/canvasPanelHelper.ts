import * as THREE from 'three';
import type { StyleConfig } from '../../core/types';

export interface HoloPanelBundle {
  group: THREE.Group;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  texture: THREE.CanvasTexture;
  frameMat: THREE.LineBasicMaterial;
  screenMat: THREE.MeshBasicMaterial;
  selectRing: THREE.LineSegments;
  markDirty: () => void;
  applyStyle: (style: StyleConfig) => void;
  dispose: () => void;
}

/**
 * Shared floating glass panel helper with corner bracket outlines and dirty-checked CanvasTexture.
 * Re-uploads pixels to the GPU ONLY when content or style changes (~0 CPU cost on idle frames).
 */
export function createHoloPanel(
  widthM: number,
  heightM: number,
  canvasW = 512,
  canvasH = 280,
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

  // Subtle dark tinted glass backing improves text contrast on bright sunlit tables in live AR.
  const backGeo = new THREE.PlaneGeometry(widthM, heightM);
  const backMat = new THREE.MeshBasicMaterial({
    color: 0x040a14,
    transparent: true,
    opacity: 0.36,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const backMesh = new THREE.Mesh(backGeo, backMat);
  backMesh.position.z = -0.001;
  group.add(backMesh);

  const screenGeo = new THREE.PlaneGeometry(widthM, heightM);
  const screenMat = new THREE.MeshBasicMaterial({
    map: texture,
    transparent: true,
    opacity: 0.96,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const screenMesh = new THREE.Mesh(screenGeo, screenMat);
  screenMesh.userData.widgetHit = true;
  group.add(screenMesh);

  // Thin outer glowing wireframe frame.
  const hw = widthM * 0.52;
  const hh = heightM * 0.54;
  const framePts = [
    new THREE.Vector3(-hw, -hh, -0.002),
    new THREE.Vector3(hw, -hh, -0.002),
    new THREE.Vector3(hw, -hh, -0.002),
    new THREE.Vector3(hw, hh, -0.002),
    new THREE.Vector3(hw, hh, -0.002),
    new THREE.Vector3(-hw, hh, -0.002),
    new THREE.Vector3(-hw, hh, -0.002),
    new THREE.Vector3(-hw, -hh, -0.002),
  ];
  const frameGeo = new THREE.BufferGeometry().setFromPoints(framePts);
  const frameMat = new THREE.LineBasicMaterial({
    color: 0x38e8ff,
    transparent: true,
    opacity: 0.55,
    blending: THREE.AdditiveBlending,
  });
  const frameLines = new THREE.LineSegments(frameGeo, frameMat);
  group.add(frameLines);

  // Selection highlight bracket (visible only when tapped/selected).
  const sw = widthM * 0.57;
  const sh = heightM * 0.6;
  const selPts = [
    new THREE.Vector3(-sw, -sh, 0.003), new THREE.Vector3(-sw + 0.03, -sh, 0.003),
    new THREE.Vector3(-sw, -sh, 0.003), new THREE.Vector3(-sw, -sh + 0.03, 0.003),
    new THREE.Vector3(sw, -sh, 0.003), new THREE.Vector3(sw - 0.03, -sh, 0.003),
    new THREE.Vector3(sw, -sh, 0.003), new THREE.Vector3(sw, -sh + 0.03, 0.003),
    new THREE.Vector3(sw, sh, 0.003), new THREE.Vector3(sw - 0.03, sh, 0.003),
    new THREE.Vector3(sw, sh, 0.003), new THREE.Vector3(sw, sh - 0.03, 0.003),
    new THREE.Vector3(-sw, sh, 0.003), new THREE.Vector3(-sw + 0.03, sh, 0.003),
    new THREE.Vector3(-sw, sh, 0.003), new THREE.Vector3(-sw, sh - 0.03, 0.003),
  ];
  const selGeo = new THREE.BufferGeometry().setFromPoints(selPts);
  const selMat = new THREE.LineBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.95,
    blending: THREE.AdditiveBlending,
  });
  const selectRing = new THREE.LineSegments(selGeo, selMat);
  selectRing.visible = false;
  group.add(selectRing);

  return {
    group,
    canvas,
    ctx,
    texture,
    frameMat,
    screenMat,
    selectRing,
    markDirty() {
      texture.needsUpdate = true;
    },
    applyStyle(style: StyleConfig) {
      frameMat.color.set(style.primaryHex);
      selMat.color.set(style.accentHex);
    },
    dispose() {
      backGeo.dispose();
      backMat.dispose();
      screenGeo.dispose();
      screenMat.dispose();
      frameGeo.dispose();
      frameMat.dispose();
      selGeo.dispose();
      selMat.dispose();
      texture.dispose();
    },
  };
}

export function drawPanelBackdrop(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  style: StyleConfig,
  title: string,
  subtitle = '',
): void {
  ctx.clearRect(0, 0, w, h);

  // Subtle glowing radial tint (additive blending turns black into transparent!).
  const bg = ctx.createLinearGradient(0, 0, w, h);
  bg.addColorStop(0, `${style.primaryHex}24`);
  bg.addColorStop(0.55, `${style.secondaryHex}0e`);
  bg.addColorStop(1, `${style.primaryHex}18`);
  ctx.fillStyle = bg;
  ctx.fillRect(8, 8, w - 16, h - 16);

  // Outer panel stroke + header divider.
  ctx.strokeStyle = `${style.primaryHex}bb`;
  ctx.lineWidth = 2.5;
  ctx.strokeRect(10, 10, w - 20, h - 20);

  // Accent corner ticks.
  const c = 20;
  ctx.strokeStyle = style.accentHex;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(10, 10 + c); ctx.lineTo(10, 10); ctx.lineTo(10 + c, 10);
  ctx.moveTo(w - 10 - c, 10); ctx.lineTo(w - 10, 10); ctx.lineTo(w - 10, 10 + c);
  ctx.moveTo(w - 10, h - 10 - c); ctx.lineTo(w - 10, h - 10); ctx.lineTo(w - 10 - c, h - 10);
  ctx.moveTo(10 + c, h - 10); ctx.lineTo(10, h - 10); ctx.lineTo(10, h - 10 - c);
  ctx.stroke();

  // Subtle horizontal scanlines.
  ctx.fillStyle = `${style.primaryHex}0e`;
  for (let y = 16; y < h - 16; y += 6) {
    ctx.fillRect(12, y, w - 24, 1.5);
  }

  // Title header bar.
  ctx.fillStyle = `${style.primaryHex}22`;
  ctx.fillRect(14, 14, w - 28, 42);
  ctx.fillStyle = style.accentHex;
  ctx.font = '700 22px "Rajdhani", system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(title.toUpperCase(), 28, 35);

  if (subtitle) {
    ctx.fillStyle = `${style.secondaryHex}ee`;
    ctx.font = '600 13px "JetBrains Mono", monospace';
    ctx.textAlign = 'right';
    ctx.fillText(subtitle.toUpperCase(), w - 26, 36);
  }
}
