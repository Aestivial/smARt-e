import * as THREE from 'three';
import type { VRM } from '@pixiv/three-vrm';

export type YuiEmotion = 'curious' | 'celebrate' | 'sleepy' | 'wave';

export class MicroPoses {
  curiousTilt = 0;
  celebrateHop = 0;
  sleepyIdle = 0;
  greeting = 0;
  private idle = 0;
  private tilt = 2;
  private hop = 2;
  trigger(key: YuiEmotion) {
    this.idle = key === 'sleepy' ? 31 : 0;
    if (key === 'curious') this.tilt = 0;
    if (key === 'celebrate') this.hop = 0;
    if (key === 'wave') this.greeting = 1;
  }
  update(dt: number, powered: boolean) {
    const step = Number.isFinite(dt) ? THREE.MathUtils.clamp(dt, 0, 0.1) : 0;
    this.idle += step;
    this.tilt += step;
    this.hop += step;
    this.greeting = Math.max(0, this.greeting - step * 0.85);
    this.curiousTilt = this.tilt < 1.18 ? Math.sin((Math.PI * this.tilt) / 1.18) ** 2 : 0;
    this.celebrateHop = this.hop < 0.76 ? Math.sin((Math.PI * this.hop) / 0.76) ** 2 : 0;
    this.sleepyIdle += (Number(!powered || this.idle > 30) - this.sleepyIdle) * (1 - Math.exp(-step * 3));
  }
}

// A single mirrored pair with four cut-glass lobes, a fine vein and a gold tip.
function wings() {
  const geo = new THREE.PlaneGeometry(1, 1, 1, 1);
  const mat = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    transparent: true,
    forceSinglePass: true,
    depthWrite: false,
    vertexShader: `varying vec2 q; varying float tilt;
      void main(){
        q=uv;tilt=abs(normalize(normalMatrix*normal).z);
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader: `varying vec2 q;varying float tilt;
      void main(){
        float x=q.x;
        float y=q.y-.38;
        float curve=sin(x*3.14159);
        float upper=abs(y-.59*x)-.17*curve;
        float lower=abs(y+.35*x)-.12*sin(x*4.553);
        float d=min(upper,lower);
        float width=max(.002,fwidth(d));
        if(d>width)discard;
        float rim=smoothstep(-width*1.6,0.,d);
        float vein=1.-smoothstep(0.,width,abs(d+.09*curve));
        float spine=1.-smoothstep(0.,width,abs(y-.59*x-.025*curve));
        float sparks=1.-smoothstep(.0,width,abs(d+.032*curve));
        vein+=.65*spine+.32*sparks;
        vec3 opal=mix(vec3(.18,.81,1.),vec3(.92,.65,1.),.5+.5*sin(7.*x+tilt*5.));
        vec3 color=mix(opal,vec3(1.,.87,.5),smoothstep(.58,1.,x));
        gl_FragColor=vec4(color+.33*rim,(.24+.2*(1.-tilt)+.43*rim+.23*vein)*(1.-smoothstep(0.,width,d)));
      }`,
  });
  geo.translate(0.5, 0.12, 0);
  const root = new THREE.Group();
  for (const sign of [-1, 1]) {
    const wing = new THREE.Mesh(geo, mat);
    wing.scale.set(sign * 0.61, 0.69, 1);
    wing.raycast = () => {};
    root.add(wing);
  }
  return {
    root,
    dispose() {
      root.removeFromParent();
      geo.dispose();
      mat.dispose();
    },
  };
}

export class FairyRig {
  private readonly pair = wings();
  private readonly rotation = new THREE.Quaternion();
  private readonly euler = new THREE.Euler();
  private readonly layers;
  private phase = 0;
  private readonly reduced =
    typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)');
  constructor(vrm: Pick<VRM, 'humanoid'>) {
    const get = vrm.humanoid.getNormalizedBoneNode.bind(vrm.humanoid);
    const chest = get('upperChest') ?? get('chest');
    this.layers = [
      get('head'),
      get('leftShoulder'),
      get('rightShoulder'),
      get('leftUpperArm'),
      get('rightUpperArm'),
      chest,
    ].map((node) => ({ node, base: node?.quaternion.clone() }));
    const size = Math.max(0.1, Math.abs(get('hips')?.position.y ?? 0.85) / 0.85);
    this.pair.root.position.set(0, 0.035 * size, -0.115 * size);
    this.pair.root.scale.setScalar(size);
    chest?.add(this.pair.root);
  }
  /** Restore the exact pre-offset pose before the mixer, including untracked bones. */
  restore() {
    for (const layer of this.layers) if (layer.node && layer.base) layer.node.quaternion.copy(layer.base);
  }
  apply(p: MicroPoses, dt: number, t: number, enabled: boolean) {
    const quiet = this.reduced && this.reduced.matches;
    const sleep = quiet ? 0 : p.sleepyIdle,
      tilt = quiet ? 0 : p.curiousTilt;
    for (let i = 0; i < this.layers.length; i++) {
      const { node, base } = this.layers[i];
      if (!node || !base) continue;
      base.copy(node.quaternion);
      const sign = i % 2 ? 1 : -1;
      const x = i === 0 ? 0.12 * sleep : i === 5 ? 0.027 * sleep * Math.sin(2 * t) : 0;
      const z =
        i === 0
          ? 0.21 * tilt
          : i < 3
            ? sign * 0.085 * tilt
            : i < 5 && !quiet
              ? sign * 0.49 * p.celebrateHop
              : 0;
      if (x || z) node.quaternion.multiply(this.rotation.setFromEuler(this.euler.set(x, 0, z))).normalize();
    }
    if (!this.reduced || !this.reduced.matches) this.phase += dt * (13 + 16 * p.greeting - 9 * sleep);
    this.pair.root.visible = enabled;
    for (let i = 0; i < 2; i++) {
      const sign = i === 0 ? -1 : 1;
      this.pair.root.children[i].rotation.set(
        0,
        sign * (0.43 + 0.31 * Math.sin(this.phase)),
        -sign * 0.48 * sleep,
      );
    }
  }
  dispose() {
    this.pair.dispose();
  }
}
