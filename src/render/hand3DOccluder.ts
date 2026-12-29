import * as THREE from 'three';
import type { StyleConfig } from '../core/types';

export interface OccluderLandmark {
  x: number;
  y: number;
  z: number;
}

const MAX_HANDS = 2;
const JOINT_COUNT = 21;

/**
 * 20 anatomical bone segments connecting MediaPipe's 21 hand landmarks.
 */
const BONE_PAIRS: ReadonlyArray<readonly [number, number, number, number]> = [
  // [startIdx, endIdx, startRadiusM, endRadiusM]
  [0, 1, 0.0155, 0.0135],
  [1, 2, 0.013, 0.0112],
  [2, 3, 0.011, 0.0096],
  [3, 4, 0.0095, 0.0078],
  [0, 5, 0.0145, 0.013],
  [5, 6, 0.0112, 0.0098],
  [6, 7, 0.0096, 0.0085],
  [7, 8, 0.0084, 0.0072],
  [5, 9, 0.013, 0.0128],
  [9, 10, 0.0114, 0.01],
  [10, 11, 0.0098, 0.0086],
  [11, 12, 0.0085, 0.0073],
  [9, 13, 0.0126, 0.0118],
  [13, 14, 0.0108, 0.0094],
  [14, 15, 0.0092, 0.0081],
  [15, 16, 0.008, 0.0069],
  [13, 17, 0.0116, 0.0104],
  [17, 18, 0.0096, 0.0084],
  [18, 19, 0.0082, 0.0072],
  [19, 20, 0.0071, 0.0062],
];

const JOINT_RADII_M: readonly number[] = [
  0.0175, // 0 wrist
  0.0135, 0.0115, 0.0098, 0.0078, // 1..4 thumb
  0.0128, 0.0102, 0.0088, 0.0074, // 5..8 index
  0.0132, 0.0105, 0.009, 0.0075, // 9..12 middle
  0.0122, 0.0098, 0.0084, 0.0071, // 13..16 ring
  0.0106, 0.0088, 0.0076, 0.0064, // 17..20 pinky
];

const PALM_HULL_INDICES = [0, 1, 5, 9, 13, 17] as const;

// Front face (0..5), back face (6..11), and 6 perimeter side walls forming a closed volumetric palm slab.
const PALM_SOLID_INDICES = new Uint16Array([
  // Front face
  0, 1, 2, 0, 2, 3, 0, 3, 4, 0, 4, 5,
  // Back face (reversed winding)
  6, 8, 7, 6, 9, 8, 6, 10, 9, 6, 11, 10,
  // Side perimeter walls
  0, 6, 7, 0, 7, 1,
  1, 7, 8, 1, 8, 2,
  2, 8, 9, 2, 9, 3,
  3, 9, 10, 3, 10, 4,
  4, 10, 11, 4, 11, 5,
  5, 11, 6, 5, 6, 0,
]);

const UP_AXIS = new THREE.Vector3(0, 1, 0);

function unwrapActiveCamera(camera: THREE.Camera): THREE.Camera {
  if (camera instanceof THREE.ArrayCamera && camera.cameras.length > 0) {
    const eye = camera.cameras[0];
    eye.matrixWorldInverse.copy(eye.matrixWorld).invert();
    eye.projectionMatrixInverse.copy(eye.projectionMatrix).invert();
    return eye;
  }
  camera.updateMatrixWorld();
  return camera;
}

