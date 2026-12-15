// Loading the car, for the garage (car/Car.tsx) and the drive world (world/Car.tsx) alike: one loader setup, so the
// two can't drift apart, and one cached model per page (useLoader caches by URL across canvases).
import { useLoader, useThree } from '@react-three/fiber';
import { useMemo } from 'react';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { getKtx2Loader } from './loaders';
import { prepareCar, type CarRig } from './prepareCar';
import { useReleaseOnUnmount } from '../releaseGltf';

export const CAR_URL = `${import.meta.env.BASE_URL}models/m3-gtr.glb`;

/**
 * The car model (KTX2 textures, meshopt geometry), prepared once (prepareCar). Suspends while it loads. The cached model
 * belongs to the garage: its parts are disposed only when the garage's canvas unmounts (`owner`). The drive's twin is
 * made of its own geometries, materials and textures, and releases those itself; it calls this with `owner` false so
 * closing the world cannot dispose what the still-mounted garage draws (Codex 2).
 */
export function useCarRig(owner = true): CarRig {
  const gl = useThree((state) => state.gl);
  const gltf = useLoader(GLTFLoader, CAR_URL, (loader) => {
    loader.setKTX2Loader(getKtx2Loader(gl));
    loader.setMeshoptDecoder(MeshoptDecoder);
  });
  useReleaseOnUnmount(gltf.scene, owner);
  return useMemo(() => prepareCar(gltf.scene), [gltf]);
}
