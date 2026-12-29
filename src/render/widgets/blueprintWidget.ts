import * as THREE from 'three';
import type { BlueprintShape, HologramWidget, StyleConfig } from '../../core/types';
import { createHoloShaderMaterial } from '../shaders/holoShader';
import type { WidgetInstance } from './widgetTypes';

export class BlueprintWidget implements WidgetInstance {
  readonly id: string;
  readonly type = 'blueprint' as const;
  readonly group = new THREE.Group();
  private currentShape: BlueprintShape = 'torus-knot';
  private modelGroup = new THREE.Group();
  private solidMat: THREE.ShaderMaterial;
  private wireMat: THREE.LineBasicMaterial;
  private ringMat: THREE.MeshBasicMaterial;
  private selectRing: THREE.Mesh;
  private modelDisposables: Array<{ dispose: () => void }> = [];
  private sharedDisposables: Array<{ dispose: () => void }> = [];

  constructor(widget: HologramWidget, style: StyleConfig) {
    this.id = widget.id;
    this.group.userData.widgetId = widget.id;

    this.solidMat = createHoloShaderMaterial({
      primaryHex: style.primaryHex,
      secondaryHex: style.secondaryHex,
      baseAlpha: 0.18,
      rimPower: 1.9,
      scanSpeed: style.scanlineSpeed,
      glow: style.glowIntensity,
    });
    this.wireMat = new THREE.LineBasicMaterial({
      color: style.accentHex,
      transparent: true,
      opacity: 0.65,
      blending: THREE.AdditiveBlending,
    });
    this.ringMat = new THREE.MeshBasicMaterial({
      color: style.secondaryHex,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });

    const baseRingGeo = new THREE.RingGeometry(0.064, 0.072, 40);
    baseRingGeo.rotateX(-Math.PI / 2);
    const baseRing = new THREE.Mesh(baseRingGeo, this.ringMat);
    baseRing.position.y = -0.07;
    this.group.add(baseRing);

    const selGeo = new THREE.RingGeometry(0.088, 0.095, 40);
    selGeo.rotateX(-Math.PI / 2);
    const selMat = new THREE.MeshBasicMaterial({
      color: style.accentHex,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    this.selectRing = new THREE.Mesh(selGeo, selMat);
    this.selectRing.position.y = -0.07;
    this.selectRing.visible = false;
    this.group.add(this.selectRing);

    this.group.add(this.modelGroup);
    this.sharedDisposables.push(this.solidMat, this.wireMat, this.ringMat, baseRingGeo, selGeo, selMat);

    this.buildShape((widget.config?.shape as BlueprintShape) || 'torus-knot');
    this.applyConfig(widget, style);
  }

  private buildShape(shape: BlueprintShape): void {
    this.modelGroup.clear();
    for (const d of this.modelDisposables) d.dispose();
    this.modelDisposables = [];
    this.currentShape = shape;

    let geo: THREE.BufferGeometry;
    if (shape === 'icosahedron') {
      geo = new THREE.IcosahedronGeometry(0.056, 1);
    } else if (shape === 'cube') {
      geo = new THREE.BoxGeometry(0.078, 0.078, 0.078, 2, 2, 2);
    } else {
      geo = new THREE.TorusKnotGeometry(0.039, 0.012, 72, 10);
    }

    const mesh = new THREE.Mesh(geo, this.solidMat);
    const wireGeo = new THREE.WireframeGeometry(geo);
    const wire = new THREE.LineSegments(wireGeo, this.wireMat);

    // Solid hit sphere so tapping between torus loops always registers Blueprint cleanly.
    const hitGeo = new THREE.SphereGeometry(0.068, 12, 10);
    const hitMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false });
    const hitMesh = new THREE.Mesh(hitGeo, hitMat);
    hitMesh.userData.widgetHit = true;

    this.modelGroup.add(mesh, wire, hitMesh);
    this.modelDisposables.push(geo, wireGeo, hitGeo, hitMat);
  }

  applyConfig(widget: HologramWidget, style: StyleConfig): void {
    this.group.visible = widget.visible;

    const requested = (widget.config?.shape as BlueprintShape) || 'torus-knot';
    if (requested !== this.currentShape) this.buildShape(requested);

    this.solidMat.uniforms.uPrimaryColor.value.set(style.primaryHex);
    this.solidMat.uniforms.uSecondaryColor.value.set(style.secondaryHex);
    this.solidMat.uniforms.uScanSpeed.value = style.scanlineSpeed;
    this.solidMat.uniforms.uGlow.value = style.glowIntensity;
    this.wireMat.color.set(style.accentHex);
    this.ringMat.color.set(style.secondaryHex);
    (this.selectRing.material as THREE.MeshBasicMaterial).color.set(style.accentHex);
  }

  setSelected(selected: boolean): void {
    this.selectRing.visible = selected;
  }

  update(
    dt: number,
    elapsedSec: number,
    _style: StyleConfig,
    _telemetry: unknown,
    reveal: number,
  ): void {
    if (!this.group.visible) return;
    this.solidMat.uniforms.uTime.value = elapsedSec;
    this.modelGroup.rotation.y += dt * 0.65;
    this.modelGroup.rotation.x += dt * 0.28;
    this.modelGroup.position.y = Math.sin(elapsedSec * 1.9 + 1.4) * 0.006;
    this.group.scale.setScalar(Math.max(0.001, reveal));
  }

  dispose(): void {
    for (const d of this.modelDisposables) d.dispose();
    for (const d of this.sharedDisposables) d.dispose();
  }
}
