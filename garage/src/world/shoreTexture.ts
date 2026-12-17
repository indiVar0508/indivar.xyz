// The coast's field as the shaders read it: one R8 texture, decoded from the bytes baked with the area (src/world/
// shoreField.ts, tools/bake-world.ts) and the uniforms that carry its frame. It is the water's (runek/Ocean.tsx, the foam
// and the murky water at the stone); the paving's kerb strip has been dropped with it (surface.ts: round 1's dark strip was
// part of what made the promenade busy), so there is one map and one fetch in the frame.
import { DataTexture, LinearFilter, RedFormat, UnsignedByteType, Vector2, Vector4, type Texture } from 'three'
import { buildShoreField, decodeShoreField, SHORE_TEXEL, type Point2, type ShoreField } from './shoreField'

/** The uniforms every patched shader reads (see SHORE_FIELD_GLSL): one map, one frame. */
export const shoreUniforms = {
  uFieldMap: { value: null as Texture | null },
  uFieldOrigin: { value: new Vector4(0, 0, 1, 0) },
  uFieldTexel: { value: new Vector2(SHORE_TEXEL, SHORE_TEXEL) },
  uFieldSize: { value: new Vector2(1, 1) },
  uFieldReady: { value: 0 },
}

let field: ShoreField | null = null

/** The field this page has baked, for the tests and the QA hooks. */
export const shoreFieldBuilt = (): ShoreField | null => field

/**
 * Hands every shader that reads the coast its field. Called once an area arrives (Area.tsx); a second area replaces the
 * map in place. `baked` is the field's bytes as served (Area.tsx fetches them with the area): decoding them is a copy of
 * 180 KB, where building the field is a 1.5–2.2 s scan (LD1, review item 1). Without usable bytes — an older build, a
 * failed fetch — it is built here, so the water still has its field.
 */
export function setShoreField(shore: readonly Point2[], kerb: readonly Point2[], baked?: ArrayBuffer | Uint8Array | null): ShoreField | null {
  if (shore.length < 2) {
    shoreUniforms.uFieldReady.value = 0
    return null
  }
  let built: ShoreField
  if (baked) {
    try {
      built = decodeShoreField(baked)
    } catch (error) {
      console.warn(`The coast's baked field did not decode, building it instead:`, error)
      built = buildShoreField(shore, kerb)
    }
  } else {
    built = buildShoreField(shore, kerb)
  }
  field = built
  const { frame } = built
  const texture = new DataTexture(built.data, frame.width, frame.height, RedFormat, UnsignedByteType)
  // No mips (it is a distance, not a picture), and linear filtering: that is the bilinear sample the field's own test
  // measures, so the shader reads what the test verified.
  texture.minFilter = LinearFilter
  texture.magFilter = LinearFilter
  texture.generateMipmaps = false
  texture.needsUpdate = true
  shoreUniforms.uFieldMap.value?.dispose()
  shoreUniforms.uFieldMap.value = texture
  shoreUniforms.uFieldOrigin.value.set(frame.origin[0], frame.origin[1], frame.along[0], frame.along[1])
  shoreUniforms.uFieldTexel.value.set(frame.texel, frame.texel)
  shoreUniforms.uFieldSize.value.set(frame.width, frame.height)
  shoreUniforms.uFieldReady.value = 1
  return built
}

/**
 * Frees the field's map when the world closes (Area.tsx): three hangs a 'dispose' listener on a texture it uploads, so a map
 * that outlives its world keeps that world's renderer, and its WebGL context, alive (leak.spec). The next area bakes its
 * own; until then the shaders read no field.
 */
export function releaseShoreField(): void {
  shoreUniforms.uFieldMap.value?.dispose()
  shoreUniforms.uFieldMap.value = null
  shoreUniforms.uFieldReady.value = 0
}
