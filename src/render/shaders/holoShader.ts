import * as THREE from 'three';

// Shared angular cuts. A uniform fast path skips the cell hash on settled surfaces.
const crystalCut = /* glsl */ `
  uniform float uDissolve;
  vec2 cutMask(vec2 point, float progress) {
    if(progress>=1.) return vec2(1.,0.);
    if(progress<=0.) return vec2(0.);
    vec2 lattice=mat2(.8,.6,-.6,.8)*point*13.;
    vec2 tile=floor(lattice), f=fract(lattice);
    float facet=step(f.x,f.y);
    vec3 h=fract(vec3(tile,facet)*vec3(.1031,.11369,.13787));
    h+=dot(h,h.yzx+19.19);
    float jitter=fract((h.x+h.y)*h.z);
    float edge=min(abs(f.x-f.y),min(min(f.x,f.y),min(1.-f.x,1.-f.y)));
    float phase=progress*1.18-.08-.54*jitter-.48*clamp(point.x+.5,0.,1.);
    float glow=(1.-smoothstep(.0,.14,abs(phase)))*(1.-smoothstep(.01,.09,edge));
    return vec2(smoothstep(-.03,.03,phase),glow);
  }
`;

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
      uDissolve: { value: 0 },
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
      ${crystalCut}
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
        float ndotv = clamp(abs(dot(n, v)), 0.0, 1.0);
        float fresnel = pow(max(0.0001, 1.0 - ndotv), max(0.001, uRimPower));

        float scan = 0.80 + 0.20 * sin(vLocalPos.y * 190.0 - uTime * uScanSpeed);
        float flicker = 0.95 + 0.05 * sin(uTime * 11.0 + vLocalPos.x * 13.0);
        vec3 col = mix(uSecondaryColor, uPrimaryColor, clamp(fresnel * 1.15 + 0.25, 0.0, 1.0));
        col *= (0.76 + fresnel * 1.18) * scan * flicker * uGlow;

        float alpha = clamp((uBaseAlpha + fresnel * 0.76) * scan, 0.0, 0.98);
        vec2 cut=cutMask(vLocalPos.xy*4.,1.-uDissolve);
        gl_FragColor=vec4(col+cut.y*vec3(1.,.84,.54),min(1.,alpha*cut.x+cut.y));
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
 * Single-pass frosted optical glass shader:
 * - Sleek rounded SDF plate with crisp double-hairline specular bevel and restrained outer halo
 * - Subtle directional emitter streaks and corner chromatic sheen reacting to view angle
 * - Normal-blended dark smoked optical glass keeping UI typography razor sharp on bright tables
 * - uReveal (0..1) horizontal filament wipe for boot-up / power-off collapse animations
 * - uFlash (0..1) quick glare sweep for deck flicks, taps, and theme pulses
 */
