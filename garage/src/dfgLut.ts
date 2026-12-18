// three 0.186 keeps one DFG lookup texture for the whole page (renderers/shaders/DFGLUTData.js), and each renderer's
// WebGLTextures listens for its 'dispose' event and removes that listener only when it comes. A canvas that closes
// without it leaves a listener that keeps the closed renderer (its GL context, its textures) alive. So a canvas
// disposes it as it closes: live renderers upload it again from its data.
import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useLayoutEffect, useRef } from 'react';
import type { Material, Mesh, Texture, WebGLRenderer } from 'three';
import { QA } from './qa';

type Lut = Texture & { _listeners?: { dispose?: unknown[] } };
type Props = { properties: { get(material: Material): { uniforms?: { dfgLUT?: { value: Lut | null } } } } };

/** The DFG lookup texture, found through a material this renderer has drawn with (physical ones carry it), or null. */
export function findDfgLut(gl: WebGLRenderer, root: { traverse(visit: (object: unknown) => void): void }): Lut | null {
  let found: Lut | null = null;
  root.traverse((object) => {
    if (found) return;
    const material = (object as Mesh).material as Material | Material[] | undefined;
    for (const one of Array.isArray(material) ? material : material ? [material] : []) {
      const lut = (gl as unknown as { properties: Props['properties'] }).properties.get(one).uniforms?.dfgLUT?.value;
      if (lut?.isTexture) {
        found = lut;
        return;
      }
    }
  });
  return found;
}

let seen: Lut | null = null;
/** With `?qa`: how many renderers' listeners the DFG texture holds (`window.garageDfg`). */
if (QA) Object.assign(window, { garageDfg: { listeners: () => seen?._listeners?.dispose?.length ?? 0 } });

/** Mount inside a canvas: disposes three's shared DFG lookup texture when the canvas closes. */
export function ReleaseDfgLut() {
  const { gl, scene } = useThree();
  // The scene's meshes are gone from it by the time this unmounts, so the texture is picked up while it draws.
  const lut = useRef<Lut | null>(null);
  const tries = useRef(0);
  useFrame(() => {
    // Looked for on a few frames at most: it is there once a lit material has drawn, and a scene walk is not free.
    if (lut.current || tries.current++ > 120) return;
    lut.current = findDfgLut(gl, scene);
    if (lut.current) seen = lut.current;
  });
  useEffect(
    () => () => {
      lut.current?.dispose();
    },
    [],
  );
  return null;
}

/**
 * Mount first inside a canvas: three then doesn't read each shader's info log as it links (getProgramInfoLog and the
 * checks round it block the main thread for 1.5 s or more on the drive world's first frame). Left on in dev builds
 * and with `?qa`, where a shader that fails to compile should say so.
 */
export function FastShaders() {
  const gl = useThree((state) => state.gl);
  useLayoutEffect(() => {
    gl.debug.checkShaderErrors = QA || import.meta.env.DEV;
  }, [gl]);
  return null;
}
