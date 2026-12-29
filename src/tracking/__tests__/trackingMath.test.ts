import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { BOARD_MARKER_CODES, BOARD_MARKER_IDS, getBoardGeometry, getMarkerGrid } from '../boardConfig';
import { OneEuroQuaternion, OneEuroScalar } from '../oneEuroFilter';
import {
  computeWorldAnchorMatrix,
  fuseMarkerPoses,
  gravityAlignMatrix,
  positMarkerToTableCameraMatrix,
} from '../poseMath';

function loadNodeAruco() {
  const scope: Record<string, unknown> = {};
  const dir = resolve(process.cwd(), 'node_modules/js-aruco2/src');
  for (const f of ['cv.js', 'aruco.js', 'svd.js', 'posit1.js']) {
    const code = readFileSync(resolve(dir, f), 'utf8');
    new Function('require', code).call(scope, () => scope);
  }
  return scope as {
    AR: {
      Dictionary: new (name: string) => { codeList: string[] };
      Detector: new (opts: { dictionaryName: string; maxHammingDistance?: number }) => {
        detect: (img: { width: number; height: number; data: Uint8ClampedArray }) => Array<{
          id: number;
          hammingDistance: number;
        }>;
      };
    };
  };
}

describe('4-corner ARUCO_MIP_36h12 board & real decoder round-trip', () => {
  it('matches js-aruco2 dictionary bit codes exactly for IDs 0..3', () => {
    const aruco = loadNodeAruco();
    const dict = new aruco.AR.Dictionary('ARUCO_MIP_36h12');
    for (const id of BOARD_MARKER_IDS) {
      expect(BOARD_MARKER_CODES[id]).toBe(dict.codeList[id]);
    }
  });

  it('decodes synthetic rendered corner marker images with Hamming distance 0', () => {
    const aruco = loadNodeAruco();
    const detector = new aruco.AR.Detector({
      dictionaryName: 'ARUCO_MIP_36h12',
      maxHammingDistance: 2,
    });

    for (const id of BOARD_MARKER_IDS) {
      const grid = getMarkerGrid(id);
      const cellPx = 12;
      const pad = 24;
      const side = 8 * cellPx + pad * 2;
      const data = new Uint8ClampedArray(side * side * 4);

      for (let y = 0; y < side; y++) {
        for (let x = 0; x < side; x++) {
          const gx = Math.floor((x - pad) / cellPx);
          const gy = Math.floor((y - pad) / cellPx);
          let isLight = true;
          if (gx >= 0 && gx < 8 && gy >= 0 && gy < 8) {
            isLight = grid[gy][gx] === 1;
          }
          const v = isLight ? 230 : 8;
          const idx = (y * side + x) * 4;
          data[idx] = v;
          data[idx + 1] = v;
          data[idx + 2] = v;
          data[idx + 3] = 255;
        }
      }

      const found = detector.detect({ width: side, height: side, data });
      expect(found.length).toBe(1);
      expect(found[0].id).toBe(id);
      expect(found[0].hammingDistance).toBe(0);
    }
  });

  it('computes symmetric metric corner layouts', () => {
    const geo = getBoardGeometry(0.068, 2.0);
    expect(geo.heightM).toBeCloseTo(0.136, 4);
    expect(geo.markers.length).toBe(4);
    expect(geo.markers[0].center.x).toBeCloseTo(-geo.markers[1].center.x, 6);
    expect(geo.markers[0].center.z).toBeCloseTo(-geo.markers[3].center.z, 6);
  });
});

