import { getArucoRuntime } from './arucoEngine';
import { getBoardGeometry } from './boardConfig';
import { fuseMarkerPoses, type MarkerPoseInput } from './poseMath';

export interface WorkerDetectRequest {
  type: 'DETECT';
  width: number;
  height: number;
  buffer: ArrayBuffer;
  baseScreenWidthM: number;
  baseScreenAspect: number;
  focalLengthPx: number;
  ts: number;
}

export interface WorkerDetectResponse {
  type: 'RESULT';
  ts: number;
  found: boolean;
  elements: number[] | null;
  confidence: number;
  visibleTags: number;
  markerIds: number[];
  processMs: number;
}

const runtime = getArucoRuntime();
const detector = new runtime.AR.Detector({
  dictionaryName: 'ARUCO_MIP_36h12',
  maxHammingDistance: 4,
});

let cachedPositKey = '';
let cachedPosit: ReturnType<() => InstanceType<typeof runtime.POS.Posit>> | null = null;

function getPosit(markerSizeM: number, focalLengthPx: number) {
  const key = `${markerSizeM.toFixed(4)}:${Math.round(focalLengthPx)}`;
  if (cachedPosit && cachedPositKey === key) return cachedPosit;
  cachedPosit = new runtime.POS.Posit(markerSizeM, focalLengthPx);
  cachedPositKey = key;
  return cachedPosit;
}

self.onmessage = (ev: MessageEvent<WorkerDetectRequest>) => {
  const req = ev.data;
  if (!req || req.type !== 'DETECT') return;

  const t0 = performance.now();
  const data = new Uint8ClampedArray(req.buffer);
  const imageData = new ImageData(data, req.width, req.height);
  const markers = detector.detect(imageData);

  const geo = getBoardGeometry(req.baseScreenWidthM, req.baseScreenAspect);
  const posit = getPosit(geo.markerSizeM, req.focalLengthPx);
  const halfW = req.width * 0.5;
  const halfH = req.height * 0.5;

  const inputs: MarkerPoseInput[] = [];
  const validIds: number[] = [];

  for (const m of markers) {
    const layout = geo.markers.find((item) => item.id === m.id);
    if (!layout || m.corners.length !== 4) continue;

    // Convert top-down pixel coordinates to centered, Y-up coordinates expected by POSIT.
    const centered = m.corners.map((c) => ({
      x: c.x - halfW,
      y: halfH - c.y,
    }));

    const pose = posit.pose(centered);
    // Guard against posit1.js quirk where invalid branch returns error = -1.0.
    let err = pose.bestError;
    let rot = pose.bestRotation;
    let trans = pose.bestTranslation;
    if (err < 0 || !Number.isFinite(trans[2]) || trans[2] <= 0.05) {
      if (pose.alternativeError >= 0 && Number.isFinite(pose.alternativeTranslation[2]) && pose.alternativeTranslation[2] > 0.05) {
        err = pose.alternativeError;
        rot = pose.alternativeRotation;
        trans = pose.alternativeTranslation;
      } else {
        continue;
      }
    }

    // Reject extreme reprojection outliers (usually caused by specular screen glare).
    if (err > 14 || trans[2] > 3.5) continue;

    inputs.push({
      id: m.id,
      offsetX: layout.center.x,
      offsetZ: layout.center.z,
      bestRotation: rot,
      bestTranslation: trans,
      bestError: err,
    });
    validIds.push(m.id);
  }

  const fused = fuseMarkerPoses(inputs);
  const resp: WorkerDetectResponse = {
    type: 'RESULT',
    ts: req.ts,
    found: Boolean(fused),
    elements: fused ? Array.from(fused.matrix.elements) : null,
    confidence: fused?.confidence ?? 0,
    visibleTags: fused?.visibleTags ?? 0,
    markerIds: validIds,
    processMs: Math.round((performance.now() - t0) * 10) / 10,
  };

  self.postMessage(resp);
};
