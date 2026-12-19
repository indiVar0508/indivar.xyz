// The kaali-peeli's near model (M2 T2; the design moved to the runek vehicle kit in S3). The traffic draws the body and the
// wheels as separate instanced meshes: `taxiParts()` hands back both, with the mounts that place the wheels.
import type { BufferGeometry } from 'three';
import { taxi as taxiDesign } from '../../runek/vehicles/taxi.ts';
import { merge } from './shape.ts';
import type { VehicleParts } from '../../runek/vehicles/parts.ts';

/** The kaali-peeli's parts: the sprung body and the one wheel geometry its mounts place. */
export const taxiParts = (): VehicleParts => taxiDesign();

/** The whole model (body and its wheels at their mounts), for the tests and the far model's silhouette comparison. */
export function taxi(): BufferGeometry {
  const parts = taxiParts();
  return merge([parts.body, ...parts.wheels.map((m) => parts.wheel.clone().translate(m.x, m.y, m.z))]);
}
