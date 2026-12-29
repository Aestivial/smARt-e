import * as THREE from 'three';
import type { HologramWidget, StyleConfig, TelemetrySnapshot } from '../../core/types';
import { createGlowSprite } from '../glowUtils';
import { createBeamConeMaterial, createHoloShaderMaterial } from '../shaders/holoShader';
import type { WidgetInstance } from './widgetTypes';

export class ArcCoreWidget implements WidgetInstance {
  readonly id: string;
  readonly type = 'arc-core' as const;
  readonly group = new THREE.Group();

  private coreMat: THREE.ShaderMaterial;
  private shellMat: THREE.ShaderMaterial;
  private shellWireMat: THREE.LineBasicMaterial;
  private beamMat: THREE.ShaderMaterial;
  private ringMatA: THREE.MeshBasicMaterial;
  private ringMatB: THREE.MeshBasicMaterial;
  private tickMat: THREE.LineBasicMaterial;
  private moteMat: THREE.PointsMaterial;
  private halo: THREE.Sprite;
  private baseGlow: THREE.Sprite;
  private selectRing: THREE.Mesh;

  private outerGyro = new THREE.Group();
  private midGyro = new THREE.Group();
  private innerGyro = new THREE.Group();
  private coreSphere: THREE.Mesh;
  private motes: THREE.Points;
  private moteBaseY: Float32Array;
  private disposables: Array<{ dispose: () => void }> = [];

