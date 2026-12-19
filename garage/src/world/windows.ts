// Marine Drive's facades (M3 FA1, fixed in FA1fix): the building material's own program draws the 1930s–40s Art Deco row
// and the rest of the city from attributes baked into the tiles (buildings.ts) — a building id, the facade's u (metres
// along the wall, continuous round the footprint) and v (metres above the ground), the roof height, the building's
// layout and a trim code. Everything else is arithmetic on those and the time of day.
//
// The layout (facade.ts) is baked, not hashed here: the bay pitch, the bays in a flat's group, the balconies' cadence and
// the palette with the window style are the SAME numbers tools/world/trim.ts builds real balconies, chajjas and fins on,
// so a chajja can never land beside its window. The vertex half keeps the building's colour, so the fragment half pays
// for no palette lookup and no per-building hashing: its hashes are the weathering's cells, the ground floor's and the
// night's lit window — five a fragment at the most.
//
// The real trim (the sea-facing row within 300 m of the start) arrives as extra triangles in the same mesh, with a
// nonzero `_TRIM` code: those skip the window grid and take the wall's colour, 8 % lighter for slabs and chajjas. ONE
// program, as before: both halves are patched in, and only uniforms change between presets.
import type { Material, MeshStandardMaterial } from 'three';
import { BAY_PITCH, FACADE_PACK, GROUND_FLOOR, LAYOUTS, PIER, STOREY, WINDOWS } from './facade';
import { LIT_SHARE, night } from './night';
import { RELIEF_GLSL, reliefApply } from './runek/street/relief';

/** The windows' share that is lit (0 to 1) and its brightness, written by the world when the preset changes (`uLitShare`,
 *  `uWinGlow`): the shader's per-window hash is compared to the share, so a change of preset relights the city without a
 *  recompile. */
export const windowLevel = { share: { value: LIT_SHARE }, glow: { value: 1 } };

const f = (value: number, digits = 3): string => value.toFixed(digits);

/** The facade's numbers, written into the GLSL from facade.ts so the shader and the bake's trim cannot disagree. */
const CONSTANTS = /* glsl */ `
  const float STOREY = ${f(STOREY)};
  const float GROUND = ${f(GROUND_FLOOR)};
  const float PIER = ${f(PIER)};
  // Each layout's window above its floor: half-width, sill and head in metres (facade.ts's WINDOWS).
  const vec3 WINDOW[${WINDOWS.length}] = vec3[${WINDOWS.length}](${WINDOWS.map((w) => `vec3(${f(w.half, 2)}, ${f(w.sill, 2)}, ${f(w.head, 2)})`).join(', ')});
`;

/** Linear-light mixes of the palette's sRGB values: ivory, cream, faded mint, dusty pink, pale ochre, pale blue, grey. */
const PALETTE = /* glsl */ `
  const vec3 PALETTE[7] = vec3[7](
    vec3(0.8148, 0.7529, 0.6038),
    vec3(0.7758, 0.6724, 0.4564),
    vec3(0.5841, 0.6867, 0.5583),
    vec3(0.7157, 0.5210, 0.4678),
    vec3(0.6939, 0.5271, 0.2705),
    vec3(0.5457, 0.6240, 0.6724),
    vec3(0.6240, 0.5906, 0.5271)
  );
`;

/** A cell hash with no sine and no `fract` of an integer plus a constant: it takes the integer cell itself, so the
 *  weathering varies from cell to cell (FA1fix 1a). */
const HASH = /* glsl */ `
  float cellHash(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }
`;

// The layout and trim codes are constant across a building's triangle, so they are `flat`: interpolation would let
// perspective rounding disturb the low bits before the fragment's mod/floor decoding (LD1fix, review A3). Written as
// `flat out`/`flat in` rather than `flat varying`: three compiles world shaders as GLSL3 (WebGL2), and the literal
// qualifier is what the compiled source must carry.
const VERTEX_DECL = /* glsl */ `
  attribute vec3 _facade;
  attribute float _building;
  attribute float _layout;
  attribute float _trim;
  varying vec3 vWinPos;
  varying vec3 vWinNrm;
  varying vec3 vFacade;
  flat out float vLayout;
  out vec3 vTint;
  out float vBuild;
  flat out float vTrim;
  ${PALETTE}
`;

