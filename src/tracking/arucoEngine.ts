import cvRaw from 'js-aruco2/src/cv.js?raw';
import arucoRaw from 'js-aruco2/src/aruco.js?raw';
import svdRaw from 'js-aruco2/src/svd.js?raw';
import positRaw from 'js-aruco2/src/posit1.js?raw';

export interface DetectedMarker {
  id: number;
  corners: Array<{ x: number; y: number }>;
  hammingDistance: number;
}

export interface PositPose {
  bestError: number;
  bestRotation: number[][];
  bestTranslation: number[];
  alternativeError: number;
  alternativeRotation: number[][];
  alternativeTranslation: number[];
}

export interface ArucoRuntime {
  AR: {
    Detector: new (opts?: { dictionaryName?: string; maxHammingDistance?: number }) => {
      detect: (imageData: ImageData) => DetectedMarker[];
    };
  };
  POS: {
    Posit: new (modelSize: number, focalLength: number) => {
      pose: (points: Array<{ x: number; y: number }>) => PositPose;
    };
  };
}

let cachedRuntime: ArucoRuntime | null = null;

/**
 * Loads js-aruco2's classic global-scope MIT scripts inside an isolated scope object
 * so it runs identically in ES module Web Workers, Vite production builds, offline PWAs, and Vitest.
 */
export function getArucoRuntime(): ArucoRuntime {
  if (cachedRuntime) return cachedRuntime;
  const scope: Record<string, unknown> = {};
  const fakeRequire = () => scope;
  for (const source of [cvRaw, arucoRaw, svdRaw, positRaw]) {
    const fn = new Function('require', source);
    fn.call(scope, fakeRequire);
  }
  cachedRuntime = scope as unknown as ArucoRuntime;
  return cachedRuntime;
}