describe('One-Euro filter & pose math', () => {
  it('reduces high-frequency jitter while tracking real motion', () => {
    const f = new OneEuroScalar(1.2, 0.1);
    const out: number[] = [];
    for (let i = 0; i < 60; i++) {
      const jitter = i % 2 === 0 ? 0.05 : -0.05;
      out.push(f.filter(1.0 + jitter, i / 60));
    }
    const tail = out.slice(20);
    const maxDev = Math.max(...tail.map((v) => Math.abs(v - 1.0)));
    expect(maxDev).toBeLessThan(0.03);

    const moved = f.filter(3.0, 61 / 60);
    expect(moved).toBeGreaterThan(1.3);
  });

  it('handles quaternion sign flips without spinning', () => {
    const fq = new OneEuroQuaternion(1.5, 0.05);
    const q1 = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.3);
    const q2Neg = q1.clone().set(-q1.x, -q1.y, -q1.z, -q1.w);
    const r1 = fq.filter(q1, 0);
    const r2 = fq.filter(q2Neg, 1 / 60);
    expect(Math.abs(r1.dot(r2))).toBeGreaterThan(0.999);
  });

  it('fuses 4 offset corner markers cleanly back to TableRoot origin', () => {
    const geo = getBoardGeometry(0.068, 2.0);
    // Suppose camera looks straight down at screen center from 0.45m away along Table +Y.
    // Then marker appears at (offsetX, -offsetZ, 0.45) in POSIT coords.
    const identity = [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ];
    const inputs = geo.markers.map((m) => ({
      id: m.id,
      offsetX: m.center.x,
      offsetZ: m.center.z,
      bestRotation: identity,
      bestTranslation: [m.center.x, -m.center.z, 0.45],
      bestError: 0.4,
    }));

    const single = positMarkerToTableCameraMatrix(inputs[0]);
    const singlePos = new THREE.Vector3().setFromMatrixPosition(single);
    expect(singlePos.x).toBeCloseTo(0, 4);
    expect(singlePos.y).toBeCloseTo(0, 4);
    expect(singlePos.z).toBeCloseTo(-0.45, 4);

    const fused = fuseMarkerPoses(inputs)!;
    expect(fused.visibleTags).toBe(4);
    expect(fused.confidence).toBeGreaterThan(0.9);
    const fusedPos = new THREE.Vector3().setFromMatrixPosition(fused.matrix);
    expect(fusedPos.x).toBeCloseTo(0, 4);
    expect(fusedPos.y).toBeCloseTo(0, 4);
    expect(fusedPos.z).toBeCloseTo(-0.45, 4);
  });

  it('levels TableRoot +Y upright during gravity alignment and world anchoring', () => {
    const tilted = new THREE.Matrix4().makeRotationX(0.35).setPosition(0.1, 0.2, -0.5);
    const aligned = gravityAlignMatrix(tilted);
    const up = new THREE.Vector3(0, 1, 0).applyMatrix4(new THREE.Matrix4().extractRotation(aligned));
    expect(up.x).toBeCloseTo(0, 5);
    expect(up.y).toBeCloseTo(1, 5);
    expect(up.z).toBeCloseTo(0, 5);

    const camWorld = new THREE.Matrix4().makeTranslation(1, 0, 2);
    const anchored = computeWorldAnchorMatrix(camWorld, tilted, true);
    const anchorPos = new THREE.Vector3().setFromMatrixPosition(anchored);
    expect(anchorPos.x).toBeCloseTo(1.1, 4);
    expect(anchorPos.z).toBeCloseTo(1.5, 4);
  });

  it('keeps SO(3) det=+1 for tilted marker poses and supports landscape Base Phone aspect', () => {
    const rot = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(0.45, -0.3, 0.2)).elements;
    const mat3 = [
      [rot[0], rot[4], rot[8]],
      [rot[1], rot[5], rot[9]],
      [rot[2], rot[6], rot[10]],
    ];
    const tableMat = positMarkerToTableCameraMatrix({
      id: 0,
      offsetX: 0,
      offsetZ: 0,
      bestRotation: mat3,
      bestTranslation: [0, 0, 0.5],
      bestError: 0.2,
    });
    expect(tableMat.determinant()).toBeCloseTo(1.0, 5);

    const landscapeGeo = getBoardGeometry(0.16, 0.625);
    expect(landscapeGeo.heightM).toBeCloseTo(0.1, 4);
    expect(landscapeGeo.markerSizeM).toBeCloseTo(0.1 * 0.215, 4);
  });
});
