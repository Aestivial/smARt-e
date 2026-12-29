import * as THREE from 'three';

export interface HoloMaterialOptions {
  primaryHex: string;
  secondaryHex: string;
  baseAlpha?: number;
  rimPower?: number;
  scanSpeed?: number;
  glow?: number;
  doubleSide?: boolean;
}

export function createHoloShaderMaterial(opts: HoloMaterialOptions): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uPrimaryColor: { value: new THREE.Color(opts.primaryHex) },
      uSecondaryColor: { value: new THREE.Color(opts.secondaryHex) },
      uBaseAlpha: { value: opts.baseAlpha ?? 0.24 },
      uRimPower: { value: opts.rimPower ?? 2.2 },
      uScanSpeed: { value: opts.scanSpeed ?? 4.0 },
      uGlow: { value: opts.glow ?? 1.15 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      varying vec3 vLocalPos;

      void main() {
        vLocalPos = position;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mvPos.xyz;
        vNormalView = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uPrimaryColor;
      uniform vec3 uSecondaryColor;
      uniform float uBaseAlpha;
      uniform float uRimPower;
      uniform float uScanSpeed;
      uniform float uGlow;

      varying vec3 vNormalView;
      varying vec3 vViewPos;
      varying vec3 vLocalPos;

      void main() {
        vec3 n = normalize(vNormalView);
        vec3 v = normalize(vViewPos);
        float ndotv = abs(dot(n, v));
        float fresnel = pow(max(0.0001, 1.0 - ndotv), max(0.001, uRimPower));

        float scan = 0.78 + 0.22 * sin(vLocalPos.y * 190.0 - uTime * uScanSpeed);
        float flicker = 0.94 + 0.06 * sin(uTime * 11.0 + vLocalPos.x * 13.0);
        vec3 col = mix(uSecondaryColor, uPrimaryColor, clamp(fresnel * 1.15 + 0.25, 0.0, 1.0));
        col *= (0.75 + fresnel * 1.2) * scan * flicker * uGlow;

        float alpha = clamp((uBaseAlpha + fresnel * 0.78) * scan, 0.0, 0.98);
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: opts.doubleSide ? THREE.DoubleSide : THREE.FrontSide,
  });
}

export interface GlassPanelMaterialOptions {
  texture: THREE.CanvasTexture;
  aspect: number;
  primaryHex: string;
  secondaryHex: string;
  glassTintHex: string;
  glassOpacity: number;
  streakStrength: number;
  glow?: number;
}

/**
 * Single-pass frosted optical glass shader matching the Holo B-Pad aesthetic:
 * - Rounded SDF plate with luminous chamfered rim (no harsh square wireframe)
 * - Directional horizontal emitter light streaks & spine glare reacting subtly to viewing angle
 * - Normal-blended translucent smoked glass backing composited beneath crisp UI canvas text
 *   so white tabular numerals stay sharp over sunlit wooden tables and never mis-sort from behind
 * - uReveal (0..1) horizontal filament wipe for boot-up and power-off collapse animations
 * - uFlash (0..1) quick glare sweep for page flick transitions
 */
