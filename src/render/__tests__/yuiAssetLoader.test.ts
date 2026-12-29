import { describe, expect, it } from 'vitest';
import { STYLE_ORDER, STYLE_PRESETS } from '../styles';
import { detectVrmMetadata, validateYuiModelFile } from '../yuiAssetLoader';

describe('Sword Art Online primary theme', () => {
  it('sets SAO as the first primary preset with crystal cyan and warm gold accents', () => {
    expect(STYLE_ORDER[0]).toBe('sao');
    const sao = STYLE_PRESETS.sao;
    expect(sao.id).toBe('sao');
    expect(sao.shortName).toBe('SAO');
    expect(sao.primaryHex).toMatch(/^#[0-9a-f]{6}$/i);
    expect(sao.secondaryHex).toMatch(/^#[0-9a-f]{6}$/i);
    expect(sao.accentHex).toMatch(/^#[0-9a-f]{6}$/i);
  });
});

describe('Yui VRoid Studio (.vrm / .glb) asset loader helpers', () => {
  it('validates file extension and size bounds cleanly', () => {
    expect(validateYuiModelFile({ name: 'yui.vrm', size: 4_000_000 })).toBeNull();
    expect(validateYuiModelFile({ name: 'YUI_FAIRY.GLB', size: 2_500_000 })).toBeNull();
    expect(validateYuiModelFile({ name: 'yui.obj', size: 1000 })).toMatch(/\.vrm/i);
    expect(validateYuiModelFile({ name: 'empty.vrm', size: 0 })).toMatch(/empty/i);
    expect(validateYuiModelFile({ name: 'huge.vrm', size: 50 * 1024 * 1024 })).toMatch(/45 MB/i);
  });

  it('detects VRM 0.x, VRM 1.0, and plain glTF metadata accurately', () => {
    expect(detectVrmMetadata({ extensions: { VRM: {} } })).toEqual({
      isVrm: true,
      vrmVersion: '0.x',
    });
    expect(detectVrmMetadata({ extensions: { VRMC_vrm: {} } })).toEqual({
      isVrm: true,
      vrmVersion: '1.0',
    });
    expect(detectVrmMetadata({ extensions: { KHR_materials_unlit: {} } })).toEqual({
      isVrm: false,
      vrmVersion: null,
    });
    expect(detectVrmMetadata(null)).toEqual({
      isVrm: false,
      vrmVersion: null,
    });
  });
});
