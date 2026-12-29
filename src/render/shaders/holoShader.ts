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
        float fresnel = pow(max(0.0, 1.0 - ndotv), uRimPower);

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
        float verticalFade = pow(max(0.0, 1.0 - vUv.y), 1.35) * smoothstep(0.0, 0.08, vUv.y);
        float edge = pow(max(0.0, abs(dot(normalize(vNormalView), normalize(vViewPos)))), 0.7);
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
        vec2 p = (vUv - 0.5) * 2.0; // [-1..1]
        float dist = length(p);
        float edgeFade = smoothstep(1.02, 0.52, dist);

        // Fine square grid
        vec2 gridCoord = p * 12.0;
        vec2 gLine = abs(fract(gridCoord - 0.5) - 0.5) / fwidth(gridCoord);
        float fineGrid = 1.0 - min(min(gLine.x, gLine.y), 1.0);

        // Concentric distance rings
        float ringFreq = dist * 7.0;
        float ringLine = abs(fract(ringFreq - 0.5) - 0.5) / fwidth(ringFreq);
        float rings = (1.0 - min(ringLine, 1.0)) * 1.35;

        // Crosshair axes
        float axisX = 1.0 - smoothstep(0.0, 0.012, abs(p.y));
        float axisY = 1.0 - smoothstep(0.0, 0.012, abs(p.x));
        float axes = max(axisX, axisY) * 0.7;

        // Rotating radar sweep sector
        float angle = atan(p.y, p.x);
        float sweepAngle = mod(-uTime * 0.9, 6.2831853) - 3.1415926;
        float delta = mod(angle - sweepAngle + 9.4247779, 6.2831853);
        float sweep = exp(-delta * 3.8) * smoothstep(0.08, 0.16, dist) * 0.55;

        // Expanding pulse wave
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
