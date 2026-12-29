import { describe, expect, it } from 'vitest';
import { mixamoVRMRigMap, resolveVrmBoneName } from '../mixamoVRMRigMap';

describe('mixamoVRMRigMap & resolveVrmBoneName', () => {
  it('maps the standard 52 Mixamo humanoid bones cleanly to VRM names', () => {
    expect(Object.keys(mixamoVRMRigMap).length).toBe(52);
    expect(mixamoVRMRigMap.mixamorigHips).toBe('hips');
    expect(mixamoVRMRigMap.mixamorigSpine1).toBe('chest');
    expect(mixamoVRMRigMap.mixamorigSpine2).toBe('upperChest');
    expect(mixamoVRMRigMap.mixamorigLeftArm).toBe('leftUpperArm');
    expect(mixamoVRMRigMap.mixamorigRightForeArm).toBe('rightLowerArm');
    expect(mixamoVRMRigMap.mixamorigLeftUpLeg).toBe('leftUpperLeg');
    expect(mixamoVRMRigMap.mixamorigRightToeBase).toBe('rightToes');
  });

  it('normalizes colon-prefixed and numbered Mixamo FBX bone names', () => {
    expect(resolveVrmBoneName('mixamorigHips')).toBe('hips');
    expect(resolveVrmBoneName('mixamorig:Hips')).toBe('hips');
    expect(resolveVrmBoneName('mixamorig:LeftHandIndex1')).toBe('leftIndexProximal');
    expect(resolveVrmBoneName('mixamorig9:RightArm')).toBe('rightUpperArm');
    expect(resolveVrmBoneName('mixamorig:HeadTop_End')).toBeUndefined();
    expect(resolveVrmBoneName('unrelatedBone')).toBeUndefined();
  });
});
