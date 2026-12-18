// The facade's numbers, in one place (M3 FA1fix): the shader (windows.ts) draws the window grid from them and the bake
// (tools/world/trim.ts) builds the real balconies, chajjas and fins over the same grid, so the two can never drift apart
// — the GLSL's constants are generated from this file, and the trim is placed with the same layout the shader decodes.
//
// One layout per building, from its id: the bay pitch, how many bays a flat's group has, whether balconies come every
// second or third group, and a style [0, 1) that picks one of LAYOUTS window shapes. The bake writes them per vertex
// (buildings.ts) as `_LAYOUT`, so the fragment shader never hashes the building's identity for its layout.

/** The scales the facade's u, v and roof height are packed by (metres per unit of the [0, 1] attribute). */
export const FACADE_PACK = { u: 1024, v: 256 } as const

/** Metres per storey (the window's own band is measured above each floor). */
export const STOREY = 3
/** The ground floor's height: its openings reach the top of it, and the trim starts above it. */
export const GROUND_FLOOR = 3.5
/** The wider pier between one flat's group of bays and the next (m). */
export const PIER = 0.6
/** The bay pitch's range (m): the window's centre to the next one's, inside a group. */
export const BAY_PITCH = { min: 2.6, range: 0.6 } as const
/** The groups a flat may have, in bays. */
export const GROUP_BAYS = [2, 3, 4] as const
/** The balconies' cadence, in groups: every second or every third. */
export const BALCONY_EVERY = [2, 3] as const
/** The palette indices a row cycles through, in neighbour order: ivory, faded mint, dusty pink, pale blue. */
export const PALETTE_CYCLE = [0, 2, 3, 5] as const
/** How many window shapes there are; the style picks one. */
export const LAYOUTS = 6
/** The frame round the pane (m): 10 cm of wall-coloured trim, a little lighter than the wall. */
export const FRAME = 0.1

/**
 * Each layout's window, measured above its floor: the pane's half-width, its sill and its head (m). The trim's chajjas sit
 * over these heads and its balconies over these bays, so the bake reads the same table.
 */
export const WINDOWS = [
  { half: 0.60, sill: 0.75, head: 2.25 }, // 0: the plain Marine Drive window
  { half: 0.50, sill: 0.95, head: 2.45 }, // 1: narrow, high: the 1930s stair-light
  { half: 0.70, sill: 0.70, head: 2.10 }, // 2: wide and low, under a deep chajja
  { half: 0.60, sill: 0.75, head: 2.25 }, // 3: with a transom line
  { half: 0.55, sill: 0.75, head: 2.35 }, // 4: a deeper reveal
  { half: 0.58, sill: 0.75, head: 2.25 }, // 5: a mullion down the middle
] as const

export type Layout = {
  /** The bay pitch of one building, BAY_PITCH.min to BAY_PITCH.min + BAY_PITCH.range, in metres. */
  pitch: number
  /** 2, 3 or 4 bays per flat's group. */
  groupBays: number
  /** Balconies on every 2nd or 3rd group. */
  balconyEvery: number
  /** The building's style in [0, 1): picks the window shape (and the painted details). */
  style: number
  /** The palette index the row gave it (PALETTE_CYCLE's order is the bake's). */
  palette: number
}

/** A deterministic source of numbers in [0, 1) for a building's float id (xorshift32). */
function seeded(id: number): () => number {
  let state = (Math.imul(Math.round(id * 0xffffffff), 0x9e3779b1) ^ 0x85ebca6b) >>> 0 || 1
  return () => {
    state = (state ^ (state << 13)) >>> 0
    state = (state ^ (state >>> 17)) >>> 0
    state = (state ^ (state << 5)) >>> 0
    return state / 4294967296
  }
}

/** One building's layout from its id and the palette index its place in the row gave it (buildings.ts). */
export function layoutOf(id: number, palette: number): Layout {
  const next = seeded(id)
  return {
    pitch: BAY_PITCH.min + BAY_PITCH.range * next(),
    groupBays: GROUP_BAYS[Math.min(GROUP_BAYS.length - 1, Math.floor(next() * GROUP_BAYS.length))]!,
    balconyEvery: BALCONY_EVERY[next() < 0.5 ? 0 : 1]!,
    style: next(),
    palette,
  }
}

/** The layout index a style picks (0 to LAYOUTS - 1). */
export const layoutIndex = (style: number): number => Math.min(WINDOWS.length - 1, Math.max(0, Math.floor(style * LAYOUTS)))

/** The window a style's layout has. */
export const windowOf = (style: number): (typeof WINDOWS)[number] => WINDOWS[layoutIndex(style)]!

/** A layout's group width in metres: its bays and the wider pier after them. */
export const groupWidth = (layout: Pick<Layout, 'pitch' | 'groupBays'>): number => layout.groupBays * layout.pitch + PIER

/**
 * The one integer the bake writes as `_LAYOUT` for a building (LD1): the per-building constants are the same at every
 * vertex of a building, so four 16-bit floats were 8 bytes a vertex for values one building has once. Twenty-three bits
 * carry all of them, and 23 bits is exact in a float32, which is what the shader's attribute arrives as:
 *
 *   bits  0–13  bay pitch, 1/16384 of its range: 37 µm a step, so a wall's bays drift under 1 cm over 150 m
 *   bits 14–15  bays in a flat's group, 2 to 4
 *   bits 16–18  the layout index (which of WINDOWS the style picked)
 *   bit  19     the balconies' cadence (2 or 3 groups): the bake's alone, the shader does not read it
 *   bit  20     whether the building gets the painted stairwell fin (`style > 0.55`, as it was)
 *   bits 21–23  the palette index, 0 to 6
 *
 * `unpackLayout` reads it back for tests and tools; the shader does the same arithmetic in windows.ts (its mod/floor
 * decoding is this function, line for line).
 */
export function packLayout({ pitch, groupBays, balconyEvery, style, palette }: Layout): number {
  const pitchBits = Math.round(((pitch - BAY_PITCH.min) / BAY_PITCH.range) * 16383)
  const baysBits = groupBays - GROUP_BAYS[0]
  const layoutBits = layoutIndex(style)
  const cadenceBits = balconyEvery - BALCONY_EVERY[0]
  const finBits = style > 0.55 ? 1 : 0
  return (pitchBits | (baysBits << 14) | (layoutBits << 16) | (cadenceBits << 19) | (finBits << 20) | (palette << 21)) >>> 0
}

/** What `packLayout`'s integer stands for. `style` is the middle of the band the layout index picked. */
export function unpackLayout(bits: number): Layout {
  const pitch = BAY_PITCH.min + BAY_PITCH.range * ((bits & 0x3fff) / 16383)
  const groupBays = GROUP_BAYS[0]! + ((bits >>> 14) & 3)
  const layout = (bits >>> 16) & 7
  const balconyEvery = BALCONY_EVERY[0]! + ((bits >>> 19) & 1)
  const palette = (bits >>> 21) & 7
  // The style the index came from is anywhere in its band; its middle is what the shader's `style` variable was for.
  const style = Math.min(0.999, (layout + 0.5) / LAYOUTS)
  return { pitch, groupBays, balconyEvery, style, palette }
}

/** Whether the layout's building has the painted stairwell fin (bit 20). */
export const hasFin = (bits: number): boolean => ((bits >>> 20) & 1) === 1
