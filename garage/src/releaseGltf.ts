// useLoader keeps a loaded model for the page's life, and every renderer that draws it adds 'dispose' listeners to
// its geometries, materials and textures and keeps a GL buffer or texture for each, in tables keyed by those parts. A
// canvas that closes without disposing them leaves its renderer (and its GL context) reachable through the cached
// model. So a component that draws a cached model disposes its parts as it unmounts: a canvas that draws it again
// uploads them again, from the data they still hold.
import { useEffect } from 'react';
import type { Material, Object3D, Texture } from 'three';

type Part = { geometry?: { dispose(): void }; material?: Material | Material[] };

/** Disposes the geometries, materials and textures under `root`. */
export function releaseObject(root: Object3D): void {
  const textures = new Set<Texture>();
  root.traverse((object) => {
    const { geometry, material } = object as Part;
    geometry?.dispose();
    for (const one of Array.isArray(material) ? material : material ? [material] : []) {
      for (const value of Object.values(one)) if ((value as Texture | null)?.isTexture) textures.add(value as Texture);
      one.dispose();
    }
  });
  for (const texture of textures) texture.dispose();
}

/** Call with a cached model's scene: its parts are disposed when the component unmounts (when `owner`, its own). */
export function useReleaseOnUnmount(root: Object3D, owner = true): void {
  useEffect(() => (owner ? () => releaseObject(root) : undefined), [root, owner]);
}
