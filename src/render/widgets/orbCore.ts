import * as THREE from 'three';
import type { StyleConfig } from '../../core/types';
import { createGlowSprite } from '../glowUtils';
import { createHoloShaderMaterial, createShockwaveMaterial } from '../shaders/holoShader';

export const ORB_WIDGET_ID = '__orb-core__';
export const ORB_CENTER_Y = 0.145;

function createOrbPlasmaMaterial(style: StyleConfig): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uPrimaryColor: { value: new THREE.Color(style.primaryHex) },
      uSecondaryColor: { value: new THREE.Color(style.secondaryHex) },
      uAccentColor: { value: new THREE.Color(style.accentHex) },
      uGlow: { value: style.glowIntensity },
    },
    vertexShader: /* glsl */ `
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      varying vec3 vLocalPos;

      void main() {
        vLocalPos = normalize(position);
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mvPos.xyz;
        vNormalView = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uPrimaryColor;
      uniform vec3 uSecondaryColor;
      uniform vec3 uAccentColor;
      uniform float uGlow;

      varying vec3 vNormalView;
      varying vec3 vViewPos;
      varying vec3 vLocalPos;

      void main() {
        vec3 n = normalize(vNormalView);
        vec3 v = normalize(vViewPos);
        float ndotv = clamp(abs(dot(n, v)), 0.0, 1.0);
        float fresnel = pow(max(0.0001, 1.0 - ndotv), 1.85);
        float hotCore = pow(max(0.0001, ndotv), 2.4);

        // Lightweight animated 3D plasma filaments (no texture fetch, fast on mobile GPUs).
        float p1 = sin(vLocalPos.x * 7.5 + uTime * 2.2) * cos(vLocalPos.y * 6.8 - uTime * 1.7);
        float p2 = sin(vLocalPos.z * 9.2 - uTime * 2.8 + p1 * 1.6);
        float filament = smoothstep(0.15, 0.85, 0.5 + 0.5 * (p1 * 0.55 + p2 * 0.45));

        vec3 col = mix(uPrimaryColor, uSecondaryColor, clamp(fresnel * 0.95 + filament * 0.35, 0.0, 1.0));
        col = mix(col, uAccentColor, clamp(hotCore * 0.72 + filament * 0.25, 0.0, 1.0));
        col *= (0.85 + fresnel * 0.95 + hotCore * 0.45) * uGlow;

        float alpha = clamp(0.46 + fresnel * 0.52 + hotCore * 0.25, 0.0, 0.98);
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
  });
}

/**
 * Compact floating glowing singularity orb hovering at (0, 0.145, 0) in tableRoot space.
 * Active when orbMode is enabled; tapping its hit volume toggles the tabletop layout back open.
 */
export class OrbCore {
  readonly group = new THREE.Group();
  readonly hitMesh: THREE.Mesh;

  private coreCluster = new THREE.Group();
  private shockGroup = new THREE.Group();
  private plasmaSphere: THREE.Mesh;
  private plasmaMat: THREE.ShaderMaterial;
  private shellMat: THREE.ShaderMaterial;
  private ringInnerGroup = new THREE.Group();
  private ringMidGroup = new THREE.Group();
  private ringOuterGroup = new THREE.Group();
  private ringMatA: THREE.MeshBasicMaterial;
  private ringMatB: THREE.MeshBasicMaterial;
  private ringMatC: THREE.MeshBasicMaterial;
  private tickMat: THREE.LineBasicMaterial;
  private pinMat: THREE.LineBasicMaterial;
  private moteMat: THREE.PointsMaterial;
  private motes: THREE.Points;
  private halo: THREE.Sprite;
  private orbNode: THREE.Sprite;

  private shockMeshA: THREE.Mesh;
  private shockMeshB: THREE.Mesh;
  private shockMat: THREE.ShaderMaterial;
  private shockProgress = 1.0;
  private shockDir: 'converge' | 'diverge' | 'pulse' = 'pulse';

  private disposables: Array<{ dispose: () => void }> = [];

  constructor(style: StyleConfig) {
    this.group.position.set(0, ORB_CENTER_Y, 0);
    this.group.visible = false;
    this.group.add(this.coreCluster);
    this.group.add(this.shockGroup);

    // 1) Subtle radial glow halo (restrained optical bloom).
    this.halo = createGlowSprite(style.primaryHex, 0.165, 0.44);
    this.coreCluster.add(this.halo);
    this.disposables.push(this.halo.material);

    // 2) Inner animated Fresnel plasma singularity sphere.
    const plasmaGeo = new THREE.SphereGeometry(0.03, 32, 24);
    this.plasmaMat = createOrbPlasmaMaterial(style);
    this.plasmaSphere = new THREE.Mesh(plasmaGeo, this.plasmaMat);
    this.plasmaSphere.renderOrder = 5;
    this.coreCluster.add(this.plasmaSphere);
    this.disposables.push(plasmaGeo, this.plasmaMat);

    // 3) Outer crisp crystal Fresnel shell.
    const shellGeo = new THREE.SphereGeometry(0.043, 28, 20);
    this.shellMat = createHoloShaderMaterial({
      primaryHex: style.primaryHex,
      secondaryHex: style.secondaryHex,
      baseAlpha: 0.04,
      rimPower: 3.0,
      scanSpeed: style.scanlineSpeed * 0.9,
      glow: style.glowIntensity * 0.95,
    });
    const shellMesh = new THREE.Mesh(shellGeo, this.shellMat);
    shellMesh.renderOrder = 6;
    this.coreCluster.add(shellMesh);
    this.disposables.push(shellGeo, this.shellMat);

    // 4) Three delicate counter-rotating energy rings.
    this.ringMatA = new THREE.MeshBasicMaterial({
      color: style.primaryHex,
      transparent: true,
      opacity: 0.88,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.ringMatB = new THREE.MeshBasicMaterial({
      color: style.accentHex,
      transparent: true,
      opacity: 0.78,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.ringMatC = new THREE.MeshBasicMaterial({
      color: style.secondaryHex,
      transparent: true,
      opacity: 0.86,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.disposables.push(this.ringMatA, this.ringMatB, this.ringMatC);

    for (let i = 0; i < 2; i++) {
      const geo = new THREE.TorusGeometry(0.056, 0.001, 6, 40, Math.PI * 0.64);
      const mesh = new THREE.Mesh(geo, this.ringMatA);
      mesh.rotation.z = i * Math.PI + 0.3;
      this.ringInnerGroup.add(mesh);
      this.disposables.push(geo);
    }
    this.ringInnerGroup.rotation.set(Math.PI * 0.28, 0.2, 0);
    this.coreCluster.add(this.ringInnerGroup);

    const midGeo = new THREE.TorusGeometry(0.068, 0.0008, 6, 60);
    this.ringMidGroup.add(new THREE.Mesh(midGeo, this.ringMatB));
    this.orbNode = createGlowSprite(style.accentHex, 0.02, 0.92);
    this.orbNode.position.set(0.068, 0, 0);
    this.ringMidGroup.add(this.orbNode);
    this.ringMidGroup.rotation.set(-Math.PI * 0.36, 0.55, 0);
    this.coreCluster.add(this.ringMidGroup);
    this.disposables.push(midGeo, this.orbNode.material);

    for (let i = 0; i < 3; i++) {
      const geo = new THREE.TorusGeometry(0.08, 0.0011, 6, 36, Math.PI * 0.36);
      const mesh = new THREE.Mesh(geo, this.ringMatC);
      mesh.rotation.z = (i * Math.PI * 2) / 3;
      this.ringOuterGroup.add(mesh);
      this.disposables.push(geo);
    }
    this.ringOuterGroup.rotation.x = Math.PI * 0.5;
    this.coreCluster.add(this.ringOuterGroup);

    // Subtle radial degree tick ring around the horizontal equator.
    const tickPts: THREE.Vector3[] = [];
    for (let i = 0; i < 36; i++) {
      const a = (i / 36) * Math.PI * 2;
      const r0 = i % 3 === 0 ? 0.083 : 0.086;
      const r1 = 0.091;
      tickPts.push(
        new THREE.Vector3(Math.cos(a) * r0, 0, Math.sin(a) * r0),
        new THREE.Vector3(Math.cos(a) * r1, 0, Math.sin(a) * r1),
      );
    }
    const tickGeo = new THREE.BufferGeometry().setFromPoints(tickPts);
    this.tickMat = new THREE.LineBasicMaterial({
      color: style.primaryHex,
      transparent: true,
      opacity: 0.58,
      blending: THREE.AdditiveBlending,
    });
    this.coreCluster.add(new THREE.LineSegments(tickGeo, this.tickMat));
    this.disposables.push(tickGeo, this.tickMat);

    // Delicate vertical grounding tether connecting orb optically to Base Phone screen.
    const pinGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, -0.044, 0),
      new THREE.Vector3(0, -ORB_CENTER_Y + 0.006, 0),
    ]);
    this.pinMat = new THREE.LineBasicMaterial({
      color: style.primaryHex,
      transparent: true,
      opacity: 0.32,
      blending: THREE.AdditiveBlending,
    });
    this.coreCluster.add(new THREE.Line(pinGeo, this.pinMat));
    this.disposables.push(pinGeo, this.pinMat);

    // 5) Tight orbiting singularity motes (1 draw call).
    const moteCount = 36;
    const motePos = new Float32Array(moteCount * 3);
    for (let i = 0; i < moteCount; i++) {
      const phi = Math.acos(1 - (2 * (i + 0.5)) / moteCount);
      const theta = Math.PI * (1 + Math.sqrt(5)) * i;
      const r = 0.052 + (i % 5) * 0.008;
      motePos[i * 3] = Math.sin(phi) * Math.cos(theta) * r;
      motePos[i * 3 + 1] = Math.cos(phi) * r * 0.72;
      motePos[i * 3 + 2] = Math.sin(phi) * Math.sin(theta) * r;
    }
    const moteGeo = new THREE.BufferGeometry();
    moteGeo.setAttribute('position', new THREE.BufferAttribute(motePos, 3));
    this.moteMat = new THREE.PointsMaterial({
      color: style.accentHex,
      size: 0.0045,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.motes = new THREE.Points(moteGeo, this.moteMat);
    this.coreCluster.add(this.motes);
    this.disposables.push(moteGeo, this.moteMat);

    // 6) Dual shockwave rings (horizontal equator + slight orbital tilt) for converge/diverge transitions.
    const shockGeo = new THREE.PlaneGeometry(1.0, 1.0);
    shockGeo.rotateX(-Math.PI / 2);
    this.shockMat = createShockwaveMaterial(style.primaryHex, style.secondaryHex);
    this.shockMeshA = new THREE.Mesh(shockGeo, this.shockMat);
    this.shockMeshA.renderOrder = 7;
    this.shockMeshB = new THREE.Mesh(shockGeo, this.shockMat);
    this.shockMeshB.rotation.set(0.42, 0.3, 0.25);
    this.shockMeshB.renderOrder = 7;
    this.shockGroup.add(this.shockMeshA, this.shockMeshB);
    this.shockGroup.visible = false;
    this.disposables.push(shockGeo, this.shockMat);

    // 7) Generous invisible hit volume tagged widgetHit=true so tapping the orb opens the scene.
    const hitGeo = new THREE.SphereGeometry(0.088, 12, 10);
    const hitMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    this.hitMesh = new THREE.Mesh(hitGeo, hitMat);
    this.hitMesh.userData.widgetHit = true;
    this.hitMesh.userData.widgetId = ORB_WIDGET_ID;
    this.hitMesh.userData.orbCore = true;
    this.coreCluster.add(this.hitMesh);
    this.disposables.push(hitGeo, hitMat);
  }

  applyStyle(style: StyleConfig): void {
    this.plasmaMat.uniforms.uPrimaryColor.value.set(style.primaryHex);
    this.plasmaMat.uniforms.uSecondaryColor.value.set(style.secondaryHex);
    this.plasmaMat.uniforms.uAccentColor.value.set(style.accentHex);
    this.plasmaMat.uniforms.uGlow.value = style.glowIntensity;

    this.shellMat.uniforms.uPrimaryColor.value.set(style.primaryHex);
    this.shellMat.uniforms.uSecondaryColor.value.set(style.secondaryHex);
    this.shellMat.uniforms.uScanSpeed.value = style.scanlineSpeed * 0.9;
    this.shellMat.uniforms.uGlow.value = style.glowIntensity * 0.95;

    this.ringMatA.color.set(style.primaryHex);
    this.ringMatB.color.set(style.accentHex);
    this.ringMatC.color.set(style.secondaryHex);
    this.tickMat.color.set(style.primaryHex);
    this.pinMat.color.set(style.primaryHex);
    this.moteMat.color.set(style.accentHex);
    this.halo.material.color.set(style.primaryHex);
    this.orbNode.material.color.set(style.accentHex);

    this.shockMat.uniforms.uPrimaryColor.value.set(style.primaryHex);
    this.shockMat.uniforms.uSecondaryColor.value.set(style.secondaryHex);
  }

  triggerShockwave(direction: 'converge' | 'diverge' | 'pulse'): void {
    this.shockDir = direction;
    this.shockProgress = 0;
    this.shockGroup.visible = true;
  }

  update(dt: number, elapsedSec: number, visibility: number, reveal: number, style: StyleConfig): void {
    const effVis = Math.max(0, Math.min(1, visibility * reveal));
    const shockActive = this.shockProgress < 1.0 && reveal > 0.05;
    this.group.visible = effVis > 0.005 || shockActive;
    if (!this.group.visible) return;

    this.coreCluster.visible = effVis > 0.005;
    if (this.coreCluster.visible) {
      this.plasmaMat.uniforms.uTime.value = elapsedSec;
      this.shellMat.uniforms.uTime.value = elapsedSec;

      const breathe = 1 + 0.055 * Math.sin(elapsedSec * 3.1);
      const bobY = Math.sin(elapsedSec * 1.9) * 0.004;
      this.coreCluster.position.y = bobY;
      this.coreCluster.scale.setScalar(Math.max(0.001, effVis * (0.96 + 0.04 * breathe)));

      this.plasmaSphere.rotation.y += dt * 0.95;
      this.plasmaSphere.rotation.x += dt * 0.38;
      this.plasmaSphere.scale.setScalar(breathe);

      const spinBoost = shockActive ? 2.4 : 1.0;
      this.ringInnerGroup.rotation.z += dt * 1.15 * spinBoost;
      this.ringInnerGroup.rotation.y -= dt * 0.35 * spinBoost;
      this.ringMidGroup.rotation.z -= dt * 0.85 * spinBoost;
      this.ringMidGroup.rotation.x = -Math.PI * 0.36 + Math.sin(elapsedSec * 0.9) * 0.09;
      this.ringOuterGroup.rotation.z += dt * 0.45 * spinBoost;
      this.motes.rotation.y -= dt * 0.42 * spinBoost;

      const glowScale = 0.16 * breathe * (0.9 + style.glowIntensity * 0.1);
      this.halo.scale.setScalar(glowScale);
      this.halo.material.opacity = 0.44 * effVis;
      this.pinMat.opacity = 0.32 * effVis;
    }

    if (shockActive) {
      const speed = this.shockDir === 'converge' ? 1.85 : this.shockDir === 'diverge' ? 1.55 : 1.95;
      this.shockProgress = Math.min(1.0, this.shockProgress + dt * speed);
      const easeOut = 1 - Math.pow(1 - this.shockProgress, 3);

      let radius: number;
      let opacity: number;
      if (this.shockDir === 'converge') {
        radius = 0.72 - easeOut * 0.64;
        opacity = Math.sin(this.shockProgress * Math.PI) * 0.82;
      } else if (this.shockDir === 'diverge') {
        radius = 0.08 + easeOut * 0.96;
        opacity = (1 - easeOut) * 0.88;
      } else {
        radius = 0.1 + easeOut * 0.68;
        opacity = (1 - easeOut) * 0.65;
      }

      this.shockMeshA.scale.setScalar(radius);
      this.shockMeshB.scale.setScalar(radius * 0.78);
      this.shockMat.uniforms.uOpacity.value = opacity * reveal;
      this.shockGroup.visible = this.shockProgress < 0.99;
    } else {
      this.shockGroup.visible = false;
    }
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
  }
}
