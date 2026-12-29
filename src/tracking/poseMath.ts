import * as THREE from 'three';

export interface MarkerPoseInput {
  id: number;
  /** Offset of this marker's center in TableRoot coordinates (meters). */
  offsetX: number;
  offsetZ: number;
  /** 3x3 row-major rotation matrix returned by js-aruco2 POSIT. */
  bestRotation: number[][];
  /** 3-vector translation [x, y, z] returned by js-aruco2 POSIT (in meters). */
  bestTranslation: number[];
  /** Reprojection pixel error returned by POSIT (lower is better). */
  bestError: number;
}

/**
 * Converts a single POSIT marker pose (marker frame: +X right, +Y up on marker, +Z out toward viewer)
 * into our Three.js camera-space TableRoot Matrix4 (table frame: +X right, +Y out of screen, +Z toward bottom edge).
 */
export function positMarkerToTableCameraMatrix(pose: MarkerPoseInput): THREE.Matrix4 {
  const r = pose.bestRotation;
  const t = pose.bestTranslation;

  // Convert from POSIT right-handed camera frame (+X right, +Y up, +Z away from camera)
  // to Three.js right-handed camera frame (+X right, +Y up, -Z away from camera) via diag(1, 1, -1).
  // The marker's outward normal facing the camera in POSIT space is -e_z (since POSIT +Z goes into the scene),
  // giving det = (-1) * det(R) * det([e_x, -e_z, -e_y]) = +1 (exact proper SO(3) rotation at all angles).
  const tableX = new THREE.Vector3(r[0][0], r[1][0], -r[2][0]).normalize();
  const tableY = new THREE.Vector3(-r[0][2], -r[1][2], r[2][2]).normalize();
  const tableZ = new THREE.Vector3(-r[0][1], -r[1][1], r[2][1]).normalize();

  // Guarantee exact orthonormal frame (tableX x tableY = tableZ).
  tableZ.crossVectors(tableX, tableY).normalize();
  tableY.crossVectors(tableZ, tableX).normalize();

  // Marker center in Three.js camera frame.
  const markerPos = new THREE.Vector3(t[0], t[1], -t[2]);

  // Translate back from marker center to TableRoot origin (0,0,0).
  const tableOrigin = markerPos
    .clone()
    .addScaledVector(tableX, -pose.offsetX)
    .addScaledVector(tableZ, -pose.offsetZ);

  const basis = new THREE.Matrix4().makeBasis(tableX, tableY, tableZ);
  basis.setPosition(tableOrigin);
  return basis;
}

/**
 * Fuses 1..4 simultaneous corner marker pose estimates into one rock-solid TableRoot matrix in camera space.
 * Weighting favors low POSIT reprojection error.
 */
export function fuseMarkerPoses(poses: MarkerPoseInput[]): {
  matrix: THREE.Matrix4;
  confidence: number;
  visibleTags: number;
} | null {
  if (poses.length === 0) return null;

  const avgPos = new THREE.Vector3();
  const qSum = new THREE.Vector4(0, 0, 0, 0);
  let refQuat: THREE.Quaternion | null = null;
  let totalWeight = 0;

  const tmpPos = new THREE.Vector3();
  const tmpQuat = new THREE.Quaternion();
  const tmpScale = new THREE.Vector3();

  for (const p of poses) {
    const m = positMarkerToTableCameraMatrix(p);
    m.decompose(tmpPos, tmpQuat, tmpScale);

    // Inverse error weighting keeps sharp frontal tags dominant while smoothing noise.
    const weight = 1 / (1 + Math.max(0, p.bestError) * 0.25);
    avgPos.addScaledVector(tmpPos, weight);

    if (!refQuat) {
      refQuat = tmpQuat.clone();
    }
    const sign = refQuat.dot(tmpQuat) < 0 ? -1 : 1;
    qSum.x += tmpQuat.x * weight * sign;
    qSum.y += tmpQuat.y * weight * sign;
    qSum.z += tmpQuat.z * weight * sign;
    qSum.w += tmpQuat.w * weight * sign;
    totalWeight += weight;
  }

  if (totalWeight <= 0) return null;
  avgPos.divideScalar(totalWeight);
  const avgQuat = new THREE.Quaternion(qSum.x, qSum.y, qSum.z, qSum.w).normalize();

  const fused = new THREE.Matrix4().compose(avgPos, avgQuat, new THREE.Vector3(1, 1, 1));
  const avgErr = poses.reduce((acc, p) => acc + Math.max(0, p.bestError), 0) / poses.length;
  const tagFactor = Math.min(1, poses.length / 3);
  const errFactor = Math.max(0.2, Math.min(1, 1 - avgErr / 18));
  const confidence = Number((0.45 * tagFactor + 0.55 * errFactor).toFixed(2));

  return { matrix: fused, confidence, visibleTags: poses.length };
}

/**
 * Levels a TableRoot world matrix so +Y always points straight up opposite gravity
 * while preserving the horizontal heading (+Z / +X direction) of the Base Phone.
 */
export function gravityAlignMatrix(
  tableInWorld: THREE.Matrix4,
  worldUp = new THREE.Vector3(0, 1, 0),
): THREE.Matrix4 {
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  tableInWorld.decompose(pos, quat, scale);

  const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(quat);
  forward.y = 0;
  if (forward.lengthSq() < 1e-6) {
    forward.set(0, 0, 1);
  } else {
    forward.normalize();
  }

  const up = worldUp.clone().normalize();
  const right = new THREE.Vector3().crossVectors(up, forward).normalize();
  const orthoForward = new THREE.Vector3().crossVectors(right, up).normalize();

  const aligned = new THREE.Matrix4().makeBasis(right, up, orthoForward);
  aligned.setPosition(pos);
  return aligned;
}

/**
 * Computes T_world_anchor = T_world_camera * T_camera_anchor for WebXR / SLAM world expansion.
 */
export function computeWorldAnchorMatrix(
  cameraWorldMatrix: THREE.Matrix4,
  tableInCameraMatrix: THREE.Matrix4,
  alignToGravity = true,
): THREE.Matrix4 {
  const worldAnchor = new THREE.Matrix4().multiplyMatrices(cameraWorldMatrix, tableInCameraMatrix);
  return alignToGravity ? gravityAlignMatrix(worldAnchor) : worldAnchor;
}