function createHandRimMaterial(style: StyleConfig): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uPrimaryColor: { value: new THREE.Color(style.primaryHex) },
      uSecondaryColor: { value: new THREE.Color(style.secondaryHex) },
      uGlow: { value: style.glowIntensity },
    },
    vertexShader: /* glsl */ `
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      varying vec3 vWorldPos;

      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        vec4 mvPos = viewMatrix * worldPos;
        vViewPos = -mvPos.xyz;
        vNormalView = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uPrimaryColor;
      uniform vec3 uSecondaryColor;
      uniform float uGlow;

      varying vec3 vNormalView;
      varying vec3 vViewPos;
      varying vec3 vWorldPos;

      void main() {
        vec3 n = normalize(vNormalView);
        vec3 v = normalize(vViewPos);
        float ndotv = clamp(abs(dot(n, v)), 0.0, 1.0);
        float fresnel = pow(max(0.0001, 1.0 - ndotv), 2.35);
        float scan = 0.88 + 0.12 * sin(vWorldPos.y * 85.0 - uTime * 3.2);

        vec3 col = mix(uPrimaryColor, uSecondaryColor, clamp(fresnel * 0.72, 0.0, 1.0));
        col *= (0.55 + fresnel * 1.15) * scan * uGlow;

        float alpha = clamp((0.035 + fresnel * 0.56) * scan, 0.0, 0.68);
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    depthFunc: THREE.LessEqualDepth,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
  });
}

interface HandRig {
  root: THREE.Group;
  jointOcc: THREE.Mesh[];
  jointRim: THREE.Mesh[];
  boneOcc: THREE.Mesh[];
  boneRim: THREE.Mesh[];
  palmGeo: THREE.BufferGeometry;
  palmPos: Float32Array;
  palmOcc: THREE.Mesh;
  palmRim: THREE.Mesh;
  worldPts: THREE.Vector3[];
  smoothedPts: THREE.Vector3[];
  smoothedDepthM: number;
  hasPose: boolean;
}

/**
 * Dual-pass 3D metric hand occluder + translucent Fresnel contour shell (Meta Quest / Vision Pro style).
 * Lives directly in HoloScene.scene (world/camera space, outside tableRoot).
 *
 * Pass 1 (opaque, renderOrder -20): colorWrite=false, depthWrite=true writes exact hand depth so every
 *   widget, orb, ring, mote, glow sprite, and handle behind the real hand fails depthTest cleanly.
 * Pass 2 (transparent, renderOrder -1): subtle Fresnel holographic rim shell wraps closer hands, while
 *   widgets physically in front of the hand render on top naturally without ghostly bleed-through.
 */
export class Hand3DOccluder {
  readonly group = new THREE.Group();

  private readonly sphereGeo: THREE.SphereGeometry;
  private readonly boneGeo: THREE.CylinderGeometry;
  private readonly occluderMat: THREE.MeshBasicMaterial;
  private readonly rimMat: THREE.ShaderMaterial;
  private readonly rigs: HandRig[] = [];

  private readonly tmpCamPos = new THREE.Vector3();
  private readonly tmpCamForward = new THREE.Vector3();
  private readonly tmpNdc = new THREE.Vector3();
  private readonly tmpDir = new THREE.Vector3();
  private readonly tmpMid = new THREE.Vector3();
  private readonly tmpBoneDir = new THREE.Vector3();
  private readonly tmpPalmA = new THREE.Vector3();
  private readonly tmpPalmB = new THREE.Vector3();
  private readonly tmpPalmN = new THREE.Vector3();
  private readonly lastCamPos = new THREE.Vector3();
  private hasLastCamPos = false;

  constructor(style: StyleConfig) {
    this.group.name = 'hand-3d-occluder';
    this.group.visible = false;

    this.sphereGeo = new THREE.SphereGeometry(1, 10, 8);
    this.boneGeo = new THREE.CylinderGeometry(0.84, 1.0, 1.0, 10, 1, false);

    // Pass 1: Depth-only occluder material (opaque queue so it runs strictly BEFORE all transparent holograms).
    this.occluderMat = new THREE.MeshBasicMaterial({
      colorWrite: false,
      depthWrite: true,
      depthTest: true,
      side: THREE.DoubleSide,
    });

    // Pass 2: Translucent Fresnel rim contour shell (runs after Pass 1, before glass/orb widgets).
    this.rimMat = createHandRimMaterial(style);

    for (let h = 0; h < MAX_HANDS; h++) {
      this.rigs.push(this.createHandRig());
    }
  }

  private createHandRig(): HandRig {
    const root = new THREE.Group();
    root.visible = false;

    const jointOcc: THREE.Mesh[] = [];
    const jointRim: THREE.Mesh[] = [];
    for (let i = 0; i < JOINT_COUNT; i++) {
      const occ = new THREE.Mesh(this.sphereGeo, this.occluderMat);
      occ.renderOrder = -20;
      occ.frustumCulled = false;
      const rim = new THREE.Mesh(this.sphereGeo, this.rimMat);
      rim.renderOrder = -1;
      rim.frustumCulled = false;
      root.add(occ, rim);
      jointOcc.push(occ);
      jointRim.push(rim);
    }

    const boneOcc: THREE.Mesh[] = [];
    const boneRim: THREE.Mesh[] = [];
    for (let i = 0; i < BONE_PAIRS.length; i++) {
      const occ = new THREE.Mesh(this.boneGeo, this.occluderMat);
      occ.renderOrder = -20;
      occ.frustumCulled = false;
      const rim = new THREE.Mesh(this.boneGeo, this.rimMat);
      rim.renderOrder = -1;
      rim.frustumCulled = false;
      root.add(occ, rim);
      boneOcc.push(occ);
      boneRim.push(rim);
    }

    const palmPos = new Float32Array(12 * 3);
    const palmGeo = new THREE.BufferGeometry();
    palmGeo.setAttribute('position', new THREE.BufferAttribute(palmPos, 3));
    palmGeo.setIndex(new THREE.BufferAttribute(PALM_SOLID_INDICES.slice(), 1));

    const palmOcc = new THREE.Mesh(palmGeo, this.occluderMat);
    palmOcc.renderOrder = -20;
    palmOcc.frustumCulled = false;
    const palmRim = new THREE.Mesh(palmGeo, this.rimMat);
    palmRim.renderOrder = -1;
    palmRim.frustumCulled = false;
    root.add(palmOcc, palmRim);

    const worldPts: THREE.Vector3[] = [];
    const smoothedPts: THREE.Vector3[] = [];
    for (let i = 0; i < JOINT_COUNT; i++) {
      worldPts.push(new THREE.Vector3());
      smoothedPts.push(new THREE.Vector3());
    }

    this.group.add(root);
    return {
      root,
      jointOcc,
      jointRim,
      boneOcc,
      boneRim,
      palmGeo,
      palmPos,
      palmOcc,
      palmRim,
      worldPts,
      smoothedPts,
      smoothedDepthM: 0.45,
      hasPose: false,
    };
  }

  applyStyle(style: StyleConfig): void {
    this.rimMat.uniforms.uPrimaryColor.value.set(style.primaryHex);
    this.rimMat.uniforms.uSecondaryColor.value.set(style.secondaryHex);
    this.rimMat.uniforms.uGlow.value = style.glowIntensity;
  }

  update(
    landmarks: ReadonlyArray<ReadonlyArray<OccluderLandmark>>,
    depthsM: ReadonlyArray<number>,
    activeCamera: THREE.Camera,
    style: StyleConfig,
    elapsedSec = 0,
  ): void {
    this.applyStyle(style);
    this.rimMat.uniforms.uTime.value = elapsedSec;

    if (!landmarks || landmarks.length === 0) {
      this.clear();
      return;
    }

    const cam = unwrapActiveCamera(activeCamera);
    cam.getWorldPosition(this.tmpCamPos);
    cam.getWorldDirection(this.tmpCamForward).normalize();
    this.lastCamPos.copy(this.tmpCamPos);
    this.hasLastCamPos = true;

    let anyVisible = false;
    for (let h = 0; h < MAX_HANDS; h++) {
      const rig = this.rigs[h];
      const hand = landmarks[h];
      if (!hand || hand.length < JOINT_COUNT) {
        rig.root.visible = false;
        rig.hasPose = false;
        continue;
      }

      const rawDepth =
        typeof depthsM[h] === 'number' && Number.isFinite(depthsM[h])
          ? Math.max(0.14, Math.min(1.6, depthsM[h]))
          : rig.smoothedDepthM;

      if (!rig.hasPose || Math.abs(rawDepth - rig.smoothedDepthM) > 0.22) {
        rig.smoothedDepthM = rawDepth;
      } else {
        rig.smoothedDepthM += (rawDepth - rig.smoothedDepthM) * 0.34;
      }

      const palmChord2D = Math.max(0.04, Math.hypot(hand[9].x - hand[0].x, hand[9].y - hand[0].y));
      const palmScaleM = 0.088 / palmChord2D;
      const wristZ = hand[0].z;

      for (let i = 0; i < JOINT_COUNT; i++) {
        const lm = hand[i];
        this.tmpNdc.set(lm.x * 2 - 1, -(lm.y * 2 - 1), 0.5).unproject(cam);
        this.tmpDir.subVectors(this.tmpNdc, this.tmpCamPos).normalize();

        // Divide optical depth by cos(theta) so peripheral hands remain planar-accurate across wide mobile FoVs.
        const cosTheta = Math.max(0.35, this.tmpDir.dot(this.tmpCamForward));
        const zOffset = Math.max(-0.08, Math.min(0.08, (lm.z - wristZ) * palmScaleM));
        const rayDist = Math.max(0.12, (rig.smoothedDepthM + zOffset) / cosTheta);

        rig.worldPts[i].copy(this.tmpCamPos).addScaledVector(this.tmpDir, rayDist);

        if (!rig.hasPose || rig.smoothedPts[i].distanceToSquared(rig.worldPts[i]) > 0.0625) {
          rig.smoothedPts[i].copy(rig.worldPts[i]);
        } else {
          rig.smoothedPts[i].lerp(rig.worldPts[i], 0.56);
        }
      }

      const pts = rig.smoothedPts;
      const palmWidthM = pts[5].distanceTo(pts[17]);
      const radScale = Math.max(0.72, Math.min(1.4, palmWidthM / 0.082));

      // Update 21 joint spheres (Pass 1 depth mask + Pass 2 Fresnel rim).
      for (let i = 0; i < JOINT_COUNT; i++) {
        const r = JOINT_RADII_M[i] * radScale;
        const occ = rig.jointOcc[i];
        const rim = rig.jointRim[i];
        occ.position.copy(pts[i]);
        occ.scale.setScalar(r);
        rim.position.copy(pts[i]);
        rim.scale.setScalar(r * 1.03);
      }

      // Update 20 tapered bone cylinders between connected joints.
      for (let i = 0; i < BONE_PAIRS.length; i++) {
        const [aIdx, bIdx, rStart, rEnd] = BONE_PAIRS[i];
        const pa = pts[aIdx];
        const pb = pts[bIdx];
        this.tmpBoneDir.subVectors(pb, pa);
        const len = this.tmpBoneDir.length();
        const occ = rig.boneOcc[i];
        const rim = rig.boneRim[i];
        if (len < 1e-4) {
          occ.visible = false;
          rim.visible = false;
          continue;
        }
        occ.visible = true;
        rim.visible = true;

        this.tmpMid.addVectors(pa, pb).multiplyScalar(0.5);
        this.tmpBoneDir.divideScalar(len);
        const baseR = Math.max(rStart, rEnd) * radScale;

        occ.position.copy(this.tmpMid);
        occ.quaternion.setFromUnitVectors(UP_AXIS, this.tmpBoneDir);
        occ.scale.set(baseR, len, baseR);

        rim.position.copy(this.tmpMid);
        rim.quaternion.copy(occ.quaternion);
        rim.scale.set(baseR * 1.035, len, baseR * 1.035);
      }

      // Update sculpted volumetric 12-vertex palm hull slab ([0,1,5,9,13,17] ± half-thickness along palm normal).
      this.tmpPalmA.subVectors(pts[5], pts[0]);
      this.tmpPalmB.subVectors(pts[17], pts[0]);
      this.tmpPalmN.crossVectors(this.tmpPalmA, this.tmpPalmB);
      const nLen = this.tmpPalmN.length();
      if (nLen > 1e-6) {
        this.tmpPalmN.divideScalar(nLen);
      } else {
        this.tmpPalmN.copy(this.tmpCamForward);
      }
      const halfThick = 0.0085 * radScale;

      const pos = rig.palmPos;
      for (let i = 0; i < PALM_HULL_INDICES.length; i++) {
        const p = pts[PALM_HULL_INDICES[i]];
        const fi = i * 3;
        const bi = (i + 6) * 3;
        pos[fi] = p.x + this.tmpPalmN.x * halfThick;
        pos[fi + 1] = p.y + this.tmpPalmN.y * halfThick;
        pos[fi + 2] = p.z + this.tmpPalmN.z * halfThick;
        pos[bi] = p.x - this.tmpPalmN.x * halfThick;
        pos[bi + 1] = p.y - this.tmpPalmN.y * halfThick;
        pos[bi + 2] = p.z - this.tmpPalmN.z * halfThick;
      }
      const posAttr = rig.palmGeo.getAttribute('position') as THREE.BufferAttribute;
      posAttr.needsUpdate = true;
      rig.palmGeo.computeVertexNormals();

      rig.root.visible = true;
      rig.hasPose = true;
      anyVisible = true;
    }

    this.group.visible = anyVisible;
  }

  getIndexTipWorldPos(handIdx = 0): THREE.Vector3 | null {
    const rig = this.rigs[handIdx];
    if (!rig || !rig.hasPose || !rig.root.visible) return null;
    return rig.smoothedPts[8].clone();
  }

  getCursorWorldDistance(handIdx = 0): number | null {
    if (!this.hasLastCamPos) return null;
    const rig = this.rigs[handIdx];
    if (!rig || !rig.hasPose || !rig.root.visible) return null;
    return this.lastCamPos.distanceTo(rig.smoothedPts[8]);
  }

  clear(): void {
    this.group.visible = false;
    for (const rig of this.rigs) {
      rig.root.visible = false;
      rig.hasPose = false;
    }
  }

  dispose(): void {
    this.clear();
    for (const rig of this.rigs) {
      rig.palmGeo.dispose();
    }
    this.sphereGeo.dispose();
    this.boneGeo.dispose();
    this.occluderMat.dispose();
    this.rimMat.dispose();
  }
}
