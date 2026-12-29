import { FairyRig, MicroPoses } from './yuiMicroPoses';
import * as THREE from 'three';

const YUI_IDB_NAME = 'smart-e-yui-assets-v1';
const YUI_IDB_STORE = 'models';
const YUI_IDB_KEY = 'active-yui';
const TARGET_FAIRY_HEIGHT_M = 0.098;
const MAX_UPLOAD_BYTES = 45 * 1024 * 1024; // 45 MB sanity cap for mobile memory safety.

export interface SavedYuiModelRecord {
  name: string;
  sizeBytes: number;
  buffer: ArrayBuffer;
  savedAt: number;
}

export interface LoadedYuiAsset {
  root: THREE.Group;
  mixer: THREE.AnimationMixer | null;
  name: string;
  isVrm: boolean;
  vrmVersion: '0.x' | '1.0' | null;
  onUpdate?: (
    deltaSec: number,
    elapsedSec: number,
    cameraLocal?: { x: number; y: number; z: number },
    orbMode?: boolean,
  ) => void;
  poses?: MicroPoses;
  wings?: boolean;
  onInteract?: () => void;
  dispose: () => void;
}

function openModelDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(YUI_IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(YUI_IDB_STORE)) {
        db.createObjectStore(YUI_IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open model store'));
  });
}

export async function saveYuiModelToDb(record: SavedYuiModelRecord): Promise<void> {
  const db = await openModelDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(YUI_IDB_STORE, 'readwrite');
      tx.objectStore(YUI_IDB_STORE).put(record, YUI_IDB_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to save model'));
    });
  } finally {
    db.close();
  }
}

export async function loadYuiModelFromDb(): Promise<SavedYuiModelRecord | null> {
  try {
    const db = await openModelDb();
    try {
      return await new Promise<SavedYuiModelRecord | null>((resolve, reject) => {
        const tx = db.transaction(YUI_IDB_STORE, 'readonly');
        const req = tx.objectStore(YUI_IDB_STORE).get(YUI_IDB_KEY);
        req.onsuccess = () => {
          const val = req.result as SavedYuiModelRecord | undefined;
          if (val && val.buffer instanceof ArrayBuffer && val.buffer.byteLength > 0 && typeof val.name === 'string') {
            resolve(val);
          } else {
            resolve(null);
          }
        };
        req.onerror = () => reject(req.error ?? new Error('Failed to read saved model'));
      });
    } finally {
      db.close();
    }
  } catch {
    return null;
  }
}

export async function clearYuiModelFromDb(): Promise<void> {
  try {
    const db = await openModelDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(YUI_IDB_STORE, 'readwrite');
        tx.objectStore(YUI_IDB_STORE).delete(YUI_IDB_KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('Failed to clear model'));
      });
    } finally {
      db.close();
    }
  } catch {
    // Ignore storage cleanup errors on restricted browsers.
  }
}

/**
 * Validates that a user-selected file is a VRoid Studio `.vrm` or binary `.glb` within safe size bounds.
 */
export function validateYuiModelFile(file: { name: string; size: number }): string | null {
  const lower = file.name.toLowerCase();
  if (!lower.endsWith('.vrm') && !lower.endsWith('.glb')) {
    return 'Please choose a VRoid Studio .vrm or binary .glb file.';
  }
  if (file.size <= 0) {
    return 'Selected file is empty.';
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    return 'Model exceeds 45 MB limit for mobile WebAR.';
  }
  return null;
}

/** Detects VRM 0.x (faces -Z) vs VRM 1.0 (faces +Z) metadata inside parsed glTF JSON. */
export function detectVrmMetadata(gltfJson: unknown): { isVrm: boolean; vrmVersion: '0.x' | '1.0' | null } {
  if (!gltfJson || typeof gltfJson !== 'object') {
    return { isVrm: false, vrmVersion: null };
  }
  const exts = (gltfJson as { extensions?: Record<string, unknown> }).extensions;
  if (!exts || typeof exts !== 'object') {
    return { isVrm: false, vrmVersion: null };
  }
  if ('VRMC_vrm' in exts) return { isVrm: true, vrmVersion: '1.0' };
  if ('VRM' in exts) return { isVrm: true, vrmVersion: '0.x' };
  return { isVrm: false, vrmVersion: null };
}

/**
 * Gently relaxes standard VRoid T-pose arms when no embedded animation clips are present,
 * so static VRoid Studio exports float naturally around the Orb.
 */
function relaxHumanoidTPose(scene: THREE.Object3D): void {
  scene.traverse((obj) => {
    const n = obj.name.toLowerCase();
    if (n.includes('leftupperarm') || n === 'j_bip_l_upperarm') {
      obj.rotation.z -= 1.05;
    } else if (n.includes('rightupperarm') || n === 'j_bip_r_upperarm') {
      obj.rotation.z += 1.05;
    }
  });
}

