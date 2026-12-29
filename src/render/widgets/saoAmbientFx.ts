import * as THREE from 'three';

/** One shared eight-face cut. The narrow cuts read as glints at grazing angles. */
export class SaoAmbientFx {
  readonly mesh = new THREE.InstancedMesh(
    new THREE.OctahedronGeometry(1),
    new THREE.MeshBasicMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexColors: true,
    }),
    48,
  );
  private readonly transform = new THREE.Object3D();
  private pull = 0;
  constructor() {
    const { mesh } = this;
    mesh.raycast = () => {};
    mesh.frustumCulled = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const tint = new THREE.Color();
    for (let i = 0; i < 48; i++)
      mesh.setColorAt(i, tint.set(i % 5 === 0 ? 0xffcf65 : i % 3 ? 0x83eaff : 0xfffbed));
    const pos = mesh.geometry.getAttribute('position');
    const facets = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++)
      facets.fill([1, 0.42, 0.8, 0.58][Math.floor(i / 3) % 4], 3 * i, 3 * i + 3);
    mesh.geometry.setAttribute('color', new THREE.BufferAttribute(facets, 3));
  }
  update(dt: number, t: number, collapsed: boolean, sao: boolean, alpha: number, count: number) {
    const mesh = this.mesh,
      obj = this.transform;
    mesh.visible = alpha > 0.01 && count > 0;
    if (!mesh.visible) return;
    mesh.count = Math.min(48, Math.floor(count));
    const diff = Number(collapsed) - this.pull;
    this.pull += diff * (1 - Math.exp(-dt * 5));
    mesh.material.opacity = alpha * (sao ? 0.82 : 0.23);
    for (let i = 0; i < mesh.count; i++) {
      const h = (i * 0.618034 + t * (0.12 + 0.017 * (i % 5))) % 1;
      const a = i * 2.39996 + t * 0.45 + h * 1.7 + this.pull * 2;
      const r = (0.085 + (i % 11) * 0.013) * (1 - 0.61 * this.pull);
      const size = (0.0025 + 0.0007 * (i % 4)) * Math.sin(h * Math.PI) * (1 + Math.abs(diff));
      obj.position.set(Math.sin(a) * r, (h - 0.5) * 0.32, Math.cos(a) * r);
      obj.rotation.set(0.22 * Math.sin(a), a * 2, 0.26 * Math.cos(a));
      obj.scale.set(size * (i % 3 ? 0.65 : 0.27), size * (i % 3 ? 1.65 : 2.9), size * 0.62);
      obj.updateMatrix();
      mesh.setMatrixAt(i, obj.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  }
  dispose() {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.mesh.dispose();
  }
}

/** Reparent the pulse to inherit the selected card's orientation and flight. */
export class CrystalPulse {
  private age = 1;
  private readonly mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: { life: { value: 1 } },
      vertexShader: `varying vec2 p;
        void main(){ p=uv*2.-1.;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
      fragmentShader: `varying vec2 p;uniform float life;
        void main(){
          float d=abs(p.x)+abs(p.y);
          float w=max(.004,fwidth(d));
          float cut=1.-smoothstep(0.,w*1.2,abs(d-.94));
          float arc=1.-smoothstep(0.,w,abs(length(p)-.66));
          float rays=1.-smoothstep(.0,.08,min(abs(p.x),abs(p.y)));
          gl_FragColor=vec4(mix(vec3(.32,.83,1.),vec3(1.,.77,.27),cut),
            (1.-life)*(cut+.6*arc+rays*smoothstep(.76,.93,d)));
        }`,
    }),
  );
  constructor() {
    this.mesh.material.forceSinglePass = true;
    this.mesh.raycast = () => {};
    this.mesh.position.z = 0.006;
    this.mesh.renderOrder = 6;
  }
  prepare(parent: THREE.Object3D) {
    this.mesh.visible = false;
    parent.add(this.mesh);
  }
  play(parent: THREE.Object3D) {
    this.age = 0;
    this.mesh.visible = true;
    parent.add(this.mesh);
    this.step(0);
  }
  step(dt: number) {
    if (this.age >= 1) return;
    this.age = Math.min(1, this.age + dt / 0.46);
    this.mesh.scale.setScalar(0.04 + 0.33 * this.age * (2 - this.age));
    this.mesh.material.uniforms.life.value = this.age;
    if (this.age >= 1) this.mesh.removeFromParent();
  }
  dispose() {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