  constructor(widget: HologramWidget, style: StyleConfig) {
    this.id = widget.id;
    this.group.userData.widgetId = widget.id;

    // 1) Volumetric projection beam rising from Base Phone screen (local y = -0.145 up to core).
    const beamGeo = new THREE.CylinderGeometry(0.115, 0.038, 0.165, 32, 1, true);
    this.beamMat = createBeamConeMaterial(style.primaryHex, style.secondaryHex);
    const beam = new THREE.Mesh(beamGeo, this.beamMat);
    beam.position.y = -0.068;
    this.group.add(beam);
    this.disposables.push(beamGeo, this.beamMat);

    // 2) Soft radial emitter halos (zero-cost fake bloom).
    this.halo = createGlowSprite(style.primaryHex, 0.24, 0.58);
    this.group.add(this.halo);
    this.baseGlow = createGlowSprite(style.secondaryHex, 0.14, 0.45);
    this.baseGlow.position.y = -0.135;
    this.group.add(this.baseGlow);
    this.disposables.push(this.halo.material, this.baseGlow.material);

    // 3) Inner glowing plasma core + Fresnel outer lattice shell.
    const coreGeo = new THREE.IcosahedronGeometry(0.034, 2);
    this.coreMat = createHoloShaderMaterial({
      primaryHex: style.accentHex,
      secondaryHex: style.primaryHex,
      baseAlpha: 0.42,
      rimPower: 1.5,
      scanSpeed: style.scanlineSpeed,
      glow: style.glowIntensity * 1.25,
    });
    this.coreSphere = new THREE.Mesh(coreGeo, this.coreMat);
    this.group.add(this.coreSphere);
    this.disposables.push(coreGeo, this.coreMat);

    // Focused invisible hit volume matching the core & gyro rings (never motes/halo/beam!).
    const hitGeo = new THREE.SphereGeometry(0.082, 12, 10);
    const hitMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false });
    const hitMesh = new THREE.Mesh(hitGeo, hitMat);
    hitMesh.userData.widgetHit = true;
    this.group.add(hitMesh);
    this.disposables.push(hitGeo, hitMat);

    const shellGeo = new THREE.IcosahedronGeometry(0.056, 1);
    const shellWireGeo = new THREE.WireframeGeometry(shellGeo);
    this.shellMat = createHoloShaderMaterial({
      primaryHex: style.primaryHex,
      secondaryHex: style.secondaryHex,
      baseAlpha: 0.16,
      rimPower: 2.2,
      scanSpeed: style.scanlineSpeed,
      glow: style.glowIntensity,
    });
    this.shellWireMat = new THREE.LineBasicMaterial({
      color: style.primaryHex,
      transparent: true,
      opacity: 0.55,
      blending: THREE.AdditiveBlending,
    });
    const shellWire = new THREE.LineSegments(shellWireGeo, this.shellWireMat);
    this.innerGyro.add(shellWire);
    this.group.add(this.innerGyro);
    this.disposables.push(shellGeo, shellWireGeo, this.shellMat, this.shellWireMat);

    // 4) Counter-rotating segmented Stark gyroscopic arc rings.
    this.ringMatA = new THREE.MeshBasicMaterial({
      color: style.primaryHex,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.ringMatB = new THREE.MeshBasicMaterial({
      color: style.secondaryHex,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.disposables.push(this.ringMatA, this.ringMatB);

    for (let i = 0; i < 3; i++) {
      const arc = new THREE.TorusGeometry(0.088, 0.0028, 6, 36, Math.PI * 0.48);
      const mesh = new THREE.Mesh(arc, this.ringMatA);
      mesh.rotation.z = (i * Math.PI * 2) / 3;
      this.midGyro.add(mesh);
      this.disposables.push(arc);
    }
    this.midGyro.rotation.x = Math.PI * 0.34;
    this.group.add(this.midGyro);

    for (let i = 0; i < 5; i++) {
      const arc = new THREE.TorusGeometry(0.114, 0.0022, 6, 28, Math.PI * 0.28);
      const mesh = new THREE.Mesh(arc, this.ringMatB);
      mesh.rotation.z = (i * Math.PI * 2) / 5;
      this.outerGyro.add(mesh);
      this.disposables.push(arc);
    }
    this.outerGyro.rotation.x = Math.PI * 0.5;
    this.group.add(this.outerGyro);

    // 5) Crisp radial degree tick marks around the horizontal equator.
    const tickPts: THREE.Vector3[] = [];
    for (let i = 0; i < 48; i++) {
      const a = (i / 48) * Math.PI * 2;
      const r0 = i % 4 === 0 ? 0.122 : 0.128;
      const r1 = 0.136;
      tickPts.push(
        new THREE.Vector3(Math.cos(a) * r0, 0, Math.sin(a) * r0),
        new THREE.Vector3(Math.cos(a) * r1, 0, Math.sin(a) * r1),
      );
    }
    const tickGeo = new THREE.BufferGeometry().setFromPoints(tickPts);
    this.tickMat = new THREE.LineBasicMaterial({
      color: style.primaryHex,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
    });
    const ticks = new THREE.LineSegments(tickGeo, this.tickMat);
    this.group.add(ticks);
    this.disposables.push(tickGeo, this.tickMat);

    // 6) Lightweight floating rising energy motes (48 points = 1 draw call).
    const count = 48;
    const positions = new Float32Array(count * 3);
    this.moteBaseY = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const r = 0.025 + Math.random() * 0.11;
      const y = -0.13 + Math.random() * 0.25;
      positions[i * 3] = Math.cos(angle) * r;
      positions[i * 3 + 1] = y;
      positions[i * 3 + 2] = Math.sin(angle) * r;
      this.moteBaseY[i] = y;
    }
    const moteGeo = new THREE.BufferGeometry();
    moteGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    this.moteMat = new THREE.PointsMaterial({
      color: style.accentHex,
      size: 0.006,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.motes = new THREE.Points(moteGeo, this.moteMat);
    this.group.add(this.motes);
    this.disposables.push(moteGeo, this.moteMat);

    // Selection halo ring.
    const selGeo = new THREE.RingGeometry(0.145, 0.151, 48);
    selGeo.rotateX(-Math.PI / 2);
    const selMat = new THREE.MeshBasicMaterial({
      color: style.accentHex,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    this.selectRing = new THREE.Mesh(selGeo, selMat);
    this.selectRing.visible = false;
    this.group.add(this.selectRing);
    this.disposables.push(selGeo, selMat);

    this.applyConfig(widget, style);
  }

  applyConfig(widget: HologramWidget, style: StyleConfig): void {
    this.group.visible = widget.visible;

    this.coreMat.uniforms.uPrimaryColor.value.set(style.accentHex);
    this.coreMat.uniforms.uSecondaryColor.value.set(style.primaryHex);
    this.coreMat.uniforms.uScanSpeed.value = style.scanlineSpeed;
    this.coreMat.uniforms.uGlow.value = style.glowIntensity * 1.25;

    this.beamMat.uniforms.uPrimaryColor.value.set(style.primaryHex);
    this.beamMat.uniforms.uSecondaryColor.value.set(style.secondaryHex);
    this.beamMat.uniforms.uGlow.value = style.glowIntensity;

    this.ringMatA.color.set(style.primaryHex);
    this.ringMatB.color.set(style.secondaryHex);
    this.shellWireMat.color.set(style.primaryHex);
    this.tickMat.color.set(style.primaryHex);
    this.moteMat.color.set(style.accentHex);
    this.halo.material.color.set(style.primaryHex);
    this.baseGlow.material.color.set(style.secondaryHex);
    (this.selectRing.material as THREE.MeshBasicMaterial).color.set(style.accentHex);
  }

  setSelected(selected: boolean): void {
    this.selectRing.visible = selected;
  }

  update(
    dt: number,
    elapsedSec: number,
    style: StyleConfig,
    _telemetry: TelemetrySnapshot,
    reveal: number,
  ): void {
    if (!this.group.visible) return;
    this.coreMat.uniforms.uTime.value = elapsedSec;
    this.beamMat.uniforms.uTime.value = elapsedSec;
    this.group.scale.setScalar(Math.max(0.001, reveal));

    this.coreSphere.rotation.y += dt * 0.9;
    this.coreSphere.rotation.x += dt * 0.45;
    this.innerGyro.rotation.y -= dt * 0.6;
    this.innerGyro.rotation.z += dt * 0.3;
    this.midGyro.rotation.z += dt * 0.85;
    this.midGyro.rotation.y += dt * 0.25;
    this.outerGyro.rotation.z -= dt * 0.42;

    const pulse = 1 + 0.055 * Math.sin(elapsedSec * 3.4);
    this.coreSphere.scale.setScalar(pulse);
    this.halo.scale.setScalar(0.24 * pulse * (0.9 + style.glowIntensity * 0.12));

    const posAttr = this.motes.geometry.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < posAttr.count; i++) {
      const y = ((this.moteBaseY[i] + 0.13 + elapsedSec * 0.045) % 0.26) - 0.13;
      posAttr.setY(i, y);
    }
    posAttr.needsUpdate = true;
    this.motes.rotation.y += dt * 0.22;
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
  }
}