function disposeObjectTree(root: THREE.Object3D): void {
  const seenGeo = new Set<THREE.BufferGeometry>();
  const seenMat = new Set<THREE.Material>();
  const seenTex = new Set<THREE.Texture>();

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry && !seenGeo.has(mesh.geometry)) {
      seenGeo.add(mesh.geometry);
      mesh.geometry.dispose();
    }
    const mats = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
    for (const mat of mats) {
      if (seenMat.has(mat)) continue;
      seenMat.add(mat);
      const record = mat as unknown as Record<string, unknown>;
      for (const key of ['map', 'normalMap', 'emissiveMap', 'roughnessMap', 'metalnessMap', 'alphaMap']) {
        const maybeTex = record[key];
        if (maybeTex instanceof THREE.Texture && !seenTex.has(maybeTex)) {
          seenTex.add(maybeTex);
          maybeTex.dispose();
        }
      }
      mat.dispose();
    }
  });
}

/**
 * Lazily imports Three.js `GLTFLoader` (zero initial bundle overhead) and parses any
 * VRoid Studio `.vrm` or binary `.glb` buffer directly into a normalized fairy-sized rig.
 */
export async function parseYuiModelBuffer(buffer: ArrayBuffer, name: string): Promise<LoadedYuiAsset> {
  const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
  const loader = new GLTFLoader();

  if (name.toLowerCase().endsWith('.vrm')) {
    const { VRMLoaderPlugin } = await import('@pixiv/three-vrm');
    loader.register((parser) => new VRMLoaderPlugin(parser));
  }
  const gltf = await loader.parseAsync(buffer, '');
  const model = gltf.scene;
  const meta = detectVrmMetadata((gltf as { parser?: { json?: unknown } }).parser?.json);

  // VRM 0.x models face -Z; rotate 180° around Y so she always faces forward (+Z) in orbit.
  if (meta.vrmVersion === '0.x') {
    model.rotation.y = Math.PI;
  }

  // Keep lighting friendly for additive/passthrough AR environments without blowing out textures.
  model.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.frustumCulled = false;
  });

  if (gltf.animations.length === 0 && meta.isVrm) {
    const normalized = gltf.userData.vrm?.humanoid;
    if (normalized) {
      normalized.getNormalizedBoneNode('leftUpperArm')?.rotateZ(-1.05);
      normalized.getNormalizedBoneNode('rightUpperArm')?.rotateZ(1.05);
      normalized.update();
    } else relaxHumanoidTPose(model);
  }

  // Normalize scale & center pivot cleanly to fairy height (~9.8 cm) above local y = 0.
  const wrapper = new THREE.Group();
  wrapper.name = 'yui-custom-model';
  wrapper.add(model);
  wrapper.updateMatrixWorld(true);

  const box = new THREE.Box3().setFromObject(model);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  const height = Number.isFinite(size.y) && size.y > 0.001 ? size.y : 1.0;
  const scale = Math.max(0.005, Math.min(20, TARGET_FAIRY_HEIGHT_M / height));
  model.scale.multiplyScalar(scale);
  wrapper.updateMatrixWorld(true);

  const scaledBox = new THREE.Box3().setFromObject(model);
  const scaledCenter = new THREE.Vector3();
  scaledBox.getCenter(scaledCenter);
  model.position.x -= scaledCenter.x;
  model.position.z -= scaledCenter.z;
  model.position.y -= scaledBox.min.y;

  let mixer: THREE.AnimationMixer | null = null;
  if (gltf.animations.length > 0) {
    mixer = new THREE.AnimationMixer(model);
    const clip = gltf.animations[0];
    if (clip) {
      mixer.clipAction(clip).play();
    }
  }

  const vrm = gltf.userData.vrm as import('@pixiv/three-vrm').VRM | undefined;
  const rig = vrm ? new FairyRig(vrm) : null;
  const poses = new MicroPoses();
  return {
    poses,
    wings: true,
    onUpdate(this: LoadedYuiAsset, dt, t) {
      rig?.restore();
      mixer?.update(dt);
      rig?.apply(poses, dt, t, this.wings !== false);
      vrm?.update(dt);
    },
    root: wrapper,
    mixer,
    name: name.slice(0, 64),
    isVrm: meta.isVrm || name.toLowerCase().endsWith('.vrm'),
    vrmVersion: meta.vrmVersion,
    dispose() {
      rig?.dispose();
      mixer?.stopAllAction();
      mixer?.uncacheRoot(model);
      disposeObjectTree(model);
    },
  };
}

/**
 * Convenience helper: validates, persists to IndexedDB, and parses a user-selected File.
 */
export async function importYuiModelFile(file: File): Promise<LoadedYuiAsset> {
  const err = validateYuiModelFile(file);
  if (err) throw new Error(err);

  const buffer = await file.arrayBuffer();
  const loaded = await parseYuiModelBuffer(buffer, file.name);

  try {
    await saveYuiModelToDb({
      name: file.name,
      sizeBytes: buffer.byteLength,
      buffer,
      savedAt: Date.now(),
    });
  } catch {
    // Still return loaded asset even if IndexedDB is blocked (e.g. private browsing).
  }

  return loaded;
}
