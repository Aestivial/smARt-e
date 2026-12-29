import * as THREE from 'three';

const N = 26;
export function createRibbon() {
  const geometry = new THREE.BufferGeometry();
  const points = new Float32Array(N * 6);
  const position = new THREE.BufferAttribute(points, 3).setUsage(THREE.DynamicDrawUsage);
  const uv = [],
    indices = [];
  for (let i = 0; i < N; i++) {
    uv.push(i / (N - 1), 0, i / (N - 1), 1);
    const j = i * 2;
    if (i) indices.push(j - 2, j - 1, j, j, j - 1, j + 1);
  }
  geometry.setAttribute('position', position);
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(indices);
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    forceSinglePass: true,
    blending: THREE.AdditiveBlending,
    uniforms: { opacity: { value: 0 } },
    vertexShader: `varying vec2 q;
      void main(){q=uv;vec4 p=modelViewMatrix*vec4(position,1.);
        p.y+=(uv.y-.5)*.008*(1.-uv.x);gl_Position=projectionMatrix*p;}`,
    fragmentShader: `varying vec2 q;uniform float opacity;
      void main(){
        float line=1.-abs(q.y*2.-1.);
        vec3 ink=mix(vec3(.18,.83,1.),vec3(1.,.65,.16),q.x);
        gl_FragColor=vec4(ink+line*line*.35,line*(1.-q.x)*opacity);
      }`,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.raycast = () => {};
  let count = 0,
    age = 0;
  return {
    mesh,
    update(dt: number, x: number, y: number, z: number, interval: number, opacity: number) {
      age += dt;
      material.uniforms.opacity.value = opacity;
      if (!opacity) {
        count = 0;
        mesh.visible = false;
        return;
      }
      if (age >= interval || !count) {
        age %= interval;
        points.copyWithin(6, 0, -6);
        count = Math.min(N, count + 1);
        geometry.setDrawRange(0, (count - 1) * 6);
      } else return;
      mesh.visible = count >= 2;
      points[0] = points[3] = x;
      points[1] = points[4] = y;
      points[2] = points[5] = z;
      position.needsUpdate = true;
    },
    dispose() {
      mesh.removeFromParent();
      geometry.dispose();
      material.dispose();
    },
  };
}