const VERTEX_BODY = /* glsl */ `
  vWinPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
  vWinNrm = normalize(mat3(modelMatrix) * objectNormal);
  vFacade = _facade;
  vLayout = _layout;
  vBuild = _building;
  vTrim = _trim;
  // The building's colour, once per vertex instead of once per fragment: its palette colour (the row's order, baked)
  // and ±4 % of its own brightness. LD1: the palette is bits 21–23 of the one layout integer.
  float palette = mod(floor(_layout / 2097152.0), 8.0);
  vTint = PALETTE[int(clamp(palette, 0.0, 6.0))] * (0.96 + 0.08 * fract(_building * 7.7));
`;

const FRAGMENT_DECL = /* glsl */ `
  uniform float uNight;
  uniform float uLitShare;
  uniform float uWinGlow;
  varying vec3 vWinPos;
  varying vec3 vWinNrm;
  varying vec3 vFacade;
  flat in float vLayout;
  in vec3 vTint;
  in float vBuild;
  flat in float vTrim;
  ${PALETTE}
  ${CONSTANTS}
  ${HASH}
  ${RELIEF_GLSL}
`;

const FRAGMENT_BODY = /* glsl */ `
  #include <emissivemap_fragment>
  // The facade's relief height in metres (the windows' reveals, the slab bands, the sills, the plaster's grain): the normal
  // is tilted by its screen derivatives at the end, taken outside every branch. Three's own normal setup ran before this.
  float facadeH = 0.0;
  {
    vec3 wn = normalize(vWinNrm);
    vec3 tint = vTint;
    if (vTrim > 0.25) {
      // The real trim (tools/world/trim.ts): slabs and chajjas (code 128) read 8 % lighter than their wall, rails and fins
      // (code 255) take the wall's own colour. No window grid: the geometry is the detail. LD1: the code is one
      // normalized byte a vertex, so the shader reads it in 0–1 as it always has.
      diffuseColor.rgb = tint * (vTrim < 0.75 ? 1.08 : 1.0);
    } else {
      // Vertical faces only: the walls, never a roof or a sliver of one.
      float wall = 1.0 - smoothstep(0.25, 0.45, abs(wn.y));
      if (wall > 0.002) {
        float id = vBuild;
        float u = vFacade.x * ${f(FACADE_PACK.u, 1)};   // metres along the wall (buildings.ts)
        float v = vFacade.y * ${f(FACADE_PACK.v, 1)};   // metres above the ground
        float roof = vFacade.z * ${f(FACADE_PACK.v, 1)}; // the building's roof height
        // LD1: the one packed layout integer (facade.ts's packLayout, decoded here in the same arithmetic):
        // bits 0–13 pitch, 14–15 bays, 16–18 the layout index, 20 the painted fin, 21–23 the palette.
        float pitch = ${f(BAY_PITCH.min, 1)} + ${f(BAY_PITCH.range, 1)} * (mod(vLayout, 16384.0) / 16383.0);
        float bays = 2.0 + mod(floor(vLayout / 16384.0), 4.0);              // 2, 3 or 4 bays to a flat's group
        float style = mod(floor(vLayout / 65536.0), 8.0);                   // the layout index, 0 to 5
        float fin = mod(floor(vLayout / 1048576.0), 2.0);                   // the painted stairwell fin
        vec3 shape = WINDOW[int(clamp(style, 0.0, ${f(LAYOUTS - 1, 1)}))];
        float halfPane = shape.x;
        float sill = shape.y;
        float head = shape.z;
        float group = bays * pitch + PIER;

        float au = max(fwidth(u), 1e-4);
        float av = max(fwidth(v), 1e-4);
        float px = max(au, av);
        // Every fine thing fades out before it is smaller than a pixel, in both directions of the facade: the frame, the
        // sill's shadow, the shutter's ribs, the fin, the streaks and the noise never shimmer at a distance (1c).
        float fadeFine = 1.0 - smoothstep(0.04, 0.10, px);
        float fadeMid = 1.0 - smoothstep(0.12, 0.32, px);
        float fadeCoarse = 1.0 - smoothstep(0.45, 1.10, px);

        float ground = 1.0 - smoothstep(GROUND - 0.5, GROUND, v);
        float parapet = smoothstep(roof - 0.95, roof - 0.85, v);
        float open = (1.0 - ground) * (1.0 - parapet);

        float fv = fract(v / STOREY);
        float h = fv * STOREY;                    // metres above this floor
        float storey = floor(v / STOREY);
        float groupIdx = floor(u / group);
        float local = u - groupIdx * group;
        float k = floor(local / pitch);
        float wu = local - (k + 0.5) * pitch;      // metres from the bay's centre
        float inBay = 1.0 - step(bays - 0.5, k);   // the wider pier between groups has no window
        float bayFade = 1.0 - smoothstep(0.18, 0.45, fwidth(u / pitch));

        vec3 wallColor = tint;

        // The slab band at every floor line (0.25 m, a little lighter) and the chajja's shadow just above each window
        // head, immediately under the upper slab: between them the storeys read (1b).
        float slabLine = min(fv, 1.0 - fv) * STOREY;
        float band = 1.0 - smoothstep(0.125 - av, 0.125 + av, slabLine);
        wallColor = mix(wallColor, min(wallColor * 1.14 + 0.008, vec3(1.0)), band * (1.0 - ground * 0.6));
        float shadow = smoothstep(head + 0.02, head + 0.16, h) * (1.0 - smoothstep(STOREY - 0.22, STOREY - 0.06, h));
        wallColor *= 1.0 - 0.32 * shadow * open * (1.0 - uNight * 0.7);

        // Weathering: a streak under each sill, measured DOWN from the sill so its 0.85 to 1.6 m fade actually runs;
        // grime in the bottom metre; and value noise on two scales so no wall is a flat fill. The cells are hashed from
        // their integer coordinates, and each fades with the facade's own derivatives (1a, 1c).
        float below = sill - h;
        // The monsoon's dirt runs off the sill in the window's own width, in vertical fibres, tapering as it goes down.
        float fibre = 0.7 + 0.3 * sin(u * 11.0 + 3.0 * sin(u * 3.3 + id));
        float sillWidth = 1.0 - smoothstep(halfPane * 0.6, halfPane * 1.1, abs(wu));
        float streak = step(0.55, cellHash(vec2(floor(u * 1.6), id * 91.0))) * smoothstep(0.05, 0.28, below) * (1.0 - smoothstep(0.85, 1.6, below)) * mix(1.0, sillWidth * fibre, inBay);
        wallColor *= 1.0 - 0.30 * streak * (1.0 - ground) * fadeMid;
        wallColor *= 1.0 - 0.26 * (1.0 - smoothstep(0.0, 1.3, v)) * fadeCoarse;
        // Tone that wanders smoothly: two sine fields keyed to the building, in place of the hashed cells (a cell is a visible
        // square on a wall; a sine is not, and costs no hash).
        wallColor *= 1.0 + 0.040 * sin(u * 2.9 + id * 2.9) * sin(v * 2.3 + id * 4.1) * fadeMid;
        wallColor *= 1.0 + 0.055 * (sin(u * 0.9 + id * 3.7) * sin(v * 0.55 + id * 1.9) + 0.6 * sin(u * 0.37 - v * 0.21 + id * 5.3)) * fadeCoarse;
        // Rain from the parapet: soft vertical stripes (a bell profile in each hashed column, not a block), longest where the
        // cell says so, darkest at the top and gone a few metres down.
        float rainCol = floor(u * 2.1 + id * 3.0);
        float rainX = abs(fract(u * 2.1 + id * 3.0) - 0.5) * 2.0;
        float rainLen = 1.5 + 4.5 * cellHash(vec2(rainCol, id + 29.0));
        float rain = (1.0 - smoothstep(0.3, 0.9, rainX)) * step(0.5, fract(rainLen * 7.1)) * (1.0 - smoothstep(0.0, rainLen, roof - v)) * smoothstep(0.0, 0.5, roof - v);
        wallColor *= 1.0 - 0.20 * rain * fibre * open * fadeMid;

        // The window: a 10 cm frame a little lighter than the wall, a pale sill under it (the water runs off there), and
        // a pane whose glass is bright enough to read as glass by day and reflects the sky at a grazing angle.
        float win = (1.0 - smoothstep(halfPane - au, halfPane + au, abs(wu)))
          * smoothstep(sill - av, sill + av, h) * (1.0 - smoothstep(head - av, head + av, h)) * open * inBay * bayFade;
        float frame = (1.0 - smoothstep(halfPane + 0.10 - au, halfPane + 0.10 + au, abs(wu)))
          * smoothstep(sill - 0.10 - av, sill - 0.10 + av, h) * (1.0 - smoothstep(head + 0.10 - av, head + 0.10 + av, h))
          * open * inBay * bayFade;
        wallColor = mix(wallColor, wallColor * 1.16 + 0.010, frame * fadeFine);
        float sillLine = (1.0 - smoothstep(0.05 - av, 0.09 + av, abs(h - (sill - 0.14)))) * (1.0 - smoothstep(halfPane + 0.02, halfPane + 0.12, abs(wu)));
        wallColor = mix(wallColor, wallColor * 1.20 + 0.012, sillLine * open * inBay * fadeFine);

        vec3 eye = normalize(cameraPosition - vWinPos);
        // Fresnel on the wall's normal: a glancing view reflects the sky, a head-on one is mostly the room behind.
        float fresnel = pow(1.0 - clamp(abs(dot(wn, eye)), 0.0, 1.0), 4.0);
        float reflect = mix(0.15, 0.30, fresnel) * (1.0 - 0.75 * uNight);
        vec3 sky = mix(vec3(0.34, 0.44, 0.58), vec3(0.10, 0.14, 0.22), uNight);
        vec3 pane = mix(vec3(0.075, 0.090, 0.105), vec3(0.155, 0.180, 0.210), clamp((h - sill) / max(head - sill, 0.01), 0.0, 1.0));
        vec3 glass = mix(pane * (1.0 - 0.5 * uNight), sky, reflect);
        // Curtains or blinds in about a quarter of the bays, pulled up over the lower 40 to 70% of the pane.
        float bayKey = fract(id * 37.3 + groupIdx * 0.618 + k * 0.377 + storey * 0.271);
        float clothTop = 0.4 + 0.3 * fract(bayKey * 7.13);
        float cloth = step(bayKey, 0.25) * (1.0 - smoothstep(clothTop - 0.08, clothTop, (h - sill) / max(head - sill, 0.01)));
        glass = mix(glass, vec3(0.58, 0.51, 0.41) * (1.0 - 0.45 * uNight), cloth * 0.8);
        // The head throws a shadow into the reveal: the upper part of the pane is darker, and the sky's reflection is cut.
        glass *= 1.0 - 0.38 * smoothstep(head - 0.30, head, h);
        wallColor = mix(wallColor, glass, win);
        // Relief, in metres: the pane is set 9 cm back from the wall, its frame stands 1.5 cm proud, the sill 3 cm, the slab
        // band 2 cm. All of them are antialiased by the same footprint as the colour, so the relief never shimmers either.
        facadeH = -0.09 * win * fadeMid + 0.015 * (frame - win) * fadeFine + 0.03 * sillLine * open * inBay * fadeFine + 0.02 * band * fadeMid;

        // Night: the same grid, the checkpoint-1 share of windows lit, warm and varied. One hash gives the choice and its
        // brightness, so the dark half of the day pays for no second one.
        if (uLitShare > 0.001) {
          float key = cellHash(vec2(groupIdx * 8.0 + k + storey * 41.0, id * 4096.0));
          float lit = step(key, uLitShare);
          float level = 0.28 + 1.08 * pow(fract(key * 23.71), 1.7);
          totalEmissiveRadiance += mix(vec3(1.0, 0.62, 0.30), vec3(0.80, 0.88, 1.0), step(0.86, fract(key * 7.7))) * level * 1.05 * lit * win * uWinGlow;
        }

        // The ground floor: darker, 3.6 m bays of which a quarter are rolling shutters, the rest residential entrances
        // in a 1.5 to 2 m doorway and a 1.2 m compound wall line along the frontage (4).
        if (ground > 0.002) {
          float cell = floor(u / 3.6);
          float gw = u - (cell + 0.5) * 3.6;
          float gkey = cellHash(vec2(cell, id * 61.0));
          vec3 base = tint * 0.72 * (0.90 + 0.14 * gkey);
          base = mix(base, tint * 0.82, (1.0 - smoothstep(1.16 - av, 1.20 + av, v)) * 0.55);
          base = mix(base, tint * 0.62, (1.0 - smoothstep(0.05 - av, 0.09 + av, abs(v - 1.2))) * 0.7);
          wallColor = mix(wallColor, base, ground);
          float shutter = step(0.75, gkey);
          float door = step(0.42, gkey) * (1.0 - shutter);
          float opening = (1.0 - smoothstep(1.5 - au, 1.5 + au, abs(gw))) * (1.0 - smoothstep(2.7 - av, 2.7 + av, v)) * ground * bayFade;
          vec3 shutterColor = mix(vec3(0.020, 0.019, 0.018), vec3(0.10, 0.082, 0.058), shutter);
          shutterColor *= 0.88 + 0.12 * step(0.5, fract(v * 5.0)) * fadeFine;
          wallColor = mix(wallColor, shutterColor, opening * shutter);
          float doorway = (1.0 - smoothstep(0.85 - au, 0.85 + au, abs(gw))) * (1.0 - smoothstep(2.2 - av, 2.2 + av, v)) * ground * bayFade;
          wallColor = mix(wallColor, vec3(0.085, 0.052, 0.032) * (1.0 - 0.4 * uNight), doorway * door);
          totalEmissiveRadiance += vec3(1.0, 0.70, 0.38) * 0.30 * shutter * opening * uWinGlow * (1.0 - uNight * 0.2);
        }

        // The parapet: the top 0.9 m a lighter band, with a darker cap along its edge, and a painted stairwell fin on
        // the buildings that do not have the real one (the sea-facing row has it in geometry).
        wallColor = mix(wallColor, wallColor * 1.12 + 0.006, parapet);
        wallColor = mix(wallColor, wallColor * 0.78, smoothstep(roof - 0.22, roof - 0.12, v) * (1.0 - smoothstep(roof - 0.06, roof, v)));
        if (fin > 0.5) {
          float fromFin = abs(fract(u / (pitch * 3.0) + 0.5) - 0.5) * pitch * 3.0;
          wallColor = mix(wallColor, wallColor * 1.10 + 0.006, (1.0 - smoothstep(0.14, 0.34, fromFin)) * open * fadeFine);
          wallColor *= 1.0 - 0.14 * smoothstep(0.34, 0.46, fromFin) * (1.0 - smoothstep(0.46, 0.70, fromFin)) * open * fadeFine;
        }

        // Plaster: a grain a couple of centimetres across, within a few metres of the wall, one hash a 2 cm cell.
        float plaster = 1.0 - smoothstep(0.012, 0.03, px);
        if (plaster > 0.0) {
          float grainCell = cellHash(floor(vec2(u, v) * 48.0) + id);
          wallColor *= 1.0 + 0.10 * (grainCell - 0.5) * plaster;
          facadeH += 0.0022 * (grainCell - 0.5) * plaster * wall;
        }
        diffuseColor.rgb = wallColor;
      }
    }
  }
  normal = reliefNormal(-vViewPosition, normal, vec2(dFdx(facadeH), dFdy(facadeH)), faceDirection);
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
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${VERTEX_BODY}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAGMENT_DECL}`)
      .replace('#include <emissivemap_fragment>', FRAGMENT_BODY);
  };
  standard.customProgramCacheKey = () => 'garage-facade-3';
  standard.needsUpdate = true;
}

/** The fragment half, for the tests that count its work (it is not exported to the world). */
export const facadeShader = { fragment: FRAGMENT_BODY, vertex: VERTEX_BODY, decl: FRAGMENT_DECL };
