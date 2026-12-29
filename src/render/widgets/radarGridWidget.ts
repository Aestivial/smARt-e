import * as THREE from 'three';
import type { HologramWidget, StyleConfig, TelemetrySnapshot } from '../../core/types';
import { createRadarGridMaterial } from '../shaders/holoShader';
import type { WidgetInstance } from './widgetTypes';

export class RadarGridWidget implements WidgetInstance {
  readonly id: string;
  readonly type = 'radar-grid' as const;
  readonly group = new THREE.Group();
  private gridMat: THREE.ShaderMaterial;
  private gridMesh: THREE.Mesh;
  private cornerBrackets: THREE.LineSegments;
  private baseOpacity = 0.34;
  private disposables: Array<{ dispose: () => void }> = [];

  constructor(widget: HologramWidget, style: StyleConfig) {
    this.id = widget.id;
    this.group.userData.widgetId = widget.id;

    // Expands symmetrically across ~1.05m tabletop space around the Base Phone anchor.
    const geo = new THREE.PlaneGeometry(1.08, 1.08, 1, 1);
    geo.rotateX(-Math.PI / 2);
    this.gridMat = createRadarGridMaterial(style.primaryHex, style.secondaryHex);
    this.gridMesh = new THREE.Mesh(geo, this.gridMat);
    this.gridMesh.userData.widgetHit = true;
    this.group.add(this.gridMesh);

    // Subtle outer desk calibration brackets defining the expanded tabletop zone.
    const hw = 0.56;
    const hd = 0.36;
    const c = 0.08;
    const pts = [
      new THREE.Vector3(-hw, 0.004, -hd), new THREE.Vector3(-hw + c, 0.004, -hd),
      new THREE.Vector3(-hw, 0.004, -hd), new THREE.Vector3(-hw, 0.004, -hd + c),
      new THREE.Vector3(hw, 0.004, -hd), new THREE.Vector3(hw - c, 0.004, -hd),
      new THREE.Vector3(hw, 0.004, -hd), new THREE.Vector3(hw, 0.004, -hd + c),
      new THREE.Vector3(hw, 0.004, hd), new THREE.Vector3(hw - c, 0.004, hd),
      new THREE.Vector3(hw, 0.004, hd), new THREE.Vector3(hw, 0.004, hd - c),
      new THREE.Vector3(-hw, 0.004, hd), new THREE.Vector3(-hw + c, 0.004, hd),
      new THREE.Vector3(-hw, 0.004, hd), new THREE.Vector3(-hw, 0.004, hd - c),
    ];
    const bGeo = new THREE.BufferGeometry().setFromPoints(pts);
    const bMat = new THREE.LineBasicMaterial({
      color: style.secondaryHex,
      transparent: true,
      opacity: 0.65,
      blending: THREE.AdditiveBlending,
    });
    this.cornerBrackets = new THREE.LineSegments(bGeo, bMat);
    this.group.add(this.cornerBrackets);
    this.disposables.push(geo, this.gridMat, bGeo, bMat);

    this.applyConfig(widget, style);
  }

  applyConfig(widget: HologramWidget, style: StyleConfig): void {
    this.group.visible = widget.visible;
    this.baseOpacity = style.gridOpacity;

    this.gridMat.uniforms.uPrimaryColor.value.set(style.primaryHex);
    this.gridMat.uniforms.uSecondaryColor.value.set(style.secondaryHex);
    this.gridMat.uniforms.uOpacity.value = style.gridOpacity;
    (this.cornerBrackets.material as THREE.LineBasicMaterial).color.set(style.secondaryHex);
  }

  setSelected(selected: boolean): void {
    (this.cornerBrackets.material as THREE.LineBasicMaterial).opacity = selected ? 1.0 : 0.62;
  }

  update(
    _dt: number,
    elapsedSec: number,
    _style: StyleConfig,
    _telemetry: TelemetrySnapshot,
    reveal: number,
  ): void {
    if (!this.group.visible) return;
    this.gridMat.uniforms.uTime.value = elapsedSec;
    this.gridMat.uniforms.uOpacity.value = this.baseOpacity * reveal;
    this.cornerBrackets.visible = reveal > 0.15;
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
  }
}