export function createGlassPanelMaterial(opts: GlassPanelMaterialOptions): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uMap: { value: opts.texture },
      uAspect: { value: opts.aspect },
      uPrimaryColor: { value: new THREE.Color(opts.primaryHex) },
      uSecondaryColor: { value: new THREE.Color(opts.secondaryHex) },
      uGlassTint: { value: new THREE.Color(opts.glassTintHex) },
      uGlassOpacity: { value: opts.glassOpacity },
      uStreakStrength: { value: opts.streakStrength },
      uGlow: { value: opts.glow ?? 1.08 },
      uReveal: { value: 1.0 },
      uFlash: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewPos;

      void main() {
        vUv = uv;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mvPos.xyz;
        vNormalView = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform sampler2D uMap;
      uniform float uAspect;
      uniform vec3 uPrimaryColor;
      uniform vec3 uSecondaryColor;
      uniform vec3 uGlassTint;
      uniform float uGlassOpacity;
      uniform float uStreakStrength;
      uniform float uGlow;
      uniform float uReveal;
      uniform float uFlash;

      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewPos;

      float hash11(float p) {
        p = fract(p * 0.1031);
        p *= p + 33.33;
        p *= p + p;
        return fract(p);
      }

      float roundedBoxSDF(vec2 p, vec2 b, float r) {
        vec2 q = abs(p) - b + vec2(r);
        return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
      }

      void main() {
        // Aspect-corrected centered coordinates for uniform rounded corners.
        vec2 p = (vUv - 0.5) * vec2(uAspect, 1.0);
        vec2 halfSize = vec2(uAspect * 0.5 - 0.014, 0.5 - 0.014);
        float radius = 0.078;
        float sdf = roundedBoxSDF(p, halfSize, radius);

        float shapeMask = 1.0 - smoothstep(-0.004, 0.007, sdf);
        float outerGlow = exp(-max(0.0, sdf) * 78.0) * 0.42;
        if (shapeMask <= 0.002 && outerGlow <= 0.01) discard;

        // Horizontal filament boot/shutdown wipe (left emitter edge -> right).
        float rowFine = floor(vUv.y * 135.0);
        float rowCoarse = floor(vUv.y * 28.0);
        float lag = hash11(rowFine) * 0.18 + hash11(rowCoarse + 7.1) * 0.12;
        float revealSpan = uReveal * 1.32 - lag;
        float revealMask = smoothstep(vUv.x - 0.055, vUv.x + 0.012, revealSpan);
        float waveDist = abs(vUv.x - revealSpan);
        float wavefront = exp(-waveDist * 30.0) * smoothstep(0.01, 0.18, uReveal) * smoothstep(0.99, 0.80, uReveal);
        float finalReveal = clamp(revealMask, 0.0, 1.0);
        if (finalReveal <= 0.005 && wavefront <= 0.02) discard;

        // View-dependent Fresnel sheen and subtle tilt shimmer (avoid pow(0.0, y) on mobile GLSL ES).
        vec3 n = normalize(vNormalView);
        vec3 v = normalize(vViewPos);
        float ndotv = clamp(abs(dot(n, v)), 0.0, 1.0);
        float fresnel = pow(max(0.0001, 1.0 - ndotv), 2.1);

        // Anisotropic horizontal brushed emitter streaks radiating from left edge.
        float streakCoordA = vUv.y * 175.0 + sin(vUv.x * 3.0 + uTime * 0.15) * 0.35;
        float streakCoordB = vUv.y * 58.0 - vUv.x * 4.0;
        float streakWave = max(0.0001, 0.5 + 0.5 * sin(streakCoordA * 6.28318 + hash11(floor(vUv.y * 90.0)) * 6.28));
        float streakA = pow(streakWave, 5.0);
        float streakB = 0.5 + 0.5 * sin(streakCoordB * 6.28318);
        float emitterFalloff = exp(-vUv.x * 4.0);
        float tiltOffset = clamp(n.x * 0.35 + 0.42, 0.1, 0.9);
        float dTilt = vUv.x - tiltOffset;
        float sheenBand = exp(-(dTilt * dTilt) * 14.0) * 0.24;
        float brushedStreaks = (streakA * 0.38 + streakB * 0.08) * (0.25 + emitterFalloff * 0.95) * uStreakStrength;

        // Subtle crisp corner/bevel rim light inside the rounded SDF border.
        float dRim = sdf + 0.006;
        float rimLine = exp(-(dRim * dRim) * 18000.0);
        float innerBevel = exp(-max(0.0, -sdf) * 28.0) * 0.32;
        float spineGlow = exp(-vUv.x * 16.0) * 0.55;

        // Subtle flick glare sweep across the sheet.
        float dFlash = vUv.x - (1.0 - uFlash);
        float flashBand = uFlash * (0.35 + 0.65 * exp(-(dFlash * dFlash) * 18.0));

        // Subtle scan micro-texture.
        float microScan = 0.96 + 0.04 * sin(vUv.y * 280.0 - uTime * 2.2);

        // Build smoked translucent glass color (NormalBlending keeps white text sharp over bright wood).
        vec3 glassCol = uGlassTint * (0.85 + fresnel * 0.45);
        glassCol += uPrimaryColor * (
          rimLine * 0.85 +
          innerBevel * 0.42 +
          spineGlow * 0.58 +
          brushedStreaks * 0.52 +
          sheenBand * 0.48 +
          fresnel * 0.36
        ) * uGlow;
        glassCol += vec3(0.95, 0.98, 1.0) * (
          brushedStreaks * 0.28 +
          spineGlow * 0.26 +
          flashBand * 0.85 +
          wavefront * 1.45
        );
        // Tiny warm amber specular glint on emitter edge.
        glassCol += uSecondaryColor * (outerGlow * 0.08 + wavefront * 0.35);
        glassCol *= microScan;

        float glassAlpha = clamp(
          (uGlassOpacity + fresnel * 0.24 + brushedStreaks * 0.26 + rimLine * 0.55 + spineGlow * 0.32 + flashBand * 0.45) * shapeMask,
          0.0,
          0.95
        );

        // Read UI canvas cleanly (mirror UVs gently when viewed from behind so notes/clocks remain readable 360).
        vec2 uiUv = gl_FrontFacing ? vUv : vec2(1.0 - vUv.x, vUv.y);
        vec4 uiSample = texture2D(uMap, clamp(uiUv, 0.0, 1.0));
        float backDim = gl_FrontFacing ? 1.0 : 0.72;
        float uiAlpha = uiSample.a * shapeMask * backDim;

        vec3 outRgb = mix(glassCol, uiSample.rgb * (1.0 + flashBand * 0.35), clamp(uiAlpha * 1.08, 0.0, 1.0));
        outRgb += uPrimaryColor * outerGlow * 0.75 * (1.0 - shapeMask);
        outRgb += vec3(0.9, 0.97, 1.0) * wavefront * 0.85;

        float outAlpha = clamp(max(glassAlpha, uiAlpha) + outerGlow * (1.0 - shapeMask) + wavefront * 0.65, 0.0, 0.98);
        outAlpha *= clamp(finalReveal + wavefront * 0.8, 0.0, 1.0);

        gl_FragColor = vec4(outRgb, outAlpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    side: THREE.DoubleSide,
  });
}

