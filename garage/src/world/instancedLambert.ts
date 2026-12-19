// The one instanced Lambert program the world's instance-coloured paint shares: the traffic's bodies, the tanks, the stone
// the median and the people. All of them are a MeshLambertMaterial with
// `vertexColors` and a per-instance `instanceColor`; three links one program for them only if nothing else splits them.
//
// The traffic paints a vehicle's body but not its baked glass, plates, lamps and bumpers (models/shape.ts), so its material
// carries a onBeforeCompile that multiplies the instance colour only where a vertex is paintable. A onBeforeCompile with no
// customProgramCacheKey makes three key the program by the function's own source, which split that material off the shared
// Lambert program (26 programs instead of 25). This module is that patch, written once and given a fixed key, so every
// user — with the attribute or without it — links the same program.
//
// The flag is an `unpaint` attribute, 1 where the instance colour must NOT be applied (the vertex keeps its baked colour),
// 0 where it is. A geometry without the attribute reads 0 from GL (a disabled vertex attribute is (0, 0, 0, 1)), so the
// stone, the tanks and the median — whose vertex colours are white — get the full instance colour, as they always did.
// That default holds while nothing writes a generic value at the attribute's location: three does so only for a
// ShaderMaterial's defaultAttributeValues (WebGLBindingStates), and the one that could read as 1 is `color` (1, 1, 1),
// set only when such a material has vertexColors on and its geometry has no colours. No ShaderMaterial in the drive
// turns vertexColors on; one that does should give these geometries an explicit zero `unpaint` instead.
import { ShaderChunk, type MeshLambertMaterial } from 'three';

/** The program's fixed key: every user of the patch links the same program (three's default would be the function's source). */
export const INSTANCED_LAMBERT_KEY = 'instancedLambert/unpaint';

/** three's colour chunk with the instance colour applied only where `unpaint` is 0 (the paintable vertices). */
// It reads the attribute itself, not a varying: three's Lambert vertex shader runs color_vertex before begin_vertex, so a
// varying set at begin_vertex would still be unset here, and every vertex would take the instance's paint.
const PAINT_CHUNK = ShaderChunk.color_vertex.replace(
  'vColor.rgb *= instanceColor.rgb;',
  'vColor.rgb *= mix( vec3( 1.0 ), instanceColor.rgb, 1.0 - unpaint );',
);

/** The vertex shader three builds for a material with the patch: its own source, with the attribute declared and read and
 *  the colour chunk swapped for the paintable one. Exported so a test can read the exact GLSL the program will use. */
export function instancedVertexShader(vertexShader: string): string {
  return vertexShader
    .replace('#include <common>', '#include <common>\nattribute float unpaint;')
    .replace('#include <color_vertex>', PAINT_CHUNK);
}

/** Gives `material` the shared instanced-Lambert program: the traffic's paint flag, the stone's and the tanks' plain
 *  instance colour, all one program. Called once per material, as each is made. */
export function patchInstancedLambert<T extends MeshLambertMaterial>(material: T): T {
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = instancedVertexShader(shader.vertexShader);
  };
  material.customProgramCacheKey = () => INSTANCED_LAMBERT_KEY;
  return material;
}
