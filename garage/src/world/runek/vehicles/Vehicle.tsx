// A vehicle from the generator, as a component (S3, runek contribution): one body and its wheels, each wheel at the mount
// its design declares. The drive's traffic does not use this — it instances the bodies and the wheels for a whole street —
// but this is the shape the generator would be contributed in: base props with defaults, a seed, and a vehicle that stands
// on the road correctly with nothing else passed.
import { useMemo } from 'react';
import { MeshLambertMaterial } from 'three';
import { partsOf, type ModelName } from '../../traffic/models';

export type VehicleProps = {
  /** Where the vehicle stands (m, world axes), its wheels on y = 0. */
  position?: [number, number, number];
  /** How it is turned about +y (radians; 0 faces +z). */
  rotation?: number;
  /** Which design: the kaali-peeli, a single- or double-decker, or one of the private cars. */
  model?: ModelName;
  /** The design's seed: the same seed gives the same cab, its roof carrier included. */
  seed?: number;
  /** How far the front wheels are turned (radians): a parked vehicle with its wheels straight by default. */
  steer?: number;
};

/** One vehicle: its body, and each wheel at its mount (the front axle steered by `steer`, rad). */
export function Vehicle({ position = [0, 0, 0], rotation = 0, model = 'taxi', seed = 7, steer = 0 }: VehicleProps) {
  // The parts are pure functions of the design and its seed: one build a model, disposed with the component.
  const parts = useMemo(() => partsOf(model), [model, seed]);
  const material = useMemo(() => new MeshLambertMaterial({ vertexColors: true }), []);
  return (
    <group position={position} rotation={[0, rotation, 0]}>
      <mesh geometry={parts.body} material={material} />
      {parts.wheels.map((mount, i) => (
        <mesh key={i} geometry={parts.wheel} material={material} position={[mount.x, mount.y, mount.z]} rotation={[0, mount.steer ? steer : 0, 0]} />
      ))}
    </group>
  );
}
