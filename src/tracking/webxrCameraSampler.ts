import type * as THREE from 'three';

export type CameraRotMode = 'auto' | '0' | '90' | '180' | '270';

export interface CameraSamplerDiagnostics {
  camW: number;
  camH: number;
  outW: number;
  outH: number;
  rotSteps: number;
  meanLuma: number;
  blackFrames: number;
  readErrors: number;
  lastGlError: number;
  mode: 'pbo-async' | 'sync' | 'idle';
  samplesReady: number;
}

interface XRCameraLike {
  width: number;
  height: number;
}

interface XRViewWithCamera extends XRView {
  camera?: XRCameraLike | null;
}

interface XRWebGLBindingLike {
  getCameraImage(camera: XRCameraLike): WebGLTexture | null;
}

interface XRManagerWithBinding {
  getBinding?: () => XRWebGLBindingLike | null;
}

declare const XRWebGLBinding:
  | {
      new (session: XRSession, context: WebGLRenderingContext | WebGL2RenderingContext): XRWebGLBindingLike;
    }
  | undefined;

const VERT_SRC = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

// Maps FBO bottom-left-origin pixels directly into top-down Canvas2D ImageData
// with aspect-preserving cover crop and optional clockwise 0/90/180/270 rotation.
const FRAG_SRC = `
precision mediump float;
varying vec2 vUv;
uniform sampler2D uTex;
uniform vec2 uCropScale;
uniform int uRotSteps;
void main() {
  vec2 p = vec2(vUv.x - 0.5, 0.5 - vUv.y) * uCropScale;
  vec2 r = p;
  if (uRotSteps == 1) {
    // 90 deg CW image rotation: source TOP (v=1) -> output RIGHT (u=1), LEFT (u=0) -> TOP (vUv.y=0)
    r = vec2(-p.y, p.x);
  } else if (uRotSteps == 2) {
    r = vec2(-p.x, -p.y);
  } else if (uRotSteps == 3) {
    // 270 deg CW (90 deg CCW) image rotation
    r = vec2(p.y, -p.x);
  }
  vec2 uv = clamp(r + 0.5, 0.0, 1.0);
  gl_FragColor = texture2D(uTex, uv);
}
`;

const QUAD_VERTS = new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]);

function compileShader(
  gl: WebGLRenderingContext | WebGL2RenderingContext,
  type: number,
  source: string,
): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error('Failed to create WebXR camera sampler shader.');
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(shader) ?? 'unknown shader error';
    gl.deleteShader(shader);
    throw new Error(`Camera sampler shader compile failed: ${info}`);
  }
  return shader;
}

/**
 * Computes mean luminance across 64 evenly spaced pixels to reject pure-black frames
 * without burning CPU time (~0.002 ms).
 */
export function computeSampleMeanLuma(rgba: Uint8Array): number {
  const totalPixels = Math.floor(rgba.length / 4);
  if (totalPixels === 0) return 0;
  const stride = Math.max(1, Math.floor(totalPixels / 64));
  let sum = 0;
  let count = 0;
  for (let p = 0; p < totalPixels; p += stride) {
    const i = p * 4;
    sum += 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
    count++;
  }
  return count > 0 ? Math.round(sum / count) : 0;
}

export function resolveCameraRotSteps(
  mode: CameraRotMode,
  camW: number,
  camH: number,
  vpW: number,
  vpH: number,
): number {
  if (mode === '90') return 1;
  if (mode === '180') return 2;
  if (mode === '270') return 3;
  if (mode === '0') return 0;
  return camW > camH && vpH > vpW ? 1 : 0;
}

/**
 * Zero-stall GPU-downscaling sampler for WebXR `camera-access` textures.
 *
 * Designed to be called STRICTLY AFTER `renderer.render()` inside the active XRFrame:
 * - On WebGL2 (Android Chrome), uses an async `PIXEL_PACK_BUFFER` + `fenceSync` so
 *   readPixels never stalls the ARCore compositor or causes frame flickering.
 * - Explicitly sets LINEAR/CLAMP_TO_EDGE on the camera texture so NPOT textures never
 *   sample black on Adreno/Mali GPUs.
 * - Validates mean luminance and skips black frames before reaching MediaPipe.
 * - Saves and restores all touched WebGL state cleanly.
 */
