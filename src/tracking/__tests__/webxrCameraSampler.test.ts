import type * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import {
  computeSampleMeanLuma,
  resolveCameraRotSteps,
  WebXrCameraSampler,
} from '../webxrCameraSampler';

describe('WebXrCameraSampler math & WebGL2 state invariants', () => {
  it('computes mean luminance accurately and detects black frames', () => {
    const black = new Uint8Array(192 * 240 * 4);
    expect(computeSampleMeanLuma(black)).toBe(0);

    const mid = new Uint8Array(64 * 4);
    for (let i = 0; i < mid.length; i += 4) {
      mid[i] = 120;
      mid[i + 1] = 120;
      mid[i + 2] = 120;
      mid[i + 3] = 255;
    }
    expect(computeSampleMeanLuma(mid)).toBe(120);

    const white = new Uint8Array(64 * 4).fill(255);
    expect(computeSampleMeanLuma(white)).toBe(255);
  });

  it('resolves auto and manual camera rotation modes cleanly', () => {
    // Landscape Android sensor viewed in portrait -> 90 deg CW (1)
    expect(resolveCameraRotSteps('auto', 1280, 720, 1080, 2400)).toBe(1);
    // Matching orientations -> 0
    expect(resolveCameraRotSteps('auto', 1280, 720, 1920, 1080)).toBe(0);
    expect(resolveCameraRotSteps('auto', 720, 1280, 1080, 2400)).toBe(0);
    // Explicit overrides
    expect(resolveCameraRotSteps('0', 1280, 720, 1080, 2400)).toBe(0);
    expect(resolveCameraRotSteps('90', 1280, 720, 1920, 1080)).toBe(1);
    expect(resolveCameraRotSteps('180', 1280, 720, 1920, 1080)).toBe(2);
    expect(resolveCameraRotSteps('270', 1280, 720, 1920, 1080)).toBe(3);
  });

  it('keeps sampler async/non-blocking via WebGL2 PBO, enforces texture params, rejects black frames, restores GL state, and disposes cleanly', () => {
    const prevFbo = { tag: 'xr-fbo' };
    const prevProg = { tag: 'three-prog' };
    const prevTex = { tag: 'three-tex' };
    const prevArrBuf = { tag: 'three-vbo' };
    const prevVao = { tag: 'three-vao' };
    const prevPackBuf = { tag: 'three-pbo' };
    const camTex = { tag: 'cam-tex' };

    const boundFbos: unknown[] = [];
    const boundProgs: unknown[] = [];
    const texParams: Array<[number, number]> = [];
    const deleted: string[] = [];
    let waitReturn = 0x911b; // TIMEOUT_EXPIRED
    let readFillValue = 0;

    const fakeGl = {
      VERTEX_SHADER: 0x8b31,
      FRAGMENT_SHADER: 0x8b30,
      COMPILE_STATUS: 0x8b81,
      LINK_STATUS: 0x8b82,
      FRAMEBUFFER: 0x8d40,
      FRAMEBUFFER_BINDING: 0x8ca6,
      FRAMEBUFFER_COMPLETE: 0x8cd5,
      COLOR_ATTACHMENT0: 0x8ce0,
      VIEWPORT: 0x0ba2,
      CURRENT_PROGRAM: 0x8b8d,
      ACTIVE_TEXTURE: 0x84e0,
      TEXTURE0: 0x84c0,
      TEXTURE_2D: 0x0de1,
      TEXTURE_BINDING_2D: 0x8069,
      TEXTURE_MIN_FILTER: 0x2801,
      TEXTURE_MAG_FILTER: 0x2800,
      TEXTURE_WRAP_S: 0x2802,
      TEXTURE_WRAP_T: 0x2803,
      LINEAR: 0x2601,
      CLAMP_TO_EDGE: 0x812f,
      ARRAY_BUFFER: 0x8892,
      ARRAY_BUFFER_BINDING: 0x8894,
      VERTEX_ARRAY_BINDING: 0x85b5,
      PIXEL_PACK_BUFFER: 0x88eb,
      PIXEL_PACK_BUFFER_BINDING: 0x88ed,
      STREAM_READ: 0x88e1,
      BLEND: 0x0be2,
      DEPTH_TEST: 0x0b71,
      CULL_FACE: 0x0b44,
      SCISSOR_TEST: 0x0c11,
      COLOR_WRITEMASK: 0x0c23,
      PACK_ALIGNMENT: 0x0d05,
      RGBA: 0x1908,
      UNSIGNED_BYTE: 0x1401,
      FLOAT: 0x1406,
      STATIC_DRAW: 0x88e4,
      TRIANGLE_STRIP: 0x0005,
      SYNC_GPU_COMMANDS_COMPLETE: 0x9117,
      ALREADY_SIGNALED: 0x911a,
      TIMEOUT_EXPIRED: 0x911b,
      CONDITION_SATISFIED: 0x911c,
      WAIT_FAILED: 0x911d,
      drawingBufferWidth: 1080,
      drawingBufferHeight: 2400,
      isContextLost: () => false,
      createShader: () => ({}),
      shaderSource: () => {},
      compileShader: () => {},
      getShaderParameter: () => true,
      getShaderInfoLog: () => '',
      deleteShader: () => {},
      createProgram: () => ({ tag: 'sampler-prog' }),
      attachShader: () => {},
      linkProgram: () => {},
      getProgramParameter: () => true,
      getAttribLocation: () => 0,
      getUniformLocation: () => ({}),
      createBuffer: () => ({ tag: 'buf' }),
      createVertexArray: () => ({ tag: 'vao' }),
      createTexture: () => ({ tag: 'fbo-tex' }),
      createFramebuffer: () => ({ tag: 'fbo' }),
      bindVertexArray: () => {},
      bindBuffer: () => {},
      bufferData: () => {},
      enableVertexAttribArray: () => {},
      vertexAttribPointer: () => {},
      bindFramebuffer: (_target: number, fbo: unknown) => {
        boundFbos.push(fbo);
      },
      bindTexture: () => {},
      texParameteri: (_target: number, pname: number, param: number) => {
        texParams.push([pname, param]);
      },
      texImage2D: () => {},
      framebufferTexture2D: () => {},
      checkFramebufferStatus: () => 0x8cd5,
      activeTexture: () => {},
      viewport: () => {},
      disable: () => {},
      enable: () => {},
      colorMask: () => {},
      useProgram: (p: unknown) => {
        boundProgs.push(p);
      },
      uniform1i: () => {},
      uniform2f: () => {},
      drawArrays: () => {},
      pixelStorei: () => {},
      readPixels: () => {},
      fenceSync: () => ({ tag: 'sync' }),
      clientWaitSync: () => waitReturn,
      getBufferSubData: (_target: number, _offset: number, dst: Uint8Array) => {
        dst.fill(readFillValue);
      },
      deleteSync: () => deleted.push('sync'),
      deleteBuffer: () => deleted.push('buf'),
      deleteFramebuffer: () => deleted.push('fbo'),
      deleteTexture: () => deleted.push('tex'),
      deleteVertexArray: () => deleted.push('vao'),
      deleteProgram: () => deleted.push('prog'),
      flush: () => {},
      getError: () => 0,
      isEnabled: () => true,
      getParameter: (pname: number) => {
        switch (pname) {
          case 0x8ca6:
            return prevFbo;
          case 0x8b8d:
            return prevProg;
          case 0x84e0:
            return 0x84c0;
          case 0x8069:
            return prevTex;
          case 0x8894:
            return prevArrBuf;
          case 0x85b5:
            return prevVao;
          case 0x88ed:
            return prevPackBuf;
          case 0x0ba2:
            return [0, 0, 1080, 2400];
          case 0x0c23:
            return [true, true, true, true];
          case 0x0d05:
            return 4;
          default:
            return null;
        }
      },
    };

    const origGl2 = globalThis.WebGL2RenderingContext;
    const origDoc = globalThis.document;
    // Let instanceof WebGL2RenderingContext return true for fakeGl in Node test runtime.
    class FakeWebGL2 {
      static [Symbol.hasInstance](inst: unknown) {
        return inst === fakeGl;
      }
    }
    (globalThis as unknown as { WebGL2RenderingContext: unknown }).WebGL2RenderingContext = FakeWebGL2;

    const putImageData = vi.fn();
    (globalThis as unknown as { document: unknown }).document = {
      createElement: () => ({
        width: 0,
        height: 0,
        getContext: () => ({
          createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
          putImageData,
        }),
      }),
    };

    try {
      const resetState = vi.fn();
      const fakeRenderer = {
        getContext: () => fakeGl,
        resetState,
        xr: {
          getBinding: () => ({
            getCameraImage: () => camTex,
          }),
        },
      } as unknown as THREE.WebGLRenderer;

      const sampler = new WebXrCameraSampler(fakeRenderer);
      const fakeSession = {
        renderState: {
          baseLayer: {
            framebufferWidth: 1080,
            framebufferHeight: 2400,
            getViewport: () => ({ x: 0, y: 0, width: 1080, height: 2400 }),
          },
        },
      } as unknown as XRSession;
      const fakeFrame = {
        getViewerPose: () => ({
          views: [{ camera: { width: 1280, height: 720 } }],
        }),
      } as unknown as XRFrame;
      const fakeSpace = {} as XRReferenceSpace;

      // Call 1: kicks async PBO downscale, returns null immediately (zero GPU stall).
      expect(sampler.sample(fakeSession, fakeFrame, fakeSpace, 100, 80)).toBeNull();
      expect(sampler.getDiagnostics().mode).toBe('pbo-async');
      expect(boundFbos[boundFbos.length - 1]).toBe(prevFbo);
      expect(boundProgs[boundProgs.length - 1]).toBe(prevProg);
      // CRITICAL: must NOT call renderer.resetState() (it unbinds XRWebGLLayer.framebuffer!).
      expect(resetState).not.toHaveBeenCalled();
      // Confirm texParameteri was only called on our own fboTex (4 calls), NOT mutated on opaque camTex.
      expect(texParams.length).toBe(4);

      // Call 2: while GPU fence still pending, returns null immediately.
      waitReturn = fakeGl.TIMEOUT_EXPIRED;
      expect(sampler.sample(fakeSession, fakeFrame, fakeSpace, 116, 80)).toBeNull();
      expect(resetState).not.toHaveBeenCalled();

      // Call 3: GPU signals black frame -> rejected (returns null, increments blackFrames).
      waitReturn = fakeGl.CONDITION_SATISFIED;
      readFillValue = 0;
      expect(sampler.sample(fakeSession, fakeFrame, fakeSpace, 132, 80)).toBeNull();
      expect(sampler.getDiagnostics().blackFrames).toBe(1);
      expect(putImageData).not.toHaveBeenCalled();

      // Kick another frame, then signal bright frame -> succeeds with true 1:1 square-pixel portrait canvas (1080/2400 * 320 = 144x320).
      expect(sampler.sample(fakeSession, fakeFrame, fakeSpace, 200, 80)).toBeNull();
      waitReturn = fakeGl.ALREADY_SIGNALED;
      readFillValue = 140;
      const ready = sampler.sample(fakeSession, fakeFrame, fakeSpace, 220, 80);
      expect(ready).not.toBeNull();
      expect(ready!.width).toBe(144);
      expect(ready!.height).toBe(320);
      expect(sampler.getDiagnostics().meanLuma).toBe(140);
      expect(sampler.getDiagnostics().samplesReady).toBe(1);
      expect(putImageData).toHaveBeenCalledTimes(1);

      sampler.dispose();
      expect(deleted).toContain('buf');
      expect(deleted).toContain('fbo');
      expect(deleted).toContain('tex');
      expect(deleted).toContain('vao');
      expect(deleted).toContain('prog');
    } finally {
      (globalThis as unknown as { WebGL2RenderingContext: unknown }).WebGL2RenderingContext = origGl2;
      (globalThis as unknown as { document: unknown }).document = origDoc;
    }
  });
});
