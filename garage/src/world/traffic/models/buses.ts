// The BEST buses' near models (M2 T2; the designs moved to the runek vehicle kit in S3): a red six-wheel single-decker and a
// red-and-black four-wheel double-decker. Bodies and wheels are separate meshes, as the traffic draws them.
import type { BufferGeometry } from 'three';
import { bus, decker } from '../../runek/vehicles/bus.ts';
import { merge } from './shape.ts';

const whole = (parts: ReturnType<typeof bus>): BufferGeometry => merge([parts.body, ...parts.wheels.map((m) => parts.wheel.clone().translate(m.x, m.y, m.z))]);

export const busGeometry = (): BufferGeometry => whole(bus());
export const deckerGeometry = (): BufferGeometry => whole(decker());

/** The single-decker's parts, for the traffic's own body and wheel meshes. */
export const busParts = bus;
/** The double-decker's parts. */
export const deckerParts = decker;
