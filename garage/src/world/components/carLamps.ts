// The drive car's own lamp materials (M3 V1 fix): the GLB's tail-lamp assembly and headlamp reflectors, lit by their
// own textures. The garage's car is left alone: Car.tsx runs this on the drive twin's cloned materials only, and each
// frame changes nothing but the two materials' emissiveIntensity.
import { MeshStandardMaterial, type Mesh, type Object3D } from 'three';

/** The GLB's materials, as decoded from its textures: the red tail-lamp assembly and the twin headlamp reflectors. */
export const LAMP_MATERIALS = { tail: 'blinn17', head: 'lambert14' } as const;

/**
 * Their emissive colours: a red lens, and a warm white bulb. The red is above 1 in its own channel (C1 fix 8): at night
 * the tail lamps' lens was a dull maroon at the same emissive intensity a brake light uses, so the core of the lamp is
 * brighter red — the same lens, its own colour, and the brake lights still three times the tail lights.
 */
export const LAMP_COLOURS = { tail: [1.55, 0.055, 0.035], head: [1, 0.94, 0.82] } as const;

/** What the car's lamps are: the two materials, if the model has them. */
export type CarLampMaterials = { tail: MeshStandardMaterial | null; head: MeshStandardMaterial | null };

/**
 * Sets up the lamps on a model: each matching material emits its own colour map (`emissiveMap = map`), with the
 * emissive colour set once. The caller has cloned the materials and textures (Car.tsx's `twin`), so the source model
 * and the garage's car are not touched. Returns the two materials, and tags their meshes for the QA probe.
 */
export function lightLamps(root: Object3D): CarLampMaterials {
  const lamps: CarLampMaterials = { tail: null, head: null };
  root.traverse((object) => {
    const mesh = object as Mesh;
    if (!mesh.isMesh) return;
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const material of materials) {
      if (!(material instanceof MeshStandardMaterial)) continue;
      const role = material.name === LAMP_MATERIALS.tail ? 'tail' : material.name === LAMP_MATERIALS.head ? 'head' : null;
      if (!role) continue;
      material.emissiveMap = material.map;
      const [r, g, b] = LAMP_COLOURS[role];
      material.emissive.setRGB(r, g, b);
      material.emissiveIntensity = 0;
      material.needsUpdate = true;
      if (!lamps[role]) lamps[role] = material;
      mesh.userData.lamp = role;
    }
  });
  return lamps;
}
