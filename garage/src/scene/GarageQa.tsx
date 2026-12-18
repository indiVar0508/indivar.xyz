// What tests read of the garage's renderer, as `window.garageGl` (with `?qa`): the renderer's own counts. L3's drive twin
// must not dispose the garage's parts: after a trip the garage links no program and its texture and geometry counts are
// unchanged. It also starts the per-context link trace (`garageLinks`, linkTrace.ts).

import { useThree } from '@react-three/fiber';
import { useEffect } from 'react';
import type { WebGLRenderer } from 'three';
import { traceLinks } from '../linkTrace';
import { QA } from '../qa';

export type GarageGlQa = {
  /** three's renderer.info: programs, uploaded geometries and textures, and the last frame's draw calls. */
  info: () => { programs: number; geometries: number; textures: number; calls: number };
};

export function GarageQa() {
  const gl = useThree((state) => state.gl) as WebGLRenderer;
  useEffect(() => {
    if (!QA) return;
    traceLinks(gl, 'garage');
    const hooks: GarageGlQa = {
      info: () => ({
        programs: gl.info.programs?.length ?? 0,
        geometries: gl.info.memory.geometries,
        textures: gl.info.memory.textures,
        calls: gl.info.render.calls,
      }),
    };
    Object.assign(window, { garageGl: hooks });
    return () => {
      delete (window as { garageGl?: GarageGlQa }).garageGl;
    };
  }, [gl]);
  return null;
}
