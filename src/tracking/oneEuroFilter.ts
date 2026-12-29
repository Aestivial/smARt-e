import * as THREE from 'three';

function smoothingFactor(te: number, cutoff: number): number {
  const r = 2 * Math.PI * cutoff * te;
  return r / (r + 1);
}

function exponentialSmoothing(a: number, x: number, xPrev: number): number {
  return a * x + (1 - a) * xPrev;
}

/**
 * Lightweight Casiez et al. (2012) One-Euro Filter.
 * Eliminates high-frequency jitter when holding a phone still while remaining snappy on fast pans.
 */
export class OneEuroScalar {
  private minCutoff: number;
  private beta: number;
  private dCutoff: number;
  private xPrev: number | null = null;
  private dxPrev = 0;
  private tPrev: number | null = null;

  constructor(minCutoff = 1.6, beta = 0.08, dCutoff = 1.0) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
  }

  filter(x: number, timestampSec: number): number {
    if (this.xPrev === null || this.tPrev === null) {
      this.xPrev = x;
      this.dxPrev = 0;
      this.tPrev = timestampSec;
      return x;
    }

    const te = Math.max(1 / 240, timestampSec - this.tPrev);
    const aD = smoothingFactor(te, this.dCutoff);
    const dx = (x - this.xPrev) / te;
    const dxHat = exponentialSmoothing(aD, dx, this.dxPrev);

    const cutoff = this.minCutoff + this.beta * Math.abs(dxHat);
    const a = smoothingFactor(te, cutoff);
    const xHat = exponentialSmoothing(a, x, this.xPrev);

    this.xPrev = xHat;
    this.dxPrev = dxHat;
    this.tPrev = timestampSec;
    return xHat;
  }

  reset(): void {
    this.xPrev = null;
    this.dxPrev = 0;
    this.tPrev = null;
  }
}

export class OneEuroVec3 {
  private fx: OneEuroScalar;
  private fy: OneEuroScalar;
  private fz: OneEuroScalar;

  constructor(minCutoff = 1.6, beta = 0.12, dCutoff = 1.0) {
    this.fx = new OneEuroScalar(minCutoff, beta, dCutoff);
    this.fy = new OneEuroScalar(minCutoff, beta, dCutoff);
    this.fz = new OneEuroScalar(minCutoff, beta, dCutoff);
  }

  filter(input: THREE.Vector3, timestampSec: number, out = new THREE.Vector3()): THREE.Vector3 {
    out.set(
      this.fx.filter(input.x, timestampSec),
      this.fy.filter(input.y, timestampSec),
      this.fz.filter(input.z, timestampSec),
    );
    return out;
  }

  reset(): void {
    this.fx.reset();
    this.fy.reset();
    this.fz.reset();
  }
}

export class OneEuroQuaternion {
  private fx: OneEuroScalar;
  private fy: OneEuroScalar;
  private fz: OneEuroScalar;
  private fw: OneEuroScalar;
  private prev: THREE.Quaternion | null = null;

  constructor(minCutoff = 1.4, beta = 0.08, dCutoff = 1.0) {
    this.fx = new OneEuroScalar(minCutoff, beta, dCutoff);
    this.fy = new OneEuroScalar(minCutoff, beta, dCutoff);
    this.fz = new OneEuroScalar(minCutoff, beta, dCutoff);
    this.fw = new OneEuroScalar(minCutoff, beta, dCutoff);
  }

  filter(input: THREE.Quaternion, timestampSec: number, out = new THREE.Quaternion()): THREE.Quaternion {
    let qx = input.x;
    let qy = input.y;
    let qz = input.z;
    let qw = input.w;

    // Hemisphere guard so sign flips don't cause 360-degree spins.
    if (this.prev && this.prev.dot(input) < 0) {
      qx = -qx;
      qy = -qy;
      qz = -qz;
      qw = -qw;
    }

    out.set(
      this.fx.filter(qx, timestampSec),
      this.fy.filter(qy, timestampSec),
      this.fz.filter(qz, timestampSec),
      this.fw.filter(qw, timestampSec),
    ).normalize();

    if (!this.prev) this.prev = new THREE.Quaternion();
    this.prev.copy(out);
    return out;
  }

  reset(): void {
    this.fx.reset();
    this.fy.reset();
    this.fz.reset();
    this.fw.reset();
    this.prev = null;
  }
}