export function createGlassPanelMaterial(opts: GlassPanelMaterialOptions): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uDissolve: { value: 0 },
      uMap: { value: opts.texture },
      uAspect: { value: opts.aspect },
      uPrimaryColor: { value: new THREE.Color(opts.primaryHex) },
      uSecondaryColor: { value: new THREE.Color(opts.secondaryHex) },
      uGlassTint: { value: new THREE.Color(opts.glassTintHex) },
      uGlassOpacity: { value: opts.glassOpacity },
      uStreakStrength: { value: opts.streakStrength },
      uGlow: { value: opts.glow ?? 1.04 },
      uReveal: { value: 1.0 },
      uSelected: { value: 0 },
      uPearl: { value: 0 },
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
      ${crystalCut}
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
      uniform float uSelected;
      uniform float uPearl;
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
        // Aspect-corrected centered coordinates for uniform sleek corners.
        vec2 p = (vUv - 0.5) * vec2(uAspect, 1.0);
        vec2 halfSize = vec2(uAspect * 0.5 - 0.014, 0.5 - 0.014);
        float radius = 0.064;
        float sdf = roundedBoxSDF(p, halfSize, radius);

        float shapeMask = 1.0 - smoothstep(-0.0035, 0.0055, sdf);
        float outerGlow = exp(-max(0.0, sdf) * 96.0) * 0.34;
        if (shapeMask <= 0.002 && outerGlow <= 0.008) discard;

        // Horizontal filament boot/shutdown wipe (left emitter edge -> right).
        float px=max(fwidth(sdf),.0001);
        vec2 cut=cutMask(p,min(uReveal,1.-uDissolve));
        float finalReveal=cut.x, wavefront=cut.y;
        if(finalReveal+wavefront<.001) discard;

        // View-dependent Fresnel sheen (strictly clamped above 0 to prevent NaN in GLSL ES pow()).
        vec3 n = normalize(vNormalView);
        vec3 v = normalize(vViewPos);
        float ndotv = clamp(abs(dot(n, v)), 0.0, 1.0);
        float fresnel = pow(max(0.0001, 1.0 - ndotv), 2.2);

        // Restrained anisotropic brushed emitter streaks radiating cleanly from the left spine.
        float streakCoordA = vUv.y * 185.0 + sin(vUv.x * 3.0 + uTime * 0.14) * 0.32;
        float streakCoordB = vUv.y * 62.0 - vUv.x * 3.5;
        float streakWave = max(0.0001, 0.5 + 0.5 * sin(streakCoordA * 6.28318 + hash11(floor(vUv.y * 92.0)) * 6.28));
        float streakA = pow(max(.0001,streakWave), 5.5);
        float streakB = 0.5 + 0.5 * sin(streakCoordB * 6.28318);
        float emitterFalloff = exp(-vUv.x * 4.4);
        float tiltOffset = clamp((n.x-v.x) * 0.55 + 0.50, 0.1, 0.9);
        float dTilt = vUv.x - tiltOffset;
        float sheenBand = exp(-(dTilt * dTilt) * 16.0) * 0.18;
        float brushedStreaks = (streakA * 0.26 + streakB * 0.05) * (0.20 + emitterFalloff * 0.88) * uStreakStrength;

        // Crisp double-hairline optical glass bevel (primary edge + subtle inset chamfer).
        float edgePx=-sdf/px;
        float rimLine=1.-smoothstep(.12,.92,abs(edgePx-.48));
        float innerHairline=(1.-smoothstep(.0,.53,abs(edgePx-1.55)))*(.22+.46*fresnel);
        float dispersion=(1.-smoothstep(.2,1.,abs(edgePx-1.)))*(edgePx-1.);
        float innerBevel = exp(-max(0.0, -sdf) * 34.0) * 0.28;
        float spineGlow = exp(-vUv.x * 18.0) * 0.42;

        // Subtle diagonal optical edge color shift (accentuates cyberpunk magenta/cyan & B-Pad amber).
        float diagGrad = smoothstep(0.15, 0.95, vUv.x * 0.65 + (1.0 - vUv.y) * 0.55);
        vec3 rimColor = mix(uPrimaryColor, uSecondaryColor, diagGrad * 0.42);

        rimColor=mix(rimColor,vec3(.91,.965,1.),uPearl*.85);
        rimColor=mix(rimColor,vec3(1.,.69,.22),uSelected);
        rimColor+=vec3(.31,.03,-.29)*dispersion*(.7+fresnel);

        // Quick glare sweep across the sheet.
        float dFlash = vUv.x - (1.0 - uFlash);
        float flashBand = uFlash * (0.28 + 0.72 * exp(-(dFlash * dFlash) * 20.0));

        // Ultra-fine scan micro-texture.
        float microScan = 0.97 + 0.03 * sin(vUv.y * 300.0 - uTime * 2.0);

        // Build crisp dark smoked optical glass beneath sharp typography.
        vec3 glassCol = uGlassTint * (0.90 + fresnel * 0.36);
        glassCol += rimColor * (rimLine * 0.92 + innerHairline * 0.65);
        glassCol += uPrimaryColor * (
          innerBevel * 0.36 +
          spineGlow * 0.50 +
          brushedStreaks * 0.46 +
          sheenBand * 0.42 +
          fresnel * 0.28
        ) * uGlow;
        glassCol += vec3(0.95, 0.98, 1.0) * (
          brushedStreaks * 0.20 +
          spineGlow * 0.22 +
          flashBand * 0.75 +
          wavefront * 1.35
        );
        glassCol += uSecondaryColor * (outerGlow * 0.10 + wavefront * 0.32);
        float grain=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.00584))))-.5;
        glassCol=glassCol*microScan+grain*.022;
        glassCol+=vec3(.93,.98,1.)*sheenBand*smoothstep(.78,.99,vUv.y)*2.4;
        glassCol+=rimColor*innerHairline*(.4+fresnel);

        float glassAlpha = clamp(
          (min(.93,uGlassOpacity+.075) + fresnel * 0.20 + brushedStreaks * 0.18 + rimLine * 0.58 + innerHairline * 0.22 + spineGlow * 0.28 + flashBand * 0.40) * shapeMask,
          0.0,
          0.95
        );

        // Mirror UVs gently on rear face so cards stay legible 360°.
        vec2 uiUv = gl_FrontFacing ? vUv : vec2(1.0 - vUv.x, vUv.y);
        vec4 uiSample = texture2D(uMap, clamp(uiUv, 0.0, 1.0));
        float backDim = gl_FrontFacing ? 1.0 : 0.74;
        float uiAlpha = uiSample.a * shapeMask * backDim;

        vec3 outRgb = mix(glassCol, uiSample.rgb * (1.0 + flashBand * 0.32), clamp(uiAlpha * 1.12, 0.0, 1.0));
        outRgb += rimColor * outerGlow * 0.72 * (1.0 - shapeMask);
        outRgb += vec3(0.92, 0.98, 1.0) * wavefront * 0.80;

        float outAlpha = clamp(max(glassAlpha, uiAlpha) + outerGlow * (1.0 - shapeMask) + wavefront * 0.62, 0.0, 0.98);
        outAlpha *= clamp(finalReveal + wavefront * 0.8, 0.0, 1.0);

        gl_FragColor = vec4(outRgb, outAlpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    forceSinglePass: true,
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
        float ndotv = clamp(abs(dot(normalize(vNormalView), normalize(vViewPos))), 0.0, 1.0);
        float edge = pow(max(0.0001, ndotv), 0.7);
        float rays = 0.64 + 0.36 * sin(vUv.x * 62.8318 + uTime * 0.7) * sin(vUv.y * 24.0 - uTime * 2.8);
        float scan = 0.78 + 0.22 * sin(vUv.y * 90.0 - uTime * 5.0);

        vec3 col = mix(uPrimaryColor, uSecondaryColor, vUv.y * 0.45) * rays * scan * uGlow;
        float alpha = verticalFade * edge * 0.30 * rays;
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
      uOpacity: { value: 0.38 },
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
        float edgeFade = 1.0 - smoothstep(0.50, 1.02, dist);

        vec2 gridCoord = p * 12.0;
        vec2 gLine = abs(fract(gridCoord - 0.5) - 0.5) / max(vec2(0.001), fwidth(gridCoord));
        float fineGrid = 1.0 - min(min(gLine.x, gLine.y), 1.0);

        float ringFreq = dist * 7.0;
        float ringLine = abs(fract(ringFreq - 0.5) - 0.5) / max(0.001, fwidth(ringFreq));
        float rings = (1.0 - min(ringLine, 1.0)) * 1.25;

        float axisX = 1.0 - smoothstep(0.0, 0.009, abs(p.y));
        float axisY = 1.0 - smoothstep(0.0, 0.009, abs(p.x));
        float axes = max(axisX, axisY) * 0.65;

        float angle = atan(p.y, p.x);
        float sweepAngle = mod(-uTime * 0.85, 6.2831853) - 3.1415926;
        float delta = mod(angle - sweepAngle + 9.4247779, 6.2831853);
        float sweep = exp(-delta * 4.2) * smoothstep(0.08, 0.16, dist) * 0.48;

        float pulseR = fract(uTime * 0.26);
        float pulse = exp(-abs(dist - pulseR) * 36.0) * 0.58;

        float intensity = (fineGrid * 0.24 + rings * 0.68 + axes * 0.40 + sweep + pulse) * edgeFade;
        vec3 col = mix(uPrimaryColor, uSecondaryColor, clamp(pulse * 1.2 + rings * 0.22, 0.0, 1.0));
        gl_FragColor = vec4(col * 1.12, clamp(intensity * uOpacity * 1.6, 0.0, 0.90));
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}

/**
 * Crisp thin expanding annular shockwave shader used for theme switches and orb pulses.
 */
export function createShockwaveMaterial(primaryHex: string, secondaryHex: string): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uPrimaryColor: { value: new THREE.Color(primaryHex) },
      uSecondaryColor: { value: new THREE.Color(secondaryHex) },
      uOpacity: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uPrimaryColor;
      uniform vec3 uSecondaryColor;
      uniform float uOpacity;
      varying vec2 vUv;

      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p);
        float outerEdge = 1.0 - smoothstep(0.97, 1.0, r);
        float band = exp(-pow(max(0.0001, abs(r - 0.94) * 24.0), 1.6));
        float innerTrail = smoothstep(0.68, 0.94, r) * (1.0 - smoothstep(0.94, 1.0, r)) * 0.28;
        float intensity = (band + innerTrail) * outerEdge;
        if (intensity <= 0.004) discard;
        vec3 col = mix(uSecondaryColor, uPrimaryColor, clamp((r - 0.72) * 3.6, 0.0, 1.0));
        gl_FragColor = vec4(col * 1.3, clamp(intensity * uOpacity, 0.0, 0.95));
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}
