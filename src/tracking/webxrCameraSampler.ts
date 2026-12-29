import type * as THREE from 'three';

export type CameraRotMode = 'auto' | '0' | '90' | '180' | '270';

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

// Maps FBO bottom-left-origin readPixels directly into top-down Canvas2D ImageData
// with aspect-preserving cover crop and optional 0/90/180/270 degree rotation.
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
    r = vec2(-p.y, p.x);
  } else if (uRotSteps == 2) {
    r = vec2(-p.x, -p.y);
  } else if (uRotSteps == 3) {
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
 * GPU-downscales WebXR `camera-access` textures into a small top-down Canvas2D
 * (`256x320` portrait or `320x256` landscape) matched 1:1 to viewport cover-crop.
 * Saves and restores all touched WebGL state so Three.js WebXR rendering is undisturbed.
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
  private targetW = 0;
  private targetH = 0;
  private pixels: Uint8Array | null = null;
  private imageData: ImageData | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private ctx2d: CanvasRenderingContext2D | null = null;

  private fallbackBinding: XRWebGLBindingLike | null = null;
  private fallbackSession: XRSession | null = null;
  private lastSampleMs = -Infinity;

  // Pre-allocated scratch buffers to avoid per-frame GC churn.
  private readonly savedViewport = new Int32Array(4);
  private readonly savedColorMask: [boolean, boolean, boolean, boolean] = [true, true, true, true];
  private disposed = false;

  constructor(renderer: THREE.WebGLRenderer) {
    this.renderer = renderer;
  }

  setRotationMode(mode: CameraRotMode): void {
    this.rotMode = mode;
  }

  getRotationMode(): CameraRotMode {
    return this.rotMode;
  }

  sample(
    session: XRSession,
    frame: XRFrame,
    refSpace: XRReferenceSpace,
    nowMs: number,
    minIntervalMs = 66,
  ): HTMLCanvasElement | null {
    if (this.disposed) return null;
    if (nowMs - this.lastSampleMs < minIntervalMs) return null;

    const gl = this.renderer.getContext() as WebGLRenderingContext | WebGL2RenderingContext;
    if (!gl || gl.isContextLost()) return null;

    const viewerPose = frame.getViewerPose(refSpace);
    if (!viewerPose || viewerPose.views.length === 0) return null;

    let cam: XRCameraLike | null = null;
    for (let i = 0; i < viewerPose.views.length; i++) {
      const candidate = (viewerPose.views[i] as XRViewWithCamera).camera ?? null;
      if (candidate && candidate.width > 0 && candidate.height > 0) {
        cam = candidate;
        break;
      }
    }
    if (!cam) return null;

    const binding = this.resolveBinding(session, gl);
    if (!binding) return null;

    let camTex: WebGLTexture | null = null;
    try {
      camTex = binding.getCameraImage(cam);
    } catch {
      return null;
    }
    if (!camTex) return null;

    const vpW = Math.max(1, gl.drawingBufferWidth || session.renderState.baseLayer?.framebufferWidth || 1);
    const vpH = Math.max(1, gl.drawingBufferHeight || session.renderState.baseLayer?.framebufferHeight || 1);
    const portrait = vpH > vpW;
    const outW = portrait ? 256 : 320;
    const outH = portrait ? 320 : 256;

    if (!this.ensureProgramAndQuad(gl)) return null;
    if (!this.ensureTarget(gl, outW, outH)) return null;
    if (!this.fbo || !this.program || !this.pixels || !this.imageData || !this.canvas || !this.ctx2d) {
      return null;
    }

    const rotSteps = this.resolveRotSteps(cam.width, cam.height, vpW, vpH);
    const effCamW = rotSteps % 2 === 1 ? cam.height : cam.width;
    const effCamH = rotSteps % 2 === 1 ? cam.width : cam.height;
    const camAspect = effCamW / Math.max(1, effCamH);
    const vpAspect = vpW / vpH;
    const cropX = camAspect > vpAspect ? vpAspect / camAspect : 1.0;
    const cropY = camAspect > vpAspect ? 1.0 : camAspect / vpAspect;

    const isWebGL2 = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;
    const gl2 = isWebGL2 ? (gl as WebGL2RenderingContext) : null;

    // Save all touched WebGL state so Three.js WebXR stays 100% consistent.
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

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, camTex);
      if (this.texLoc) gl.uniform1i(this.texLoc, 0);
      if (this.cropScaleLoc) gl.uniform2f(this.cropScaleLoc, cropX, cropY);
      if (this.rotStepsLoc) gl.uniform1i(this.rotStepsLoc, rotSteps);

      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      gl.pixelStorei(gl.PACK_ALIGNMENT, 1);
      gl.readPixels(0, 0, outW, outH, gl.RGBA, gl.UNSIGNED_BYTE, this.pixels);
    } catch {
      return null;
    } finally {
      gl.pixelStorei(gl.PACK_ALIGNMENT, prevPackAlign);
      gl.bindTexture(gl.TEXTURE_2D, prevTex0);
      if (prevActiveTex !== gl.TEXTURE0) {
        gl.activeTexture(prevActiveTex);
        gl.bindTexture(gl.TEXTURE_2D, prevTexActive);
      }
      if (gl2) {
        gl2.bindVertexArray(prevVao);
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

      // Sync Three.js's internal state cache with restored GL bindings.
      this.renderer.resetState();
    }

    this.imageData.data.set(this.pixels);
    this.ctx2d.putImageData(this.imageData, 0, 0);
    this.lastSampleMs = nowMs;
    return this.canvas;
  }

  dispose(): void {
    this.disposed = true;
    const gl = this.renderer.getContext() as WebGLRenderingContext | WebGL2RenderingContext | null;
    if (gl && !gl.isContextLost()) {
      const gl2 = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext ? gl : null;
      if (this.fbo) gl.deleteFramebuffer(this.fbo);
      if (this.fboTex) gl.deleteTexture(this.fboTex);
      if (this.vbo) gl.deleteBuffer(this.vbo);
      if (gl2 && this.vao) gl2.deleteVertexArray(this.vao);
      if (this.program) gl.deleteProgram(this.program);
    }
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

  private resolveRotSteps(camW: number, camH: number, vpW: number, vpH: number): number {
    if (this.rotMode === '90') return 1;
    if (this.rotMode === '180') return 2;
    if (this.rotMode === '270') return 3;
    if (this.rotMode === '0') return 0;
    // Auto: rotate 90 deg when sensor reports landscape while viewport is portrait.
    return camW > camH && vpH > vpW ? 1 : 0;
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

  private ensureTarget(gl: WebGLRenderingContext | WebGL2RenderingContext, outW: number, outH: number): boolean {
    if (this.fbo && this.fboTex && this.targetW === outW && this.targetH === outH) {
      return true;
    }

    const prevFbo = gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
    const prevTex = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null;

    if (this.fbo) gl.deleteFramebuffer(this.fbo);
    if (this.fboTex) gl.deleteTexture(this.fboTex);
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
      const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
      if (status !== gl.FRAMEBUFFER_COMPLETE) {
        gl.deleteFramebuffer(fbo);
        gl.deleteTexture(tex);
        return false;
      }

      const canvas = document.createElement('canvas');
      canvas.width = outW;
      canvas.height = outH;
      const ctx2d = canvas.getContext('2d', { willReadFrequently: false });
      if (!ctx2d) {
        gl.deleteFramebuffer(fbo);
        gl.deleteTexture(tex);
        return false;
      }

      this.fbo = fbo;
      this.fboTex = tex;
      this.targetW = outW;
      this.targetH = outH;
      this.pixels = new Uint8Array(outW * outH * 4);
      this.imageData = ctx2d.createImageData(outW, outH);
      this.canvas = canvas;
      this.ctx2d = ctx2d;
      return true;
    } catch {
      return false;
    } finally {
      gl.bindTexture(gl.TEXTURE_2D, prevTex);
      gl.bindFramebuffer(gl.FRAMEBUFFER, prevFbo);
    }
  }
}
