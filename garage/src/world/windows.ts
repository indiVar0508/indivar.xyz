// Marine Drive's facades (M3 FA1, extending M2 N2 / M3 G1): the building material's own program draws the 1930s–40s Art
// Deco row and the rest of the city from three vertex attributes baked into the tiles (buildings.ts) — a building id, the
// facade's u (metres along the wall, continuous around the footprint) and v (metres above the ground), and the roof
// height. Everything else is arithmetic on those and the time of day: the palette and its per-building brightness, 3 m
// storeys, a window grid whose pitch varies by building, a lighter slab band at each floor with the chajja's shadow
// under it, recessed dark glass in a lighter frame, streaks under the sills, grime at the base, a darker ground floor
// with larger openings, a parapet band, and the same lit windows at night (25%, warm and varied, `windowLevel`). ONE
// program, as before: both the vertex and the fragment half are patched in, and only uniforms change between presets.
import type { Material, MeshStandardMaterial } from 'three';
import { LIT_SHARE, night } from './night';

/** The windows' share that is lit (0 to 1) and its brightness, written by the world when the preset changes (`uLitShare`,
 *  `uWinGlow`): the shader's per-window hash is compared to the share, so a change of preset relights the city without a
 *  recompile. */
export const windowLevel = { share: { value: LIT_SHARE }, glow: { value: 1 } };

/** The shader's copy of `windowHash` (night.ts): float-only, so it gives the same numbers on any GPU. */
const HASH = /* glsl */ `
  float windowHash(vec3 id, float salt) {
    vec3 p = fract((id + salt * vec3(17.31, 5.77, 3.13)) * vec3(0.1031, 0.103, 0.0973));
    float d = dot(p, p.yzx + 33.33);
    p += d;
    return fract((p.x + p.y) * p.z);
  }
`;

const VERTEX_DECL = /* glsl */ `
  attribute vec3 _facade;
  attribute float _building;
  varying vec3 vWinPos;
  varying vec3 vWinNrm;
  varying vec3 vFacade;
  varying float vBuild;
`;

const FRAGMENT_DECL = /* glsl */ `
  uniform float uNight;
  uniform float uLitShare;
  uniform float uWinGlow;
  varying vec3 vWinPos;
  varying vec3 vWinNrm;
  varying vec3 vFacade;
  varying float vBuild;
  ${HASH}
  const float STOREY = 3.0;
  // Linear-light mixes of the palette's sRGB values (ivory, cream, faded mint, dusty pink, pale ochre, pale blue, light
  // grey): the facade shader replaces the bake's single tan with these.
  const vec3 FACADE_PALETTE[7] = vec3[7](
    vec3(0.8148, 0.7529, 0.6038),
    vec3(0.7758, 0.6724, 0.4564),
    vec3(0.5841, 0.6867, 0.5583),
    vec3(0.7157, 0.5210, 0.4678),
    vec3(0.6939, 0.5271, 0.2705),
    vec3(0.5457, 0.6240, 0.6724),
    vec3(0.6240, 0.5906, 0.5271)
  );
  // A cheap, bounded hash for the facade's own variation (brightness, pitch, streaks): the argument is wrapped, so it is
  // stable on every GPU that has a sine.
  float facadeHash(float x) {
    return fract(sin(fract(x) * 127.1 + 3.7) * 43758.5453);
  }
`;

