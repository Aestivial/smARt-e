import * as THREE from 'three';
import type { HologramWidget, StyleConfig, TelemetrySnapshot } from '../../core/types';
import { createGlowSprite } from '../glowUtils';
import { createHoloShaderMaterial } from '../shaders/holoShader';
import type { WidgetInstance } from './widgetTypes';

/**
 * Simplified normalized continent polygons (lon [-180..180], lat [-90..90]) used to bake
 * a crisp holographic dot-matrix Earth texture with zero external network assets.
 */
const CONTINENTS: Array<Array<[number, number]>> = [
  // North America
  [[-168, 66], [-140, 70], [-112, 68], [-88, 60], [-64, 52], [-72, 42], [-80, 26], [-95, 18], [-82, 8], [-92, 16], [-108, 22], [-118, 34], [-130, 50], [-152, 60]],
  // South America
  [[-80, 10], [-62, 10], [-36, -6], [-40, -24], [-56, -38], [-68, -54], [-74, -44], [-72, -18], [-80, -4]],
  // Europe + Asia
  [[-10, 36], [4, 44], [0, 58], [14, 66], [30, 70], [66, 72], [116, 72], [164, 66], [176, 62], [146, 52], [134, 38], [122, 24], [108, 12], [96, 18], [80, 8], [72, 22], [58, 22], [44, 14], [34, 30], [26, 38], [16, 40], [4, 38]],
  // Africa
  [[-16, 16], [-4, 34], [12, 34], [32, 30], [44, 12], [50, 10], [40, -10], [34, -26], [20, -34], [12, -16], [8, 4], [-14, 8]],
  // Australia
  [[114, -20], [132, -12], [146, -18], [152, -32], [138, -36], [118, -34], [112, -26]],
  // Greenland
  [[-52, 62], [-22, 70], [-20, 82], [-56, 80], [-62, 68]],
];

let cachedEarthTex: THREE.CanvasTexture | null = null;

