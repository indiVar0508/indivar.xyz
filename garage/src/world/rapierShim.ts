// @react-three/rapier imports Rapier's compat build, which carries its WebAssembly inline as base64
// text. Vite points that import here instead: Rapier's normal build, the same API (and version) with
// the .wasm as a file of its own, which Vite instantiates as the module loads.
import * as RAPIER from '@dimforge/rapier3d';

export * from '@dimforge/rapier3d';
/** The compat build's set-up step; the normal build is ready once imported, so there is nothing to do. */
export const init = async (): Promise<void> => {};
export default RAPIER;