export function createBeamConeMaterial(primaryHex: string, secondaryHex: string): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uPrimaryColor: { value: new THREE.Color(primaryHex) },
      uSecondaryColor: { value: new THREE.Color(secondaryHex) },
      uGlow: { value: 1.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewPos;

      void main() {
        vUv = uv;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mvPos.xyz;
        vNormalView = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uPrimaryColor;
      uniform vec3 uSecondaryColor;
      uniform float uGlow;

      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewPos;

      void main() {
        float verticalFade = pow(max(0.0001, 1.0 - vUv.y), 1.35) * smoothstep(0.0, 0.08, vUv.y);
        float edge = pow(max(0.0001, abs(dot(normalize(vNormalView), normalize(vViewPos)))), 0.7);
        float rays = 0.62 + 0.38 * sin(vUv.x * 62.8318 + uTime * 0.7) * sin(vUv.y * 24.0 - uTime * 2.8);
        float scan = 0.75 + 0.25 * sin(vUv.y * 90.0 - uTime * 5.0);

        vec3 col = mix(uPrimaryColor, uSecondaryColor, vUv.y * 0.45) * rays * scan * uGlow;
        float alpha = verticalFade * edge * 0.32 * rays;
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}

export function createRadarGridMaterial(primaryHex: string, secondaryHex: string): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uPrimaryColor: { value: new THREE.Color(primaryHex) },
      uSecondaryColor: { value: new THREE.Color(secondaryHex) },
      uOpacity: { value: 0.42 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uPrimaryColor;
      uniform vec3 uSecondaryColor;
      uniform float uOpacity;
      varying vec2 vUv;

      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float dist = length(p);
        float edgeFade = smoothstep(1.02, 0.52, dist);

        vec2 gridCoord = p * 12.0;
        vec2 gLine = abs(fract(gridCoord - 0.5) - 0.5) / max(vec2(0.001), fwidth(gridCoord));
        float fineGrid = 1.0 - min(min(gLine.x, gLine.y), 1.0);

        float ringFreq = dist * 7.0;
        float ringLine = abs(fract(ringFreq - 0.5) - 0.5) / max(0.001, fwidth(ringFreq));
        float rings = (1.0 - min(ringLine, 1.0)) * 1.35;

        float axisX = 1.0 - smoothstep(0.0, 0.012, abs(p.y));
        float axisY = 1.0 - smoothstep(0.0, 0.012, abs(p.x));
        float axes = max(axisX, axisY) * 0.7;

        float angle = atan(p.y, p.x);
        float sweepAngle = mod(-uTime * 0.9, 6.2831853) - 3.1415926;
        float delta = mod(angle - sweepAngle + 9.4247779, 6.2831853);
        float sweep = exp(-delta * 3.8) * smoothstep(0.08, 0.16, dist) * 0.55;

        float pulseR = fract(uTime * 0.28);
        float pulse = exp(-abs(dist - pulseR) * 32.0) * 0.65;

        float intensity = (fineGrid * 0.28 + rings * 0.7 + axes * 0.45 + sweep + pulse) * edgeFade;
        vec3 col = mix(uPrimaryColor, uSecondaryColor, clamp(pulse * 1.2 + rings * 0.25, 0.0, 1.0));
        gl_FragColor = vec4(col * 1.15, clamp(intensity * uOpacity * 1.65, 0.0, 0.92));
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}
