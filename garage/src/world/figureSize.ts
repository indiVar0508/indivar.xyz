// A figure's own metres (M3 PE1fix 5): the numbers the geometry (peopleFigure.ts) and the bake (tools/world/people.ts) must
// agree on. The bake seats a sitter by its thigh's length, so how far a sitter's legs reach forward of its seat cannot be
// the renderer's private business: if the two drift apart, the shins go back inside the sitting wall's cap. Kept in a
// module with no imports so the bake does not pull three (and a geometry library) in to read one number.

/** The height the figures are built at (m): an instance's vertical scale is its own height over this. */
export const FIGURE_HEIGHT = 1.7;

/**
 * How far forward of its seat a sitter's legs reach *below the seat's top* (m, at FIGURE_HEIGHT): the rear of the shin where
 * it leaves the cap, and the whole shoe under it. A seat placed at the edge the sitter faces must sit this far inside it —
 * scaled by the figure's height — or the shin and the shoe are buried in the wall's promenade-side face.
 */
export const SIT_REACH = 0.28;
