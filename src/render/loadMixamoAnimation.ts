import type { VRM } from '@pixiv/three-vrm';
import * as THREE from 'three';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { resolveVrmBoneName } from './mixamoVRMRigMap';

export interface LoadMixamoOptions {
  /** Override clip name (defaults to `mixamo.com` or first animation in the FBX). */
  clipName?: string;
  /** Zeroes horizontal X/Z hip drift so floating holograms stay centered in place. */
  stripRootXZ?: boolean;
}

/**
 * Retargets a Mixamo "Without Skin" FBX animation clip onto a loaded `@pixiv/three-vrm`
 * avatar using the standard rest-pose quaternion conversion and hip-height scaling.
 *
 * Works cleanly for both **VRM 1.0** (`+Z` forward, no axis flip) and **VRM 0.x**
 * (`-Z` forward, flips X/Z quaternion & position components). Handles `mixamorigHips`,
 * `mixamorig:Hips`, and numbered prefixes automatically.
 */
export async function loadMixamoAnimation(
  url: string,
  vrm: VRM,
  opts: LoadMixamoOptions = {},
): Promise<THREE.AnimationClip> {
  const loader = new FBXLoader();
  const asset = await loader.loadAsync(url);

  const clip =
    THREE.AnimationClip.findByName(asset.animations, opts.clipName ?? 'mixamo.com') ??
    asset.animations[0];
  if (!clip) {
    throw new Error(`No animation clip found in Mixamo FBX: ${url}`);
  }

  asset.updateMatrixWorld(true);
  vrm.scene.updateMatrixWorld(true);

  const tracks: THREE.KeyframeTrack[] = [];

  const restRotationInverse = new THREE.Quaternion();
  const parentRestWorldRotation = new THREE.Quaternion();
  const quatA = new THREE.Quaternion();
  const vec3 = new THREE.Vector3();

  // Compute metric hip-height ratio (absorbs Mixamo cm units vs VRM meter units).
  const motionHips =
    asset.getObjectByName('mixamorigHips') ??
    asset.getObjectByName('mixamorig:Hips') ??
    findHipsObject(asset);
  const motionHipsHeight = motionHips ? Math.abs(motionHips.position.y) : 1;

  const vrmHips = vrm.humanoid?.getNormalizedBoneNode('hips');
  const vrmHipsY = vrmHips ? vrmHips.getWorldPosition(vec3).y : 1;
  const vrmRootY = vrm.scene.getWorldPosition(vec3).y;
  const vrmHipsHeight = Math.abs(vrmHipsY - vrmRootY);
  const hipsPositionScale =
    motionHipsHeight > 1e-4 && vrmHipsHeight > 1e-4 ? vrmHipsHeight / motionHipsHeight : 1;

  const isVrm0 = vrm.meta?.metaVersion === '0';

  for (const track of clip.tracks) {
    const dotIdx = track.name.indexOf('.');
    if (dotIdx < 0) continue;

    const mixamoRigName = track.name.slice(0, dotIdx);
    const propertyName = track.name.slice(dotIdx + 1);
    const vrmBoneName = resolveVrmBoneName(mixamoRigName);
    if (!vrmBoneName) continue;

    const vrmNodeName = vrm.humanoid?.getNormalizedBoneNode(vrmBoneName)?.name;
    if (!vrmNodeName) continue;

    const mixamoRigNode =
      asset.getObjectByName(mixamoRigName) ??
      asset.getObjectByName(mixamoRigName.replace(':', ''));
    if (!mixamoRigNode || !mixamoRigNode.parent) continue;

    if (track instanceof THREE.QuaternionKeyframeTrack) {
      mixamoRigNode.getWorldQuaternion(restRotationInverse).invert();
      mixamoRigNode.parent.getWorldQuaternion(parentRestWorldRotation);

      const values = Float32Array.from(track.values);
      for (let i = 0; i < values.length; i += 4) {
        quatA.fromArray(values, i);
        // Official three-vrm retarget: parentRestWorld * trackQuat * restWorldInverse.
        quatA.premultiply(parentRestWorldRotation).multiply(restRotationInverse);
        quatA.toArray(values, i);
      }

      const finalValues = values.map((v, i) =>
        isVrm0 && i % 2 === 0 ? -v : v,
      );

      tracks.push(
        new THREE.QuaternionKeyframeTrack(
          `${vrmNodeName}.${propertyName}`,
          track.times,
          finalValues,
        ),
      );
    } else if (track instanceof THREE.VectorKeyframeTrack && vrmBoneName === 'hips') {
      // Scale hips translation into VRM world units; optionally keep floating avatar centered in XZ.
      const baseX = track.values.length > 0 ? track.values[0] : 0;
      const baseZ = track.values.length > 2 ? track.values[2] : 0;
      const values = track.values.map((v, i) => {
        const axis = i % 3;
        const shifted = opts.stripRootXZ && axis !== 1 ? v - (axis === 0 ? baseX : baseZ) : v;
        const sign = isVrm0 && axis !== 1 ? -1 : 1;
        return shifted * sign * hipsPositionScale;
      });

      tracks.push(
        new THREE.VectorKeyframeTrack(
          `${vrmNodeName}.${propertyName}`,
          track.times,
          values,
        ),
      );
    }
  }

  const outName = opts.clipName ?? (clip.name || url.split('/').pop() || 'mixamoClip');
  return new THREE.AnimationClip(outName, clip.duration, tracks);
}

function findHipsObject(root: THREE.Object3D): THREE.Object3D | undefined {
  let found: THREE.Object3D | undefined;
  root.traverse((obj) => {
    if (!found && /mixamorig\d*:?hips$/i.test(obj.name)) {
      found = obj;
    }
  });
  return found;
}
