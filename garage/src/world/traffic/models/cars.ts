// The private cars' near models (M2 T2; the designs moved to the runek vehicle kit in S3): a hatchback, a saloon and an SUV.
// Each is built once, and its wheels are one geometry placed at the mounts the design declares.
import type { BufferGeometry } from 'three';
import { hatchback, sedan, suv } from '../../runek/vehicles/car.ts';
import { merge } from './shape.ts';

const whole = (parts: ReturnType<typeof hatchback>): BufferGeometry => merge([parts.body, ...parts.wheels.map((m) => parts.wheel.clone().translate(m.x, m.y, m.z))]);

export const carParts = { hatchback: hatchback(), sedan: sedan(), suv: suv() };
export const hatchbackGeometry = (): BufferGeometry => whole(hatchback());
export const sedanGeometry = (): BufferGeometry => whole(sedan());
export const suvGeometry = (): BufferGeometry => whole(suv());
