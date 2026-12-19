// Relief from a height, in the fragment shader, with no texture and no tangents: the surface's own height function (metres)
// is differentiated by the screen's derivatives and the normal is tilted by it (Mikkelsen's "bump mapping unparametrized
// surfaces", the form three's own bump map uses, but in metres so a millimetre of grain tilts the light by what a
// millimetre of grain does). Because the slope comes from the screen's own derivatives it is filtered in both screen axes
// for free: a height finer than a pixel averages out instead of shimmering. Fine heights are also faded by their pixel
// footprint at the place they are made, as everything in the street patch is.
//
// WebGL only: this is GLSL for three's WebGLRenderer and has no TSL twin yet (the drive runs WebGL).

/** The function every surface patch includes: `reliefNormal(viewPosition, normal, dHdxy, faceDirection)`. */
/** Guarded, so two patches chained on one material can both include it. */
export const RELIEF_GLSL = /* glsl */ `
#ifndef RELIEF_NORMAL
#define RELIEF_NORMAL
  vec3 reliefNormal(vec3 surfPos, vec3 surfNorm, vec2 dH, float faceDirection) {
    vec3 sx = dFdx(surfPos);
    vec3 sy = dFdy(surfPos);
    vec3 r1 = cross(sy, surfNorm);
    vec3 r2 = cross(surfNorm, sx);
    float det = dot(sx, r1) * faceDirection;
    vec3 grad = sign(det) * (dH.x * r1 + dH.y * r2);
    // No slope past ~17 degrees: a one-pixel cut read through the screen's derivatives can ask for far more, and the
    // normal it makes is a single bright (or black) pixel that flickers as the camera moves.
    float steep = length(grad);
    grad *= min(1.0, 0.3 * abs(det) / max(steep, 1e-12));
    return normalize(abs(det) * surfNorm - grad);
  }
#endif
`

/** After three's normal maps: tilts \`normal\` by the height \`h\` the patch left in the variable of that name. The
 *  derivatives are taken outside any branch, so they are well defined on every quad. */
export const reliefApply = (height: string, strength: string): string => /* glsl */ `
  {
    vec2 reliefD = vec2(dFdx(${height}), dFdy(${height})) * ${strength};
    normal = reliefNormal(-vViewPosition, normal, reliefD, faceDirection);
  }
`