const FRAGMENT_BODY = /* glsl */ `
  #include <emissivemap_fragment>
  {
    vec3 wn = normalize(vWinNrm);
    // Vertical faces only: the walls, never a roof or a sliver of one.
    float wall = 1.0 - smoothstep(0.25, 0.45, abs(wn.y));
    if (wall > 0.002) {
      float id = vBuild;
      float u = vFacade.x * 1024.0;   // metres along the wall (buildings.ts's FACADE.u)
      float v = vFacade.y * 256.0;    // metres above the ground (FACADE.v)
      float roof = vFacade.z * 256.0; // the building's roof height

      // The palette, a per-building brightness of ±4%, warmed by the low sun at golden hour.
      float h0 = facadeHash(id * 61.7 + 0.37);
      vec3 wallColor = FACADE_PALETTE[int(clamp(floor(h0 * 7.0), 0.0, 6.0))] * (0.96 + 0.08 * facadeHash(id * 7.7 + 0.11));
      float golden = clamp(4.0 * uNight * (1.0 - uNight), 0.0, 1.0);
      wallColor *= mix(vec3(1.0), vec3(1.09, 0.99, 0.86), golden * 0.8);

      float pitch = 2.6 + 0.6 * facadeHash(id * 29.7 + 2.3); // this building's window bay, 2.6 to 3.2 m
      float au = max(fwidth(u), 1e-4);
      float av = max(fwidth(v), 1e-4);

      // The ground floor (below 3.5 m) and the top 0.9 m have no upper-storey grid.
      float ground = 1.0 - smoothstep(3.0, 3.5, v);
      float parapet = smoothstep(roof - 0.95, roof - 0.85, v);
      float open = (1.0 - ground) * (1.0 - parapet);

      float cell = u / pitch;
      float col = floor(cell);
      float fv = fract(v / STOREY);
      float storey = floor(v / STOREY);
      float wu = (fract(cell) - 0.5) * pitch;   // metres from the bay's centre
      float wv = (fv - 0.5) * STOREY;           // metres from the storey's centre, +0.75 at the window's head
      // Below a few pixels a bay the grid would shimmer: fade its fine work to the wall's average colour.
      float detail = 1.0 - smoothstep(0.18, 0.45, fwidth(cell));

      // A 0.25 m band of the slab at every 3 m line, a little lighter than the wall.
      float slab = min(fv, 1.0 - fv) * STOREY;
      float band = 1.0 - smoothstep(0.125 - av, 0.125 + av, slab);
      wallColor = mix(wallColor, min(wallColor * 1.16 + 0.010, vec3(1.0)), band * (1.0 - ground * 0.6));

      // The chajja's shadow: the soft darker band just under each slab, over the windows, stronger by day and still
      // there at golden hour (the low sun throws it long).
      float chajja = smoothstep(0.03, 0.12, fv) * (1.0 - smoothstep(0.34, 0.52, fv)) * (1.0 - uNight * 0.7);
      wallColor *= 1.0 - 0.36 * chajja * open;

      // A few vertical fins at the stairwells (some buildings have them, some do not): a lighter face and the shadow
      // line beside it, which is what breaks the near wall's flat plane.
      float fin = 0.0;
      float finShadow = 0.0;
      if (facadeHash(id * 43.9 + 1.7) < 0.6) {
        float finSpacing = pitch * 3.0;
        float fromFin = abs(fract(u / finSpacing + 0.5) - 0.5) * finSpacing;
        fin = (1.0 - smoothstep(0.14, 0.34, fromFin)) * open;
        finShadow = smoothstep(0.34, 0.46, fromFin) * (1.0 - smoothstep(0.46, 0.70, fromFin)) * open;
      }

      // Weathering: vertical streaks under the sills (fading down 1.5 m), grime in the bottom 1.2 m, a wash by the
      // corners, and a little noise so a wall is never a flat fill.
      float below = (fv - 0.78) * STOREY;
      float streak = step(0.5, facadeHash(floor(u * 1.6) + id * 37.0)) * smoothstep(0.05, 0.28, below) * (1.0 - smoothstep(0.85, 1.6, below)) * detail;
      wallColor *= 1.0 - 0.30 * streak * (1.0 - ground);
      wallColor *= 1.0 - 0.30 * smoothstep(1.25, 0.0, v);
      wallColor *= 0.93 + 0.13 * facadeHash(floor(u * 2.0) + id * 7.0) * facadeHash(floor(v * 2.0) + id * 3.0);
      wallColor *= 0.94 + 0.12 * facadeHash(floor(u * 0.45) + id * 53.0) * facadeHash(floor(v * 0.7) + id * 11.0);

      // A recessed window: a lighter frame, a dark pane with a little sky in it, the reveal's shadow at its head, and a
      // pale sill below it where the water runs off (the streaks start there).
      float win = (1.0 - smoothstep(0.60 - au, 0.60 + au, abs(wu))) * (1.0 - smoothstep(0.75 - av, 0.75 + av, abs(wv))) * open * detail;
      float frame = (1.0 - smoothstep(0.68 - au, 0.68 + au, abs(wu))) * (1.0 - smoothstep(0.84 - av, 0.84 + av, abs(wv))) * open * detail;
      float sill = (1.0 - smoothstep(0.05 - av, 0.09 + av, abs(wv + 0.82))) * (1.0 - smoothstep(0.62, 0.72, abs(wu))) * open * detail;
      wallColor = mix(wallColor, mix(wallColor, vec3(0.70, 0.69, 0.65), 0.45), frame * 0.9);
      wallColor = mix(wallColor, wallColor * 1.2 + 0.012, sill * 0.8);
      wallColor *= 1.0 - 0.10 * smoothstep(0.82, 0.88, wv) * (1.0 - smoothstep(0.88, 0.96, wv)) * open;
      float up = clamp(wv / 0.75 * 0.5 + 0.6, 0.0, 1.0);
      vec3 glass = mix(vec3(0.018, 0.024, 0.032), vec3(0.11, 0.14, 0.18), 0.30 * up * (1.0 - 0.45 * uNight));
      glass *= 1.0 - 0.55 * smoothstep(0.15, 0.75, wv);
      wallColor = mix(wallColor, glass, win);

      // Night: the same 25% of windows lit, warm and varied, inside this grid.
      vec3 key = vec3(col, storey, floor(id * 4096.0));
      float lit = step(windowHash(key, 0.0), uLitShare);
      float cool = step(windowHash(key, 1.0), 0.12);
      float level = 0.28 + 1.08 * pow(windowHash(key, 2.0), 1.7);
      totalEmissiveRadiance += mix(vec3(1.0, 0.62, 0.30), vec3(0.78, 0.88, 1.0), cool) * level * 1.05 * lit * win * uWinGlow;

      // The ground floor: darker, with larger openings (entrances, shutters) and a shopfront now and then.
      float gcell = u / 3.6;
      float gw = (fract(gcell) - 0.5) * 3.6;
      float opening = (1.0 - smoothstep(1.15 - au, 1.15 + au, abs(gw))) * (1.0 - smoothstep(2.70 - av, 2.70 + av, v)) * ground * detail;
      float shop = step(0.66, facadeHash(floor(gcell) * 2.3 + id * 19.0));
      vec3 groundWall = wallColor * 0.74 * (0.90 + 0.14 * facadeHash(floor(gcell) * 1.7 + id * 23.0));
      vec3 shutter = mix(vec3(0.020, 0.019, 0.018), vec3(0.10, 0.082, 0.058), shop);
      shutter *= 0.86 + 0.14 * step(0.5, fract(v * 5.0)); // a rolling shutter's ribs
      wallColor = mix(wallColor, groundWall, ground);
      wallColor = mix(wallColor, shutter, opening);
      totalEmissiveRadiance += vec3(1.0, 0.70, 0.38) * 0.35 * shop * opening * uWinGlow * (1.0 - uNight * 0.2);

      // The parapet: the top 0.9 m a lighter band, with a darker cap along its top edge, and a thin shadow under it.
      wallColor = mix(wallColor, wallColor * 1.14 + 0.008, parapet);
      wallColor = mix(wallColor, wallColor * 0.78, smoothstep(roof - 0.22, roof - 0.12, v) * (1.0 - smoothstep(roof - 0.06, roof, v)));

      if (fin > 0.0) wallColor = mix(wallColor, wallColor * 1.12 + 0.008, fin);
      wallColor *= 1.0 - 0.14 * finShadow;

      diffuseColor.rgb = wallColor;
    }
  }
`;

/** Patches the building material to draw its facades, once: its program is cached under its own key. */
export function lightWindows(material: Material): void {
  const standard = material as MeshStandardMaterial;
  if (!standard.isMeshStandardMaterial || standard.userData.windows) return;
  standard.userData.windows = true;
  standard.onBeforeCompile = (shader) => {
    shader.uniforms.uNight = night;
    shader.uniforms.uLitShare = windowLevel.share;
    shader.uniforms.uWinGlow = windowLevel.glow;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERTEX_DECL}`)
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>\n  vWinPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\n  vWinNrm = normalize(mat3(modelMatrix) * objectNormal);\n  vFacade = _facade;\n  vBuild = _building;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAGMENT_DECL}`)
      .replace('#include <emissivemap_fragment>', FRAGMENT_BODY);
  };
  standard.customProgramCacheKey = () => 'garage-facade-2';
  standard.needsUpdate = true;
}
