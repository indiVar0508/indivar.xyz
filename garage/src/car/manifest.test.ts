import { describe, expect, it } from 'vitest';
import { assetErrors, DRIVE_WHEEL_NODES, missingNodes, REQUIRED_NODES, STEER_NODES, WHEEL_NODES, type AssetFacts } from './manifest';

const wheels = {
  pivotsWithMeshes: [] as string[],
  wheelMeshes: { Wheel_FL: 3, Wheel_FR: 3, Wheel_RL: 3, Wheel_RR: 3 } as Record<string, number>,
  steerChildren: { Steer_FL: ['Calipers_FL', 'Wheel_FL'], Steer_FR: ['Calipers_FR', 'Wheel_FR'] } as Record<string, string[]>,
};
const good: AssetFacts = { nodeNames: [...REQUIRED_NODES, 'Paint_Shell'], bytes: 9_000_000, triangles: 117_000, textureMimeTypes: ['image/ktx2'], paintMeshes: 8, ...wheels };

describe('car asset contract', () => {
  it('lists missing nodes in contract order', () => {
    expect(missingNodes(['Body', 'Marker_EngineBay'])).toEqual([
      'Hood',
      'Glass',
      'Marker_Wheel_FL',
      'Marker_Wheel_FR',
      'Marker_Wheel_RL',
      'Marker_Wheel_RR',
      'Wheel_FL',
      'Wheel_FR',
      'Wheel_RL',
      'Wheel_RR',
      'Steer_FL',
      'Steer_FR',
    ]);
  });

  it('accepts a model inside the budgets', () => {
    expect(assetErrors(good)).toEqual([]);
  });

  it('explains every violation', () => {
    expect(assetErrors({ ...wheels, nodeNames: ['Body'], bytes: 13 * 1048576, triangles: 200_000, textureMimeTypes: ['image/jpeg', 'image/ktx2'], paintMeshes: 0 })).toEqual([
      'missing node: Hood',
      'missing node: Glass',
      'missing node: Marker_Wheel_FL',
      'missing node: Marker_Wheel_FR',
      'missing node: Marker_Wheel_RL',
      'missing node: Marker_Wheel_RR',
      'missing node: Marker_EngineBay',
      'missing node: Wheel_FL',
      'missing node: Wheel_FR',
      'missing node: Wheel_RL',
      'missing node: Wheel_RR',
      'missing node: Steer_FL',
      'missing node: Steer_FR',
      'file is 13.0 MB; budget is 12 MB',
      '200000 triangles; budget is 150000',
      '1 texture(s) are not KTX2',
      'no meshes tagged role=paint',
    ]);
  });

  it('wants each wheel as a pivot turning its tyre, rim and brake disc', () => {
    expect(assetErrors({ ...good, pivotsWithMeshes: ['Wheel_RL'], wheelMeshes: { ...wheels.wheelMeshes, Wheel_RR: 1, Wheel_FL: 2 } })).toEqual([
      'Wheel_RL holds its mesh directly; quantization would move its pivot',
      'Wheel_FL turns 2 mesh(es); it needs its tyre, rim and brake disc',
      'Wheel_RR turns 1 mesh(es); it needs its tyre, rim and brake disc',
    ]);
  });

  it('steers each front wheel on a pivot of its own that holds the wheel', () => {
    expect(DRIVE_WHEEL_NODES).toEqual(['Wheel_FL', 'Wheel_FR', 'Wheel_RL', 'Wheel_RR']);
    expect(STEER_NODES).toEqual(['Steer_FL', 'Steer_FR']);
    // The garage turns only the rear wheels on its rolling road.
    expect(WHEEL_NODES).toEqual(['Wheel_RL', 'Wheel_RR']);
    expect(assetErrors({ ...good, steerChildren: { Steer_FL: ['Calipers_FL'], Steer_FR: ['Calipers_FR', 'Wheel_FR'] } })).toEqual(['Steer_FL does not hold Wheel_FL']);
  });
});