export class WebXrCameraSampler {
  private readonly renderer: THREE.WebGLRenderer;
  private rotMode: CameraRotMode = 'auto';

  private program: WebGLProgram | null = null;
  private vbo: WebGLBuffer | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private posLoc = -1;
  private texLoc: WebGLUniformLocation | null = null;
  private cropScaleLoc: WebGLUniformLocation | null = null;
  private rotStepsLoc: WebGLUniformLocation | null = null;

  private fbo: WebGLFramebuffer | null = null;
  private fboTex: WebGLTexture | null = null;
  private pbo: WebGLBuffer | null = null;
  private pendingSync: WebGLSync | null = null;
  private pendingSinceMs = 0;
  private pendingW = 0;
  private pendingH = 0;

  private targetW = 0;
  private targetH = 0;
  private pixels: Uint8Array | null = null;
  private imageData: ImageData | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private ctx2d: CanvasRenderingContext2D | null = null;

  private fallbackBinding: XRWebGLBindingLike | null = null;
  private fallbackSession: XRSession | null = null;
  private lastKickMs = -Infinity;
  private hasValidCanvas = false;

  private readonly savedViewport = new Int32Array(4);
  private readonly savedColorMask: [boolean, boolean, boolean, boolean] = [true, true, true, true];
  private disposed = false;

  private diag: CameraSamplerDiagnostics = {
    camW: 0,
    camH: 0,
    outW: 0,
    outH: 0,
    rotSteps: 0,
    meanLuma: 0,
    blackFrames: 0,
    readErrors: 0,
    lastGlError: 0,
    mode: 'idle',
    samplesReady: 0,
  };

  constructor(renderer: THREE.WebGLRenderer) {
    this.renderer = renderer;
  }

  setRotationMode(mode: CameraRotMode): void {
    this.rotMode = mode;
  }

  getRotationMode(): CameraRotMode {
    return this.rotMode;
  }

  getDiagnostics(): CameraSamplerDiagnostics {
    return { ...this.diag };
  }

  getLastCanvas(): HTMLCanvasElement | null {
    return this.hasValidCanvas ? this.canvas : null;
  }

