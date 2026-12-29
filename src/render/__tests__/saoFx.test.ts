import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { QualityGovernor } from '../qualityGovernor';
import { FairyRig, MicroPoses } from '../yuiMicroPoses';
import { SaoAmbientFx, CrystalPulse } from '../widgets/saoAmbientFx';
import { createRibbon } from '../widgets/stardustRibbon';
import {
  createHoloShaderMaterial,
  createGlassPanelMaterial,
  createShockwaveMaterial,
} from '../shaders/holoShader';
import { collectWidgetHitMeshes } from '../holoScene';

describe('adaptive load', () => {
  it('requires sustained pressure, a cooldown and a longer recovery', () => {
    const g = new QualityGovernor();
    let time = 0,
      last = -10;
    const advance = (n: number, fps: number) => {
      for (let i = 0; i < n; i++) {
        time += 1 / fps;
        if (g.sample(1 / fps)) {
          expect(time - last).toBeGreaterThanOrEqual(2.5);
          last = time;
        }
      }
    };
    for (let i = 0; i < 10; i++) {
      advance(19, 38);
      advance(21, 42);
    }
    expect(g.tier.name).toBe('high');
    advance(42, 25);
    expect(g.tier.name).toBe('balanced');
    advance(38, 25);
    expect(g.tier.name).toBe('balanced');
    advance(250, 25);
    expect(g.tier.name).toBe('saver');
    advance(90, 60);
    expect(g.tier.name).toBe('saver');
    advance(1000, 60);
    expect(g.tier.name).toBe('high');
    for (const dt of [NaN, Infinity, -1, 0, 1]) expect(g.sample(dt)).toBe(false);
  });
});

describe('additive fairy rig', () => {
  it('starts neutral, follows the animated base and decays without drift', () => {
    const nodes = new Map<string, THREE.Group>();
    for (const id of ['head', 'leftShoulder', 'rightShoulder', 'leftUpperArm', 'rightUpperArm', 'chest'])
      nodes.set(id, new THREE.Group());
    const rig = new FairyRig({
      humanoid: { getNormalizedBoneNode: (key: string) => nodes.get(key) ?? null },
    } as unknown as ConstructorParameters<typeof FairyRig>[0]);
    const pose = new MicroPoses(),
      head = nodes.get('head')!;
    expect(pose.curiousTilt + pose.sleepyIdle + pose.celebrateHop).toBe(0);
    pose.trigger('curious');
    pose.trigger('celebrate');
    pose.trigger('wave');
    let peak = 0;
    for (let i = 0; i < 160; i++) {
      rig.restore();
      head.rotation.y = i * 0.001;
      const base = head.quaternion.clone(),
        last = pose.curiousTilt;
      pose.update(1 / 60, true);
      rig.apply(pose, 1 / 60, i / 60, i < 80);
      peak = Math.max(peak, pose.celebrateHop);
      expect(Math.abs(pose.curiousTilt - last)).toBeLessThan(0.05);
      expect(head.quaternion.angleTo(base)).toBeLessThan(0.211);
      for (const node of nodes.values()) expect(node.quaternion.length()).toBeCloseTo(1, 10);
      rig.restore();
      expect(head.quaternion.equals(base)).toBe(true);
    }
    expect(peak).toBeGreaterThan(0.99);
    expect(pose.curiousTilt + pose.celebrateHop).toBe(0);
    for (let i = 0; i < 320; i++) pose.update(0.1, true);
    expect(pose.sleepyIdle).toBeGreaterThan(0.98);
    pose.trigger('wave');
    for (let i = 0; i < 40; i++) pose.update(0.1, true);
    expect(pose.sleepyIdle).toBeLessThan(0.001);
    pose.update(NaN, false);
    pose.update(0.1, false);
    expect(pose.sleepyIdle).toBeGreaterThan(0);
    rig.dispose();
    expect(nodes.get('chest')!.children).toHaveLength(0);
  });
});

describe('one-pass effects', () => {
  it('caps instances, leaves picking untouched and releases GPU resources', () => {
    const fx = new SaoAmbientFx(),
      root = new THREE.Group(),
      panel = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshBasicMaterial());
    const pulse = new CrystalPulse(),
      ribbon = createRibbon();
    panel.userData.widgetHit = true;
    root.add(panel, fx.mesh, ribbon.mesh);
    pulse.play(panel);
    fx.update(0.016, 1, true, true, 1, 99);
    expect(fx.mesh.count).toBe(48);
    expect(fx.mesh.instanceMatrix.array.every(Number.isFinite)).toBe(true);
    expect(collectWidgetHitMeshes(root)).toEqual([panel]);
    const free = vi.spyOn(fx.mesh.geometry, 'dispose'),
      mat = vi.spyOn(fx.mesh.material, 'dispose');
    const inst = vi.spyOn(fx.mesh, 'dispose');
    const buf = ribbon.mesh.geometry.attributes.position;
    for (let i = 0; i < 200; i++) ribbon.update(0.016, i, 0, 0, 0.04, 1);
    expect(ribbon.mesh.geometry.attributes.position).toBe(buf);
    expect(ribbon.mesh.geometry.drawRange.count).toBe(150);
    pulse.step(0.5);
    expect(panel.children).toHaveLength(0);
    pulse.dispose();
    ribbon.dispose();
    fx.dispose();
    for (const spy of [free, mat, inst]) expect(spy).toHaveBeenCalledOnce();
    panel.geometry.dispose();
    panel.material.dispose();
  });
  it('uses safe powers and depth tests for optical materials', () => {
    const colors = { primaryHex: '#ffffff', secondaryHex: '#ffcc66' };
    const texture = new THREE.CanvasTexture({} as HTMLCanvasElement);
    const glass = createGlassPanelMaterial({
      ...colors,
      texture,
      aspect: 1,
      glassTintHex: '#070b11',
      glassOpacity: 0.7,
      streakStrength: 1,
    });
    const holo = createHoloShaderMaterial(colors);
    for (const m of [holo, glass]) expect(m.uniforms.uDissolve.value).toBe(0);
    expect(glass.forceSinglePass).toBe(true);
    for (const m of [glass, holo, createShockwaveMaterial('#ffffff', '#ffcc66')]) {
      expect(m.depthTest).toBe(true);
      expect(m.fragmentShader.replace(/\/\/.*$/gm, '')).not.toMatch(/\bpow\s*\(\s*(?!max\()/);
      const disposed = vi.fn();
      m.addEventListener('dispose', disposed);
      m.dispose();
      expect(disposed).toHaveBeenCalledOnce();
    }
    texture.dispose();
  });
});