function getEarthDotTexture(): THREE.CanvasTexture {
  if (cachedEarthTex) return cachedEarthTex;
  const w = 512;
  const h = 256;
  const maskCanvas = document.createElement('canvas');
  maskCanvas.width = w;
  maskCanvas.height = h;
  const mctx = maskCanvas.getContext('2d')!;
  mctx.fillStyle = '#000000';
  mctx.fillRect(0, 0, w, h);
  mctx.fillStyle = '#ffffff';
  for (const poly of CONTINENTS) {
    mctx.beginPath();
    poly.forEach(([lon, lat], i) => {
      const x = ((lon + 180) / 360) * w;
      const y = ((90 - lat) / 180) * h;
      if (i === 0) mctx.moveTo(x, y);
      else mctx.lineTo(x, y);
    });
    mctx.closePath();
    mctx.fill();
  }
  const maskData = mctx.getImageData(0, 0, w, h).data;

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, w, h);

  // Faint latitude/longitude graticule.
  ctx.strokeStyle = 'rgba(255,255,255,0.16)';
  ctx.lineWidth = 1;
  for (let gx = 0; gx < w; gx += w / 12) {
    ctx.beginPath();
    ctx.moveTo(gx, 0);
    ctx.lineTo(gx, h);
    ctx.stroke();
  }
  for (let gy = 0; gy < h; gy += h / 6) {
    ctx.beginPath();
    ctx.moveTo(0, gy);
    ctx.lineTo(w, gy);
    ctx.stroke();
  }

  // Crisp holographic landmass dots.
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  for (let y = 4; y < h; y += 5) {
    for (let x = 4; x < w; x += 5) {
      const idx = (y * w + x) * 4;
      if (maskData[idx] > 128) {
        ctx.fillRect(x - 1, y - 1, 2.6, 2.6);
      }
    }
  }

  // Bright coastline outlines.
  ctx.strokeStyle = 'rgba(255,255,255,0.75)';
  ctx.lineWidth = 1.6;
  for (const poly of CONTINENTS) {
    ctx.beginPath();
    poly.forEach(([lon, lat], i) => {
      const x = ((lon + 180) / 360) * w;
      const y = ((90 - lat) / 180) * h;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.closePath();
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  cachedEarthTex = tex;
  return tex;
}

/**
 * Hero 3D Orbital Globe matching the detached desk hologram from the reference video:
 * procedural dot-continent sphere, Fresnel atmosphere shell, tilted cyan/amber orbital rings,
 * deterministic inclined satellite node (simulated track, zero network), and compact tabletop pad.
 */
export class GlobeWidget implements WidgetInstance {
  readonly id: string;
  readonly type = 'globe' as const;
  readonly group = new THREE.Group();

  private earthMat: THREE.MeshBasicMaterial;
  private atmoMat: THREE.ShaderMaterial;
  private wireMat: THREE.LineBasicMaterial;
  private orbitMatA: THREE.MeshBasicMaterial;
  private orbitMatB: THREE.MeshBasicMaterial;
  private collarTickMat: THREE.LineBasicMaterial;
  private halo: THREE.Sprite;
  private satSprite: THREE.Sprite;
  private selectRing: THREE.Mesh;

  private contentGroup = new THREE.Group();
  private globeSpin = new THREE.Group();
  private orbitGroupA = new THREE.Group();
  private orbitGroupB = new THREE.Group();
  private satPivot = new THREE.Group();
  private disposables: Array<{ dispose: () => void }> = [];

  constructor(widget: HologramWidget, style: StyleConfig) {
    this.id = widget.id;
    this.group.userData.widgetId = widget.id;
    this.group.add(this.contentGroup);

    const radius = 0.068;

    // 1) Soft radial atmosphere halo.
    this.halo = createGlowSprite(style.primaryHex, 0.22, 0.42);
    this.contentGroup.add(this.halo);
    this.disposables.push(this.halo.material);

    // 2) Dot-matrix continent sphere (shared cached procedural texture).
    const earthGeo = new THREE.SphereGeometry(radius, 32, 20);
    this.earthMat = new THREE.MeshBasicMaterial({
      map: getEarthDotTexture(),
      color: style.primaryHex,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const earthMesh = new THREE.Mesh(earthGeo, this.earthMat);
    this.globeSpin.add(earthMesh);

    const hitGeo = new THREE.SphereGeometry(radius * 1.24, 12, 10);
    const hitMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false });
    const hitMesh = new THREE.Mesh(hitGeo, hitMat);
    hitMesh.userData.widgetHit = true;
    this.contentGroup.add(hitMesh);
    this.disposables.push(hitGeo, hitMat);

    // 3) Subtle Fresnel atmosphere rim shell.
    const atmoGeo = new THREE.SphereGeometry(radius * 1.03, 28, 18);
    this.atmoMat = createHoloShaderMaterial({
      primaryHex: style.primaryHex,
      secondaryHex: style.accentHex,
      baseAlpha: 0.06,
      rimPower: 2.3,
      scanSpeed: style.scanlineSpeed * 0.7,
      glow: style.glowIntensity * 0.95,
    });
    const atmoMesh = new THREE.Mesh(atmoGeo, this.atmoMat);
    this.globeSpin.add(atmoMesh);

    // 4) Low-contrast inner icosahedral lattice for volumetric depth.
    const latGeo = new THREE.SphereGeometry(radius * 0.99, 14, 10);
    const wireGeo = new THREE.WireframeGeometry(latGeo);
    this.wireMat = new THREE.LineBasicMaterial({
      color: style.primaryHex,
      transparent: true,
      opacity: 0.14,
      blending: THREE.AdditiveBlending,
    });
    this.globeSpin.add(new THREE.LineSegments(wireGeo, this.wireMat));
    this.globeSpin.rotation.z = THREE.MathUtils.degToRad(23.4);
    this.contentGroup.add(this.globeSpin);
    this.disposables.push(earthGeo, this.earthMat, atmoGeo, this.atmoMat, latGeo, wireGeo, this.wireMat);

    // 5) Tilted cyan orbital track ring + glowing simulated satellite beacon (51.6° inclination).
    this.orbitMatA = new THREE.MeshBasicMaterial({
      color: style.primaryHex,
      transparent: true,
      opacity: 0.78,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.orbitMatB = new THREE.MeshBasicMaterial({
      color: style.secondaryHex,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.disposables.push(this.orbitMatA, this.orbitMatB);

    const orbitRingGeo = new THREE.TorusGeometry(radius * 1.32, 0.0014, 6, 64);
    const orbitRing = new THREE.Mesh(orbitRingGeo, this.orbitMatA);
    this.orbitGroupA.add(orbitRing);
    this.orbitGroupA.rotation.set(THREE.MathUtils.degToRad(51.6), 0.35, 0.25);

    this.satSprite = createGlowSprite(style.secondaryHex, 0.026, 0.95);
    this.satSprite.position.set(radius * 1.32, 0, 0);
    this.satPivot.add(this.satSprite);
    this.orbitGroupA.add(this.satPivot);
    this.contentGroup.add(this.orbitGroupA);
    this.disposables.push(orbitRingGeo, this.satSprite.material);

    // 6) Signature surgical-amber segmented bracket arcs hugging the globe equator.
    for (let i = 0; i < 3; i++) {
      const segGeo = new THREE.TorusGeometry(radius * 1.44, 0.0024, 6, 28, Math.PI * 0.22);
      const segMesh = new THREE.Mesh(segGeo, this.orbitMatB);
      segMesh.rotation.z = (i * Math.PI * 2) / 3 + 0.2;
      this.orbitGroupB.add(segMesh);
      this.disposables.push(segGeo);
    }
    this.orbitGroupB.rotation.x = Math.PI * 0.5;
    this.contentGroup.add(this.orbitGroupB);

    // 7) Compact concentric tabletop projection collar ring underneath the globe.
    const collarY = -0.095;
    const collarRingGeo = new THREE.RingGeometry(0.088, 0.096, 48);
    collarRingGeo.rotateX(-Math.PI / 2);
    const collarRing = new THREE.Mesh(collarRingGeo, this.orbitMatA);
    collarRing.position.y = collarY;
    this.contentGroup.add(collarRing);

    const tickPts: THREE.Vector3[] = [];
    for (let i = 0; i < 36; i++) {
      const a = (i / 36) * Math.PI * 2;
      const r0 = i % 3 === 0 ? 0.072 : 0.079;
      tickPts.push(
        new THREE.Vector3(Math.cos(a) * r0, collarY, Math.sin(a) * r0),
        new THREE.Vector3(Math.cos(a) * 0.086, collarY, Math.sin(a) * 0.086),
      );
    }
    const tickGeo = new THREE.BufferGeometry().setFromPoints(tickPts);
    this.collarTickMat = new THREE.LineBasicMaterial({
      color: style.primaryHex,
      transparent: true,
      opacity: 0.65,
      blending: THREE.AdditiveBlending,
    });
    this.contentGroup.add(new THREE.LineSegments(tickGeo, this.collarTickMat));

    // Selection ring.
    const selGeo = new THREE.RingGeometry(0.106, 0.114, 48);
    selGeo.rotateX(-Math.PI / 2);
    const selMat = new THREE.MeshBasicMaterial({
      color: style.secondaryHex,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    this.selectRing = new THREE.Mesh(selGeo, selMat);
    this.selectRing.position.y = collarY;
    this.selectRing.visible = false;
    this.contentGroup.add(this.selectRing);
    this.disposables.push(collarRingGeo, tickGeo, this.collarTickMat, selGeo, selMat);

    this.applyConfig(widget, style);
  }

  applyConfig(widget: HologramWidget, style: StyleConfig): void {
    this.group.visible = widget.visible;
    this.earthMat.color.set(style.primaryHex);
    this.atmoMat.uniforms.uPrimaryColor.value.set(style.primaryHex);
    this.atmoMat.uniforms.uSecondaryColor.value.set(style.accentHex);
    this.atmoMat.uniforms.uGlow.value = style.glowIntensity * 0.95;
    this.wireMat.color.set(style.primaryHex);
    this.orbitMatA.color.set(style.primaryHex);
    this.orbitMatB.color.set(style.secondaryHex);
    this.collarTickMat.color.set(style.primaryHex);
    this.halo.material.color.set(style.primaryHex);
    this.satSprite.material.color.set(style.secondaryHex);
    (this.selectRing.material as THREE.MeshBasicMaterial).color.set(style.secondaryHex);
  }

  setSelected(selected: boolean): void {
    this.selectRing.visible = selected;
  }

  update(
    dt: number,
    elapsedSec: number,
    _style: StyleConfig,
    _telemetry: TelemetrySnapshot,
    reveal: number,
  ): void {
    if (!this.group.visible) return;
    this.atmoMat.uniforms.uTime.value = elapsedSec;
    this.contentGroup.position.y = Math.sin(elapsedSec * 1.55) * 0.004;
    this.contentGroup.scale.setScalar(Math.max(0.001, reveal));
    this.contentGroup.visible = reveal > 0.02;

    this.globeSpin.rotation.y += dt * 0.24;
    this.satPivot.rotation.z += dt * 0.55;
    this.orbitGroupB.rotation.z -= dt * 0.18;
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
  }
}
