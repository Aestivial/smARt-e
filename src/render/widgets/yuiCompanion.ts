import * as THREE from 'three';
import type { StyleConfig } from '../../core/types';
import { createGlowSprite } from '../glowUtils';
import { createHoloShaderMaterial } from '../shaders/holoShader';
import type { LoadedYuiAsset } from '../yuiAssetLoader';
import { YuiChoreography } from '../yuiChoreography';
import { ORB_CENTER_Y } from './orbCore';

export const YUI_COMPANION_ID = '__yui-companion__';

const TRAIL_COUNT = 26;

function createChibiFaceTexture(blinking = false): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;

  // Soft warm porcelain skin tone with gentle cheek blush.
  ctx.fillStyle = '#fff1ea';
  ctx.fillRect(0, 0, 128, 128);

  const blushL = ctx.createRadialGradient(34, 78, 2, 34, 78, 16);
  blushL.addColorStop(0, 'rgba(255, 138, 165, 0.45)');
  blushL.addColorStop(1, 'rgba(255, 138, 165, 0)');
  ctx.fillStyle = blushL;
  ctx.fillRect(14, 58, 40, 40);

  const blushR = ctx.createRadialGradient(94, 78, 2, 94, 78, 16);
  blushR.addColorStop(0, 'rgba(255, 138, 165, 0.45)');
  blushR.addColorStop(1, 'rgba(255, 138, 165, 0)');
  ctx.fillStyle = blushR;
  ctx.fillRect(74, 58, 40, 40);

  // Expressive anime eyes (dark espresso iris + soft sky-cyan lower shine).
  const drawEye = (cx: number, cy: number) => {
    if (blinking) {
      ctx.strokeStyle = '#332533';
      ctx.lineWidth = 4;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(cx, cy + 4, 11, Math.PI * 1.15, Math.PI * 1.85);
      ctx.stroke();
      return;
    }

    ctx.fillStyle = '#1f1826';
    ctx.beginPath();
    ctx.ellipse(cx, cy, 11, 14, 0, 0, Math.PI * 2);
    ctx.fill();

    const irisGrad = ctx.createLinearGradient(cx, cy - 8, cx, cy + 12);
    irisGrad.addColorStop(0, '#2a2238');
    irisGrad.addColorStop(0.55, '#594263');
    irisGrad.addColorStop(1, '#7ce2ff');
    ctx.fillStyle = irisGrad;
    ctx.beginPath();
    ctx.ellipse(cx, cy + 2, 8.5, 10.5, 0, 0, Math.PI * 2);
    ctx.fill();

    // Primary sparkle catchlight.
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(cx - 3.5, cy - 5, 3.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(cx + 3.5, cy + 4, 1.8, 0, Math.PI * 2);
    ctx.fill();
  };

  drawEye(43, 62);
  drawEye(85, 62);

  // Gentle cheerful smile.
  ctx.strokeStyle = '#cf6d7c';
  ctx.lineWidth = 2.6;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(64, 80, 9, Math.PI * 0.16, Math.PI * 0.84);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createWingGeometry(upper: boolean): THREE.ShapeGeometry {
  const shape = new THREE.Shape();
  if (upper) {
    shape.moveTo(0, 0);
    shape.bezierCurveTo(0.012, 0.018, 0.036, 0.036, 0.046, 0.022);
    shape.bezierCurveTo(0.052, 0.008, 0.032, -0.006, 0.012, -0.006);
    shape.quadraticCurveTo(0.004, -0.004, 0, 0);
  } else {
    shape.moveTo(0, -0.003);
    shape.bezierCurveTo(0.010, -0.002, 0.028, -0.012, 0.027, -0.026);
    shape.bezierCurveTo(0.024, -0.036, 0.009, -0.026, 0.003, -0.012);
    shape.closePath();
  }
  return new THREE.ShapeGeometry(shape, 12);
}

/**
 * Animated SAO Navigation Pixie companion ("Yui") orbiting the central floating Orb.
 *
 * Uses a stylized procedural fairy placeholder by default (zero external asset dependency,
 * expressive blinking eyes, flowing Aincrad dress, fluttering translucent butterfly wings,
 * glowing heart pendant, and curved pixie-dust orbit trail). Supports hot-swapping any
 * user-exported VRoid Studio `.vrm` or `.glb` asset via `setCustomAsset()`.
 */
export class YuiCompanion {
  readonly group = new THREE.Group();
  readonly hitMesh: THREE.Mesh;

  private orbitPivot = new THREE.Group();
  private bodyTilt = new THREE.Group();
  private placeholderRig = new THREE.Group();
  private customSlot = new THREE.Group();
  private customAsset: LoadedYuiAsset | null = null;

  private wingL = new THREE.Group();
  private wingR = new THREE.Group();
  private armL = new THREE.Group();
  private armR = new THREE.Group();
  private faceMat: THREE.MeshBasicMaterial;
  private faceTexOpen: THREE.CanvasTexture;
  private faceTexBlink: THREE.CanvasTexture;
  private wingMat: THREE.ShaderMaterial;
  private auraSprite: THREE.Sprite;
  private dressMat: THREE.MeshStandardMaterial;
  private trimMat: THREE.MeshBasicMaterial;
  private pendantMat: THREE.MeshBasicMaterial;
  private trailGeo: THREE.BufferGeometry;
  private trailPos: Float32Array;
  private trailMat: THREE.PointsMaterial;
  private trailPoints: THREE.Vector3[] = [];
  private trailAccum = 0;

  private orbitBehavior = new YuiChoreography({
    orbRadius: 0.122,
    tableRadius: 0.152,
    height: -0.025,
    orbMode: false,
  });
  private tmpCamLocal = new THREE.Vector3();
  private twirlTimer = 0;
  private blinkTimer = 3.2;
  private disposables: Array<{ dispose: () => void }> = [];

  constructor(style: StyleConfig) {
    this.group.name = 'yui-companion-root';
    this.group.position.set(0, ORB_CENTER_Y, 0);
    this.group.visible = false;

    this.group.add(this.orbitPivot);
    this.orbitPivot.add(this.bodyTilt);
    this.bodyTilt.add(this.placeholderRig);
    this.bodyTilt.add(this.customSlot);

    // Subtle pixie aura halo floating behind Yui (shared smoothly for both placeholder & custom VRM).
    this.auraSprite = createGlowSprite(style.primaryHex, 0.12, 0.42);
    this.auraSprite.position.set(0, 0.048, -0.008);
    this.bodyTilt.add(this.auraSprite);
    this.disposables.push(this.auraSprite.material);

    // ---- Stylized Navigation Pixie Placeholder ----
    const hairMat = new THREE.MeshStandardMaterial({
      color: 0x261d29,
      roughness: 0.46,
      metalness: 0.08,
      emissive: new THREE.Color(0x140d1d),
      emissiveIntensity: 0.45,
    });
    const skinMat = new THREE.MeshStandardMaterial({
      color: 0xfff1ea,
      roughness: 0.68,
      metalness: 0.02,
      emissive: new THREE.Color(0xffe6dc),
      emissiveIntensity: 0.25,
    });
    this.dressMat = new THREE.MeshStandardMaterial({
      color: 0xf4f9ff,
      roughness: 0.42,
      metalness: 0.12,
      emissive: new THREE.Color(style.primaryHex),
      emissiveIntensity: 0.28,
      transparent: true,
      opacity: 0.94,
    });
    this.trimMat = new THREE.MeshBasicMaterial({
      color: style.secondaryHex,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
    });
    this.pendantMat = new THREE.MeshBasicMaterial({
      color: style.primaryHex,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
    });
    this.disposables.push(hairMat, skinMat, this.dressMat, this.trimMat, this.pendantMat);

    // Head + blinking anime face decal.
    const headGeo = new THREE.SphereGeometry(0.0175, 20, 16);
    const head = new THREE.Mesh(headGeo, skinMat);
    head.position.set(0, 0.072, 0);
    this.placeholderRig.add(head);
    this.disposables.push(headGeo);

    this.faceTexOpen = createChibiFaceTexture(false);
    this.faceTexBlink = createChibiFaceTexture(true);
    this.faceMat = new THREE.MeshBasicMaterial({
      map: this.faceTexOpen,
      transparent: false,
    });
    const faceGeo = new THREE.SphereGeometry(0.0178, 16, 12, Math.PI * 0.26, Math.PI * 0.48, Math.PI * 0.28, Math.PI * 0.48);
    const face = new THREE.Mesh(faceGeo, this.faceMat);
    // Three.js SphereGeometry places phi = 0.5*PI directly on +Z, so keep rotation.y = 0.
    face.rotation.y = 0;
    face.position.set(0, 0.072, 0);
    this.placeholderRig.add(face);
    this.disposables.push(this.faceTexOpen, this.faceTexBlink, this.faceMat, faceGeo);

    // Hair cap + flowing back hair + twin curved cheek locks.
    const hairCapGeo = new THREE.SphereGeometry(0.0192, 18, 14, 0, Math.PI * 2, 0, Math.PI * 0.56);
    const hairCap = new THREE.Mesh(hairCapGeo, hairMat);
    hairCap.position.set(0, 0.074, -0.002);
    hairCap.rotation.x = -0.18;
    this.placeholderRig.add(hairCap);

    const backHairGeo = new THREE.ConeGeometry(0.022, 0.056, 14, 1, false);
    const backHair = new THREE.Mesh(backHairGeo, hairMat);
    backHair.position.set(0, 0.056, -0.012);
    backHair.rotation.x = 0.22;
    this.placeholderRig.add(backHair);

    const lockGeo = new THREE.CylinderGeometry(0.0042, 0.0022, 0.032, 8);
    const lockL = new THREE.Mesh(lockGeo, hairMat);
    lockL.position.set(-0.0145, 0.06, 0.007);
    lockL.rotation.z = 0.16;
    const lockR = new THREE.Mesh(lockGeo, hairMat);
    lockR.position.set(0.0145, 0.06, 0.007);
    lockR.rotation.z = -0.16;
    this.placeholderRig.add(lockL, lockR);
    this.disposables.push(hairCapGeo, backHairGeo, lockGeo);

    // Torso & layered white Aincrad pixie dress with glowing gold waist ribbon + hem.
    const torsoGeo = new THREE.CylinderGeometry(0.0085, 0.011, 0.026, 12);
    const torso = new THREE.Mesh(torsoGeo, this.dressMat);
    torso.position.set(0, 0.046, 0);
    this.placeholderRig.add(torso);

    const skirtGeo = new THREE.ConeGeometry(0.026, 0.038, 18, 1, false);
    const skirt = new THREE.Mesh(skirtGeo, this.dressMat);
    skirt.position.set(0, 0.026, 0);
    this.placeholderRig.add(skirt);

    const ribbonGeo = new THREE.TorusGeometry(0.0108, 0.0018, 6, 20);
    ribbonGeo.rotateX(Math.PI / 2);
    const ribbon = new THREE.Mesh(ribbonGeo, this.trimMat);
    ribbon.position.set(0, 0.040, 0);
    this.placeholderRig.add(ribbon);

    const hemGeo = new THREE.TorusGeometry(0.0255, 0.0012, 6, 24);
    hemGeo.rotateX(Math.PI / 2);
    const hem = new THREE.Mesh(hemGeo, this.trimMat);
    hem.position.set(0, 0.008, 0);
    this.placeholderRig.add(hem);
    this.disposables.push(torsoGeo, skirtGeo, ribbonGeo, hemGeo);

    // Luminous crystal heart/diamond pendant right at Yui's chest.
    const pendantGeo = new THREE.OctahedronGeometry(0.0042, 0);
    const pendant = new THREE.Mesh(pendantGeo, this.pendantMat);
    pendant.position.set(0, 0.049, 0.0115);
    pendant.scale.set(1, 1.3, 0.55);
    this.placeholderRig.add(pendant);
    this.disposables.push(pendantGeo);

    // Graceful tiny arms tucked/waving slightly outward.
    const armGeo = new THREE.CylinderGeometry(0.0032, 0.0026, 0.022, 8);
    armGeo.translate(0, -0.011, 0);
    this.armL.position.set(-0.01, 0.055, 0.002);
    this.armL.rotation.z = -0.45;
    this.armL.add(new THREE.Mesh(armGeo, skinMat));
    this.armR.position.set(0.01, 0.055, 0.002);
    this.armR.rotation.z = 0.45;
    this.armR.add(new THREE.Mesh(armGeo, skinMat));
    this.placeholderRig.add(this.armL, this.armR);
    this.disposables.push(armGeo);

    // Subtle feet tucked in fairy hover pose.
    const legGeo = new THREE.CylinderGeometry(0.0034, 0.0024, 0.018, 8);
    const legL = new THREE.Mesh(legGeo, skinMat);
    legL.position.set(-0.006, 0.007, 0.003);
    legL.rotation.x = 0.25;
    const legR = new THREE.Mesh(legGeo, skinMat);
    legR.position.set(0.006, 0.003, -0.002);
    legR.rotation.x = 0.1;
    this.placeholderRig.add(legL, legR);
    this.disposables.push(legGeo);

    // Iridescent translucent fairy butterfly wings (pair of upper + lower per side).
    this.wingMat = createHoloShaderMaterial({
      primaryHex: style.primaryHex,
      secondaryHex: style.secondaryHex,
      baseAlpha: 0.34,
      rimPower: 1.8,
      scanSpeed: style.scanlineSpeed * 0.65,
      glow: style.glowIntensity * 1.15,
    });
    this.wingMat.side = THREE.DoubleSide;
    const upperGeo = createWingGeometry(true);
    const lowerGeo = createWingGeometry(false);
    this.disposables.push(this.wingMat, upperGeo, lowerGeo);

    this.wingL.position.set(-0.006, 0.048, -0.009);
    const wlU = new THREE.Mesh(upperGeo, this.wingMat);
    wlU.scale.x = -1;
    const wlL = new THREE.Mesh(lowerGeo, this.wingMat);
    wlL.scale.x = -1;
    this.wingL.add(wlU, wlL);

    this.wingR.position.set(0.006, 0.048, -0.009);
    this.wingR.add(new THREE.Mesh(upperGeo, this.wingMat), new THREE.Mesh(lowerGeo, this.wingMat));
    this.placeholderRig.add(this.wingL, this.wingR);

    // Delicate glowing halo crown behind Yui's hair.
    const haloGeo = new THREE.TorusGeometry(0.022, 0.0009, 6, 32);
    const haloRing = new THREE.Mesh(haloGeo, this.trimMat);
    haloRing.position.set(0, 0.095, -0.006);
    haloRing.rotation.x = Math.PI * 0.42;
    this.placeholderRig.add(haloRing);
    this.disposables.push(haloGeo);

    // ---- Solid invisible hit volume tagged widgetHit=true for joyful tap/double-tap twirl ----
    const hitGeo = new THREE.SphereGeometry(0.048, 10, 8);
    const hitMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false });
    this.hitMesh = new THREE.Mesh(hitGeo, hitMat);
    this.hitMesh.position.set(0, 0.048, 0);
    this.hitMesh.userData.widgetHit = true;
    this.hitMesh.userData.widgetId = YUI_COMPANION_ID;
    this.bodyTilt.add(this.hitMesh);
    this.disposables.push(hitGeo, hitMat);

    // ---- Smooth pixie-dust orbit trail ----
    this.trailPos = new Float32Array(TRAIL_COUNT * 3);
    this.trailGeo = new THREE.BufferGeometry();
    this.trailGeo.setAttribute('position', new THREE.BufferAttribute(this.trailPos, 3));
    this.trailMat = new THREE.PointsMaterial({
      color: style.secondaryHex,
      size: 0.0065,
      transparent: true,
      opacity: 0.68,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const trail = new THREE.Points(this.trailGeo, this.trailMat);
    trail.frustumCulled = false;
    this.group.add(trail);
    this.disposables.push(this.trailGeo, this.trailMat);

    this.applyStyle(style);
  }

  hasCustomAsset(): boolean {
    return this.customAsset !== null;
  }

  getModelName(): string {
    return this.customAsset ? this.customAsset.name : 'Placeholder Pixie';
  }

  setCustomAsset(asset: LoadedYuiAsset | null): void {
    if (this.customAsset) {
      this.customSlot.remove(this.customAsset.root);
      this.customAsset.dispose();
      this.customAsset = null;
    }

    if (asset) {
      this.customAsset = asset;
      this.customSlot.add(asset.root);
      this.placeholderRig.visible = false;
    } else {
      this.placeholderRig.visible = true;
    }
    this.triggerTwirl();
  }

  triggerTwirl(): void {
    this.twirlTimer = 0.68;
    this.orbitBehavior.onUserTap();
    this.customAsset?.onInteract?.();
  }

  applyStyle(style: StyleConfig): void {
    this.dressMat.emissive.set(style.primaryHex);
    this.trimMat.color.set(style.secondaryHex);
    this.pendantMat.color.set(style.primaryHex);
    this.wingMat.uniforms.uPrimaryColor.value.set(style.primaryHex);
    this.wingMat.uniforms.uSecondaryColor.value.set(style.secondaryHex);
    this.wingMat.uniforms.uScanSpeed.value = style.scanlineSpeed * 0.65;
    this.wingMat.uniforms.uGlow.value = style.glowIntensity * 1.15;
    this.auraSprite.material.color.set(style.primaryHex);
    this.trailMat.color.set(style.secondaryHex);
  }

  update(
    dt: number,
    elapsedSec: number,
    visible: boolean,
    reveal: number,
    orbMode: boolean,
    style: StyleConfig,
    camera?: THREE.Camera,
  ): void {
    const show = visible && reveal > 0.04;
    this.group.visible = show;
    if (!show) return;

    this.wingMat.uniforms.uTime.value = elapsedSec;

    // Resolve camera position in orb-local coordinates so Yui's adaptive gaze tracks the viewer.
    let camLocal = { x: 0, y: 0.14, z: 0.5 };
    if (camera) {
      camera.getWorldPosition(this.tmpCamLocal);
      this.group.worldToLocal(this.tmpCamLocal);
      camLocal = { x: this.tmpCamLocal.x, y: this.tmpCamLocal.y, z: this.tmpCamLocal.z };
    }

    // Drive smooth critically damped orbit, banking, and glance/mood choreography.
    const safeDt = Math.min(0.05, Math.max(0.001, dt));
    const choreo = this.orbitBehavior.update(safeDt, camLocal, orbMode);

    if (this.customAsset?.onUpdate) {
      this.customAsset.onUpdate(safeDt, elapsedSec, camLocal, orbMode);
    } else {
      this.customAsset?.mixer?.update(safeDt);
    }

    // Slight joyful hop during tap/swap twirl.
    let twirlSpin = 0;
    let twirlHop = 0;
    if (this.twirlTimer > 0) {
      this.twirlTimer = Math.max(0, this.twirlTimer - safeDt);
      const u = 1 - this.twirlTimer / 0.68;
      twirlSpin = Math.sin(u * Math.PI * 0.5) * Math.PI * 2;
      twirlHop = Math.sin(u * Math.PI) * 0.026;
    }

    const { x, y, z } = choreo.position;
    this.orbitPivot.position.set(x, y + twirlHop, z);
    this.orbitPivot.rotation.y = choreo.bodyYaw + twirlSpin;
    this.bodyTilt.rotation.z = choreo.bank;
    this.bodyTilt.rotation.x = 0.08;

    // Flutter butterfly wings & gentle idle arm sway on placeholder rig.
    if (this.placeholderRig.visible) {
      const flutterSpeed = this.twirlTimer > 0 ? 28 : 19;
      const flap = 0.24 + 0.42 * (0.5 + 0.5 * Math.sin(elapsedSec * flutterSpeed));
      this.wingL.rotation.y = flap;
      this.wingR.rotation.y = -flap;
      this.armL.rotation.z = -0.42 + Math.sin(elapsedSec * 2.8) * 0.12;
      this.armR.rotation.z = 0.42 - Math.sin(elapsedSec * 2.8 + 0.5) * 0.12;

      // Natural non-periodic blinking from choreography engine.
      if (choreo.expressions.blink > 0.45) {
        this.faceMat.map = this.faceTexBlink;
        this.faceMat.needsUpdate = true;
      } else {
        this.faceMat.map = this.faceTexOpen;
        this.faceMat.needsUpdate = true;
      }
      void this.blinkTimer;
    }

    // Gentle pixie aura breathing.
    const pulse = 1 + 0.12 * Math.sin(elapsedSec * 4.2);
    this.auraSprite.scale.setScalar(0.11 * pulse);
    this.auraSprite.material.opacity = 0.36 * reveal * (0.85 + style.glowIntensity * 0.12);

    // Record orbiting pixie-dust trail behind Yui.
    this.trailAccum += safeDt;
    if (this.trailAccum >= 0.04) {
      this.trailAccum = 0;
      this.trailPoints.unshift(new THREE.Vector3(x, y + 0.04 + twirlHop, z));
      if (this.trailPoints.length > TRAIL_COUNT) this.trailPoints.pop();

      for (let i = 0; i < TRAIL_COUNT; i++) {
        const pt = this.trailPoints[Math.min(i, this.trailPoints.length - 1)];
        if (!pt) continue;
        this.trailPos[i * 3] = pt.x;
        this.trailPos[i * 3 + 1] = pt.y + Math.sin(elapsedSec * 3.0 + i * 0.6) * 0.002;
        this.trailPos[i * 3 + 2] = pt.z;
      }
      const attr = this.trailGeo.getAttribute('position') as THREE.BufferAttribute;
      attr.needsUpdate = true;
    }
    this.trailMat.opacity = 0.62 * reveal;
  }

  dispose(): void {
    if (this.customAsset) {
      this.customSlot.remove(this.customAsset.root);
      this.customAsset.dispose();
      this.customAsset = null;
    }
    for (const d of this.disposables) d.dispose();
  }
}
