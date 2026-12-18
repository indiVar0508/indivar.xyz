// The ocean's own fog (M3 G2). The sea is a shader of its own, so three's fog chunks are not in it: it computes the
// distance itself. It must be three's distance — the depth along the camera's view axis (`vFogDepth`, which is what
// `fog_fragment` mixes with) — and not the distance to the camera, which is longer off-axis: with radial distance the sea
// was fogged sooner than the land beside it, and the two disagreed along the whole of the far shore.
//
// It is mixed AFTER the material's tone mapping and colour-space chunks, in the renderer's output space, exactly as
// three's own materials do (G1): the fog colour is uploaded already in that space.
export const FOG_DEPTH_GLSL = /* glsl */ `
    float fogDepth = -(viewMatrix * vec4(vWorldPos, 1.0)).z;
`