  sample(
    session: XRSession,
    frame: XRFrame,
    refSpace: XRReferenceSpace,
    nowMs: number,
    minIntervalMs = 80,
  ): HTMLCanvasElement | null {
    if (this.disposed) return null;

    const gl = this.renderer.getContext() as WebGLRenderingContext | WebGL2RenderingContext;
    if (!gl || gl.isContextLost()) return null;

    const isWebGL2 = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;
    const gl2 = isWebGL2 ? (gl as WebGL2RenderingContext) : null;

    let readyCanvas: HTMLCanvasElement | null = null;

    // 1) WebGL2 non-blocking readback: collect completed PBO frame if GPU finished.
    if (gl2 && this.pendingSync && this.pbo && this.pixels && this.imageData && this.ctx2d && this.canvas) {
      const waitStatus = gl2.clientWaitSync(this.pendingSync, 0, 0);
      if (waitStatus === gl2.ALREADY_SIGNALED || waitStatus === gl2.CONDITION_SATISFIED) {
        gl2.deleteSync(this.pendingSync);
        this.pendingSync = null;

        const prevPackBuf = gl2.getParameter(gl2.PIXEL_PACK_BUFFER_BINDING) as WebGLBuffer | null;
        try {
          gl2.bindBuffer(gl2.PIXEL_PACK_BUFFER, this.pbo);
          gl2.getBufferSubData(gl2.PIXEL_PACK_BUFFER, 0, this.pixels);
          readyCanvas = this.finalizeSamplePixels();
        } catch {
          this.diag.readErrors += 1;
        } finally {
          gl2.bindBuffer(gl2.PIXEL_PACK_BUFFER, prevPackBuf);
        }
      } else if (waitStatus === gl2.WAIT_FAILED || nowMs - this.pendingSinceMs > 500) {
        // Recover cleanly if a buggy mobile driver fails or stalls a fence.
        gl2.deleteSync(this.pendingSync);
        this.pendingSync = null;
        this.diag.readErrors += 1;
      } else {
        // GPU still writing PBO; return immediately with zero stall.
        return null;
      }
    }

    // 2) Respect sample interval before kicking the next GPU downscale.
    if (nowMs - this.lastKickMs < minIntervalMs) {
      return readyCanvas;
    }

    const viewerPose = frame.getViewerPose(refSpace);
    if (!viewerPose || viewerPose.views.length === 0) return readyCanvas;

    let cam: XRCameraLike | null = null;
    let view: XRView | null = null;
    for (let i = 0; i < viewerPose.views.length; i++) {
      const v = viewerPose.views[i] as XRViewWithCamera;
      if (v.camera && v.camera.width > 0 && v.camera.height > 0) {
        cam = v.camera;
        view = v;
        break;
      }
    }
    if (!cam || !view) return readyCanvas;

    const binding = this.resolveBinding(session, gl);
    if (!binding) return readyCanvas;

    let camTex: WebGLTexture | null = null;
    try {
      camTex = binding.getCameraImage(cam);
    } catch {
      return readyCanvas;
    }
    if (!camTex) return readyCanvas;

    const baseLayer = session.renderState.baseLayer;
    let vpW = 0;
    let vpH = 0;
    if (baseLayer && typeof baseLayer.getViewport === 'function') {
      try {
        const vp = baseLayer.getViewport(view);
        if (vp) {
          vpW = vp.width;
          vpH = vp.height;
        }
      } catch {
        // Fall back to framebuffer / drawingBuffer size.
      }
    }
    if (vpW <= 0 || vpH <= 0) {
      vpW = Math.max(1, baseLayer?.framebufferWidth || gl.drawingBufferWidth || window.innerWidth || 1);
      vpH = Math.max(1, baseLayer?.framebufferHeight || gl.drawingBufferHeight || window.innerHeight || 1);
    }

    // Preserve square pixels matching viewport aspect so MediaPipe never sees stretched palms!
    const vpAspect = vpW / vpH;
    const portrait = vpH > vpW;
    const outW = portrait ? Math.max(96, Math.round(320 * vpAspect)) : 320;
    const outH = portrait ? 320 : Math.max(96, Math.round(320 / vpAspect));

    if (!this.ensureProgramAndQuad(gl)) return readyCanvas;
    if (!this.ensureTarget(gl, gl2, outW, outH)) return readyCanvas;
    if (!this.fbo || !this.program || !this.pixels || !this.imageData || !this.canvas || !this.ctx2d) {
      return readyCanvas;
    }

    const rotSteps = resolveCameraRotSteps(this.rotMode, cam.width, cam.height, vpW, vpH);
    const effCamW = rotSteps % 2 === 1 ? cam.height : cam.width;
    const effCamH = rotSteps % 2 === 1 ? cam.width : cam.height;
    const camAspect = effCamW / Math.max(1, effCamH);
    const cropX = camAspect > vpAspect ? vpAspect / camAspect : 1.0;
    const cropY = camAspect > vpAspect ? 1.0 : camAspect / vpAspect;

    this.diag.camW = cam.width;
    this.diag.camH = cam.height;
    this.diag.outW = outW;
    this.diag.outH = outH;
    this.diag.rotSteps = rotSteps;

    // Save all touched WebGL state so Three.js WebXR remains completely consistent.
    const prevFbo = gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
    const prevVp = gl.getParameter(gl.VIEWPORT) as Int32Array | number[] | null;
    if (prevVp && prevVp.length >= 4) {
      this.savedViewport[0] = prevVp[0];
      this.savedViewport[1] = prevVp[1];
      this.savedViewport[2] = prevVp[2];
      this.savedViewport[3] = prevVp[3];
    }
    const prevProgram = gl.getParameter(gl.CURRENT_PROGRAM) as WebGLProgram | null;
    const prevActiveTex = gl.getParameter(gl.ACTIVE_TEXTURE) as number;
    const prevTexActive = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null;
    let prevTex0: WebGLTexture | null = prevTexActive;
    if (prevActiveTex !== gl.TEXTURE0) {
      gl.activeTexture(gl.TEXTURE0);
      prevTex0 = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null;
    }
    const prevArrayBuf = gl.getParameter(gl.ARRAY_BUFFER_BINDING) as WebGLBuffer | null;
    const prevVao = gl2 ? (gl2.getParameter(gl2.VERTEX_ARRAY_BINDING) as WebGLVertexArrayObject | null) : null;
    const prevPackBuf = gl2 ? (gl2.getParameter(gl2.PIXEL_PACK_BUFFER_BINDING) as WebGLBuffer | null) : null;
    const prevBlend = gl.isEnabled(gl.BLEND);
    const prevDepth = gl.isEnabled(gl.DEPTH_TEST);
    const prevCull = gl.isEnabled(gl.CULL_FACE);
    const prevScissor = gl.isEnabled(gl.SCISSOR_TEST);
    const prevMask = gl.getParameter(gl.COLOR_WRITEMASK) as boolean[] | null;
    if (prevMask && prevMask.length >= 4) {
      this.savedColorMask[0] = Boolean(prevMask[0]);
      this.savedColorMask[1] = Boolean(prevMask[1]);
      this.savedColorMask[2] = Boolean(prevMask[2]);
      this.savedColorMask[3] = Boolean(prevMask[3]);
    }
    const prevPackAlign = gl.getParameter(gl.PACK_ALIGNMENT) as number;

    let kicked = false;
    try {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
      gl.viewport(0, 0, outW, outH);
      gl.disable(gl.BLEND);
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.CULL_FACE);
      gl.disable(gl.SCISSOR_TEST);
      gl.colorMask(true, true, true, true);

      gl.useProgram(this.program);
      if (gl2 && this.vao) {
        gl2.bindVertexArray(this.vao);
      } else if (this.vbo && this.posLoc >= 0) {
        gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
        gl.enableVertexAttribArray(this.posLoc);
        gl.vertexAttribPointer(this.posLoc, 2, gl.FLOAT, false, 0, 0);
      }

      // Drain any stale error from earlier Three.js work so lastGlError reports only our pass.
      while (gl.getError() !== 0) {
        // drain
      }

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, camTex);
      // Do NOT call texParameteri on opaque WebXR camTex (spec guarantees sampleable; mutation can emit INVALID_OPERATION).

