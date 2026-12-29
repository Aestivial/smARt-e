import * as THREE from 'three';

let glowUsers = 0;
let cachedGlowTex: THREE.CanvasTexture | null = null;

/**
 * Generates and caches a single 128x128 radial halo texture used for lightweight fake bloom.
 */
export function getRadialGlowTexture(): THREE.CanvasTexture {
  if (cachedGlowTex) return cachedGlowTex;
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const half = size * 0.5;
    const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
    grad.addColorStop(0.0, 'rgba(255,255,255,1.0)');
    grad.addColorStop(0.18, 'rgba(255,255,255,0.82)');
    grad.addColorStop(0.45, 'rgba(255,255,255,0.22)');
    grad.addColorStop(1.0, 'rgba(255,255,255,0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  cachedGlowTex = tex;
  return tex;
}

export function createGlowSprite(colorHex: string, scale: number, opacity = 0.65): THREE.Sprite {
  const mat = new THREE.SpriteMaterial({
    map: getRadialGlowTexture(),
    color: new THREE.Color(colorHex),
    transparent: true,
    opacity,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  glowUsers++;
  const release = () => {
    mat.removeEventListener('dispose', release);
    if (--glowUsers === 0) {
      cachedGlowTex?.dispose();
      cachedGlowTex = null;
    }
  };
  mat.addEventListener('dispose', release);
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(scale, scale, 1);
  return sprite;
}
