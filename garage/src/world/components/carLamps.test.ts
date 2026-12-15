// The drive car's lamp materials (M3 V1 fix): only the twin's blinn17 and lambert14 are made emissive, and their source
// materials (what the garage draws) stay untouched.
import { describe, expect, it } from 'vitest';
import { BoxGeometry, Mesh, MeshStandardMaterial, Object3D, Texture } from 'three';
import { LAMP_COLOURS, LAMP_MATERIALS, lightLamps } from './carLamps';

function model(names: string[]): { root: Object3D; materials: MeshStandardMaterial[] } {
  const root = new Object3D();
  const materials = names.map((name) => {
    const material = new MeshStandardMaterial({ name, map: new Texture(), transparent: name === 'blinn19' || name === 'blinn4' });
    root.add(new Mesh(new BoxGeometry(), material));
    return material;
  });
  return { root, materials };
}

describe('the drive car’s lamps', () => {
  it('makes the tail-lamp assembly and the headlamp reflectors emit their own maps', () => {
    const { root, materials } = model([LAMP_MATERIALS.tail, LAMP_MATERIALS.head]);
    const lamps = lightLamps(root);
    expect(lamps.tail).toBe(materials[0]);
    expect(lamps.head).toBe(materials[1]);
    for (const material of materials) {
      expect(material.emissiveMap).toBe(material.map);
      expect(material.emissiveIntensity).toBe(0);
    }
    expect(materials[0]!.emissive.toArray()).toEqual([...LAMP_COLOURS.tail]);
    expect(materials[1]!.emissive.toArray()).toEqual([...LAMP_COLOURS.head]);
  });

  it('leaves the transparent lenses and the amber indicator alone', () => {
    const { root, materials } = model(['blinn19', 'blinn4', 'lambert13']);
    const lamps = lightLamps(root);
    expect(lamps.tail).toBeNull();
    expect(lamps.head).toBeNull();
    for (const material of materials) {
      expect(material.emissiveMap).toBeNull();
      expect(material.emissive.getHex()).toBe(0);
    }
  });

  it('does not touch the garage’s source materials when it lights the twin’s copies', () => {
    const garage = model([LAMP_MATERIALS.tail, LAMP_MATERIALS.head]);
    const twin = new Object3D();
    const copies = garage.materials.map((material) => material.clone());
    for (const copy of copies) twin.add(new Mesh(new BoxGeometry(), copy));
    lightLamps(twin);
    for (const source of garage.materials) {
      expect(source.emissiveMap).toBeNull();
      expect(source.emissive.getHex()).toBe(0);
      expect(source.emissiveIntensity).toBe(1);
    }
    for (const copy of copies) expect(copy.emissiveMap).toBe(copy.map);
  });
});