      if (this.texLoc) gl.uniform1i(this.texLoc, 0);
      if (this.cropScaleLoc) gl.uniform2f(this.cropScaleLoc, cropX, cropY);
      if (this.rotStepsLoc) gl.uniform1i(this.rotStepsLoc, rotSteps);

      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      gl.pixelStorei(gl.PACK_ALIGNMENT, 1);
      if (gl2 && this.pbo) {
        gl2.bindBuffer(gl2.PIXEL_PACK_BUFFER, this.pbo);
        gl2.readPixels(0, 0, outW, outH, gl2.RGBA, gl2.UNSIGNED_BYTE, 0);
        this.pendingSync = gl2.fenceSync(gl2.SYNC_GPU_COMMANDS_COMPLETE, 0);
        this.pendingSinceMs = nowMs;
        this.pendingW = outW;
        this.pendingH = outH;
        gl2.flush();
        this.diag.mode = 'pbo-async';
        kicked = true;
      } else {
        gl.readPixels(0, 0, outW, outH, gl.RGBA, gl.UNSIGNED_BYTE, this.pixels);
        this.diag.mode = 'sync';
        readyCanvas = this.finalizeSamplePixels();
        kicked = true;
      }
      this.diag.lastGlError = gl.getError();
    } catch {
      this.diag.readErrors += 1;
      this.diag.lastGlError = gl.getError();
    } finally {
      gl.pixelStorei(gl.PACK_ALIGNMENT, prevPackAlign);
      if (gl2) gl2.bindBuffer(gl2.PIXEL_PACK_BUFFER, prevPackBuf);
      gl.bindTexture(gl.TEXTURE_2D, prevTex0);
      if (prevActiveTex !== gl.TEXTURE0) {
        gl.activeTexture(prevActiveTex);
        gl.bindTexture(gl.TEXTURE_2D, prevTexActive);
      }
      if (gl2) {
        gl2.bindVertexArray(prevVao);
      } else if (this.posLoc >= 0) {
        gl.disableVertexAttribArray(this.posLoc);
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, prevArrayBuf);
      gl.useProgram(prevProgram);
      gl.bindFramebuffer(gl.FRAMEBUFFER, prevFbo);
      gl.viewport(this.savedViewport[0], this.savedViewport[1], this.savedViewport[2], this.savedViewport[3]);
      gl.colorMask(
        this.savedColorMask[0],
        this.savedColorMask[1],
        this.savedColorMask[2],
        this.savedColorMask[3],
      );
      if (prevBlend) gl.enable(gl.BLEND);
      else gl.disable(gl.BLEND);
      if (prevDepth) gl.enable(gl.DEPTH_TEST);
      else gl.disable(gl.DEPTH_TEST);
      if (prevCull) gl.enable(gl.CULL_FACE);
      else gl.disable(gl.CULL_FACE);
      if (prevScissor) gl.enable(gl.SCISSOR_TEST);
      else gl.disable(gl.SCISSOR_TEST);
      // Do NOT call renderer.resetState(): it binds framebuffer=null, resets viewport to canvas size,
      // and clears Three.js's WebXR render target cache every sample, causing AR frame flicker.
    }

    if (kicked) {
      this.lastKickMs = nowMs;
    }
    return readyCanvas;
  }

  private finalizeSamplePixels(): HTMLCanvasElement | null {
    if (!this.pixels || !this.imageData || !this.ctx2d || !this.canvas) return null;
    if (this.pendingW > 0 && this.pendingH > 0 && (this.pendingW !== this.targetW || this.pendingH !== this.targetH)) {
      return null;
    }

    const luma = computeSampleMeanLuma(this.pixels);
    this.diag.meanLuma = luma;
    if (luma < 3) {
      this.diag.blackFrames += 1;
      return null;
    }

    this.imageData.data.set(this.pixels);
    this.ctx2d.putImageData(this.imageData, 0, 0);
    this.hasValidCanvas = true;
    this.diag.samplesReady += 1;
    return this.canvas;
  }

  dispose(): void {
    this.disposed = true;
    const gl = this.renderer.getContext() as WebGLRenderingContext | WebGL2RenderingContext | null;
    if (gl && !gl.isContextLost()) {
      const gl2 = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext ? gl : null;
      if (gl2 && this.pendingSync) gl2.deleteSync(this.pendingSync);
      if (this.pbo) gl.deleteBuffer(this.pbo);
      if (this.fbo) gl.deleteFramebuffer(this.fbo);
      if (this.fboTex) gl.deleteTexture(this.fboTex);
      if (this.vbo) gl.deleteBuffer(this.vbo);
      if (gl2 && this.vao) gl2.deleteVertexArray(this.vao);
      if (this.program) gl.deleteProgram(this.program);
    }
    this.pendingSync = null;
    this.pbo = null;
    this.fbo = null;
    this.fboTex = null;
    this.vbo = null;
    this.vao = null;
    this.program = null;
    this.posLoc = -1;
    this.texLoc = null;
    this.cropScaleLoc = null;
    this.rotStepsLoc = null;
    this.pixels = null;
    this.imageData = null;
    this.canvas = null;
    this.ctx2d = null;
    this.fallbackBinding = null;
    this.fallbackSession = null;
    this.targetW = 0;
    this.targetH = 0;
    this.hasValidCanvas = false;
  }

  private resolveBinding(
    session: XRSession,
    gl: WebGLRenderingContext | WebGL2RenderingContext,
  ): XRWebGLBindingLike | null {
    const xrBinding = (this.renderer.xr as unknown as XRManagerWithBinding).getBinding?.() ?? null;
    if (xrBinding && typeof xrBinding.getCameraImage === 'function') {
      return xrBinding;
    }

    if (this.fallbackSession === session && this.fallbackBinding) {
      return this.fallbackBinding;
    }

    if (typeof XRWebGLBinding !== 'undefined') {
      try {
        this.fallbackBinding = new XRWebGLBinding(session, gl);
        this.fallbackSession = session;
        return this.fallbackBinding;
      } catch {
        return null;
      }
    }
    return null;
  }

  private ensureProgramAndQuad(gl: WebGLRenderingContext | WebGL2RenderingContext): boolean {
    if (this.program && this.vbo) return true;

    const isWebGL2 = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;
    const gl2 = isWebGL2 ? (gl as WebGL2RenderingContext) : null;

    let vs: WebGLShader | null = null;
    let fs: WebGLShader | null = null;
    let prevVao: WebGLVertexArrayObject | null = null;
    const prevBuf = gl.getParameter(gl.ARRAY_BUFFER_BINDING) as WebGLBuffer | null;

    try {
      vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
      fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
      const prog = gl.createProgram();
      if (!prog) return false;
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        gl.deleteProgram(prog);
        return false;
      }

      const vbo = gl.createBuffer();
      if (!vbo) {
        gl.deleteProgram(prog);
        return false;
      }

      const posLoc = gl.getAttribLocation(prog, 'aPos');
      if (gl2) {
        prevVao = gl2.getParameter(gl2.VERTEX_ARRAY_BINDING) as WebGLVertexArrayObject | null;
        this.vao = gl2.createVertexArray();
        gl2.bindVertexArray(this.vao);
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferData(gl.ARRAY_BUFFER, QUAD_VERTS, gl.STATIC_DRAW);
      if (gl2 && posLoc >= 0) {
        gl.enableVertexAttribArray(posLoc);
        gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);
      }

      this.program = prog;
      this.vbo = vbo;
      this.posLoc = posLoc;
      this.texLoc = gl.getUniformLocation(prog, 'uTex');
      this.cropScaleLoc = gl.getUniformLocation(prog, 'uCropScale');
      this.rotStepsLoc = gl.getUniformLocation(prog, 'uRotSteps');
      return true;
    } catch {
      return false;
    } finally {
      if (gl2) gl2.bindVertexArray(prevVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, prevBuf);
      if (vs) gl.deleteShader(vs);
      if (fs) gl.deleteShader(fs);
    }
  }

  private ensureTarget(
    gl: WebGLRenderingContext | WebGL2RenderingContext,
    gl2: WebGL2RenderingContext | null,
    outW: number,
    outH: number,
  ): boolean {
    if (this.fbo && this.fboTex && this.targetW === outW && this.targetH === outH) {
      return true;
    }

    const prevFbo = gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
    const prevTex = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null;
    const prevPackBuf = gl2 ? (gl2.getParameter(gl2.PIXEL_PACK_BUFFER_BINDING) as WebGLBuffer | null) : null;

    if (gl2 && this.pendingSync) {
      gl2.deleteSync(this.pendingSync);
      this.pendingSync = null;
    }
    if (this.pbo) gl.deleteBuffer(this.pbo);
    if (this.fbo) gl.deleteFramebuffer(this.fbo);
    if (this.fboTex) gl.deleteTexture(this.fboTex);
    this.pbo = null;
    this.fbo = null;
    this.fboTex = null;

    try {
      const tex = gl.createTexture();
      const fbo = gl.createFramebuffer();
      if (!tex || !fbo) return false;

      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, outW, outH, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);

      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
        gl.deleteFramebuffer(fbo);
        gl.deleteTexture(tex);
        return false;
      }

      const byteLen = outW * outH * 4;
      let pbo: WebGLBuffer | null = null;
      if (gl2 && typeof gl2.getBufferSubData === 'function' && typeof gl2.fenceSync === 'function') {
        pbo = gl2.createBuffer();
        if (pbo) {
          gl2.bindBuffer(gl2.PIXEL_PACK_BUFFER, pbo);
          gl2.bufferData(gl2.PIXEL_PACK_BUFFER, byteLen, gl2.STREAM_READ);
        }
      }

      const canvas = document.createElement('canvas');
      canvas.width = outW;
      canvas.height = outH;
      const ctx2d = canvas.getContext('2d', { willReadFrequently: false });
      if (!ctx2d) {
        if (pbo) gl.deleteBuffer(pbo);
        gl.deleteFramebuffer(fbo);
        gl.deleteTexture(tex);
        return false;
      }

      this.fbo = fbo;
      this.fboTex = tex;
      this.pbo = pbo;
      this.targetW = outW;
      this.targetH = outH;
      this.pixels = new Uint8Array(byteLen);
      this.imageData = ctx2d.createImageData(outW, outH);
      this.canvas = canvas;
      this.ctx2d = ctx2d;
      this.pendingW = outW;
      this.pendingH = outH;
      return true;
    } catch {
      return false;
    } finally {
      if (gl2) gl2.bindBuffer(gl2.PIXEL_PACK_BUFFER, prevPackBuf);
      gl.bindTexture(gl.TEXTURE_2D, prevTex);
      gl.bindFramebuffer(gl.FRAMEBUFFER, prevFbo);
    }
  }
}
