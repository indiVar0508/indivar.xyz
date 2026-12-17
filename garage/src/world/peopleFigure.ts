// The promenade's people as geometry (M3 PE1): low-poly figures built here in code, 165–200 triangles each, in four poses —
// sitting on the wall, standing at it, walking and jogging — and three parts each, because one instanced Lambert draw holds
// ONE colour per instance (src/world/People.tsx): the skin (head, neck, hands, and the hair as a dark multiple of it), the
// upper garment, and the lower garment. The bake (tools/world/people.ts) decides who stands where, which colour each
// garment is and how big the figure is; this module only makes the shapes.
//
// The figure is built facing -z (the world's heading convention: `forward(yaw)` is (-sin yaw, -cos yaw)), its feet at y = 0
// — a sitter's are its seat, on the wall's cap — and 1.7 m tall, so an instance's scale is its height over 1.7.
//
// The limbs are 6-sided open-ended prisms (12 triangles a segment) and the head and hair icosahedra (20 each).

import { BufferGeometry, Float32BufferAttribute } from 'three'
import { blob, box, mergePainted, paint, rod, type Vec } from './lowpoly'

/** The height the figures are built at (m): an instance's vertical scale is its own height over this. */
export const FIGURE_HEIGHT = 1.7
/** The hair's share of the skin's colour: a near-black cap whatever the person's skin, and no fourth draw. */
export const HAIR_SHADE = 0.11

/** The joints a pose is built from. */
type Skeleton = {
  shoulderY: number
  headY: number
  headZ: number
  legs: [{ hip: Vec; knee: Vec; ankle: Vec }, { hip: Vec; knee: Vec; ankle: Vec }]
  arms: [{ shoulder: Vec; elbow: Vec; hand: Vec }, { shoulder: Vec; elbow: Vec; hand: Vec }]
  torso: { waist: Vec; chest: Vec }
  pelvis: Vec
}

/** The four poses' skeletons, in the figure's own metres (1.7 m tall, facing -z, feet — or the sitter's seat — at 0). */
function skeleton(pose: number): Skeleton {
  const x = 0.1
  if (pose === 0) {
    // Sitting on the wall's cap: the seat is the origin, the thighs run forward (-z), the shins hang over the side.
    return {
      shoulderY: 0.57,
      headY: 0.76,
      headZ: -0.02,
      torso: { waist: [0, 0.2, 0], chest: [0, 0.55, -0.01] },
      pelvis: [0, 0.16, 0.01],
      legs: [
        { hip: [-x, 0.13, 0], knee: [-x - 0.01, 0.1, -0.34], ankle: [-x - 0.01, -0.24, -0.38] },
        { hip: [x, 0.13, 0], knee: [x + 0.01, 0.1, -0.34], ankle: [x + 0.01, -0.24, -0.38] },
      ],
      arms: [
        { shoulder: [-0.19, 0.54, 0], elbow: [-0.2, 0.4, -0.12], hand: [-0.17, 0.3, -0.26] },
        { shoulder: [0.19, 0.54, 0], elbow: [0.2, 0.4, -0.12], hand: [0.17, 0.3, -0.26] },
      ],
    }
  }
  if (pose === 2) {
    // Walking: one leg forward, one back, the arms opposite.
    return {
      shoulderY: 1.36,
      headY: 1.58,
      headZ: -0.01,
      torso: { waist: [0, 0.9, 0], chest: [0, 1.33, -0.01] },
      pelvis: [0, 0.88, 0],
      legs: [
        { hip: [-x, 0.86, 0], knee: [-x, 0.47, -0.14], ankle: [-x + 0.01, 0.07, -0.22] },
        { hip: [x, 0.86, 0], knee: [x, 0.46, 0.1], ankle: [x - 0.01, 0.06, 0.16] },
      ],
      arms: [
        { shoulder: [-0.2, 1.34, 0], elbow: [-0.22, 1.1, 0.09], hand: [-0.22, 0.88, 0.16] },
        { shoulder: [0.2, 1.34, 0], elbow: [0.22, 1.1, -0.08], hand: [0.22, 0.88, -0.14] },
      ],
    }
  }
  if (pose === 3) {
    // Jogging: a forward lean, the knees well up, the elbows bent.
    return {
      shoulderY: 1.3,
      headY: 1.5,
      headZ: -0.1,
      torso: { waist: [0, 0.88, 0], chest: [0, 1.27, -0.08] },
      pelvis: [0, 0.86, -0.01],
      legs: [
        { hip: [-x, 0.84, -0.01], knee: [-x, 0.42, -0.22], ankle: [-x + 0.01, 0.14, -0.3] },
        { hip: [x, 0.84, -0.01], knee: [x, 0.4, 0.16], ankle: [x + 0.01, 0.2, 0.3] },
      ],
      arms: [
        { shoulder: [-0.2, 1.27, -0.07], elbow: [-0.21, 1.06, -0.24], hand: [-0.17, 1.2, -0.34] },
        { shoulder: [0.2, 1.27, -0.07], elbow: [0.21, 1.06, 0.1], hand: [0.17, 1.2, 0.22] },
      ],
    }
  }
  // Standing: a straight figure, hands at its sides.
  return {
    shoulderY: 1.36,
    headY: 1.58,
    headZ: 0,
    torso: { waist: [0, 0.9, 0], chest: [0, 1.33, 0] },
    pelvis: [0, 0.88, 0],
    legs: [
      { hip: [-x, 0.86, 0], knee: [-x - 0.005, 0.46, -0.01], ankle: [-x, 0.06, 0] },
      { hip: [x, 0.86, 0], knee: [x + 0.005, 0.46, 0.01], ankle: [x, 0.06, 0] },
    ],
    arms: [
      { shoulder: [-0.2, 1.34, 0], elbow: [-0.22, 1.12, 0.01], hand: [-0.23, 0.9, 0.02] },
      { shoulder: [0.2, 1.34, 0], elbow: [0.22, 1.12, 0.01], hand: [0.23, 0.9, 0.02] },
    ],
  }
}

/** One pose's parts: the skin (with the hair, a dark multiple of it), the upper garment and the lower garment. */
export type FigureParts = { skin: BufferGeometry; top: BufferGeometry; bottom: BufferGeometry }

/** The three geometries of a pose. They are the same for every instance; only the instance's colour, size and place differ. */
export function figureParts(pose: number): FigureParts {
  const joints = skeleton(pose)
  const skin: [BufferGeometry, number][] = []
  const top: [BufferGeometry, number][] = []
  const bottom: [BufferGeometry, number][] = []
  // The head, the neck and the hair (the hair a dark multiple of the skin's own colour, so it stays dark on every skin).
  skin.push([blob(0.105, [0, joints.headY, joints.headZ], [1, 1.12, 0.95]), 1])
  skin.push([rod([0, joints.shoulderY - 0.01, joints.headZ * 0.5], [0, joints.headY - 0.08, joints.headZ], 0.055, 0.05, 6), 1])
  const hair = blob(0.108, [0, joints.headY + 0.012, joints.headZ + 0.012], [1.04, 1.02, 1.02])
  // A cap, not a helmet: the lower half of the hair is flattened onto the head (it would sit inside it and z-fight there).
  const position = hair.getAttribute('position')
  for (let i = 0; i < position.count; i++) position.setY(i, Math.max(position.getY(i), joints.headY - 0.015))
  hair.setAttribute('position', new Float32BufferAttribute(position.array as Float32Array, 3))
  skin.push([hair, HAIR_SHADE])
  // The torso, then the sleeved upper arms and the bare forearms and hands.
  top.push([rod([joints.torso.waist[0], joints.torso.waist[1] - 0.02, joints.torso.waist[2]], joints.torso.chest, 0.145, 0.175, 6), 1])
  for (const arm of joints.arms) {
    top.push([rod(arm.shoulder, arm.elbow, 0.062, 0.05, 6), 1])
    skin.push([rod(arm.elbow, arm.hand, 0.05, 0.04, 6), 1])
    skin.push([box([0.07, 0.085, 0.06], [arm.hand[0], arm.hand[1] - 0.03, arm.hand[2]]), 1])
  }
  // The hips, the legs and the shoes.
  bottom.push([rod([joints.pelvis[0], joints.pelvis[1] - 0.06, joints.pelvis[2]], [joints.pelvis[0], joints.pelvis[1] + 0.05, joints.pelvis[2]], 0.145, 0.14, 6), 1])
  for (const leg of joints.legs) {
    bottom.push([rod(leg.hip, leg.knee, 0.088, 0.068, 6), 1])
    bottom.push([rod(leg.knee, leg.ankle, 0.068, 0.05, 6), 1])
    bottom.push([box([0.09, 0.07, 0.23], [leg.ankle[0], leg.ankle[1] + 0.035, leg.ankle[2] - 0.06]), 1])
  }
  return { skin: mergePainted(skin), top: mergePainted(top), bottom: mergePainted(bottom) }
}

/** The promenade's furniture (tools/world/people.ts places it), each a merged white geometry so the instance's colour is
 *  the whole piece: a slatted bench of dark green painted wood on two concrete end frames, and a covered dustbin. */
export function furnitureParts(): { bench: BufferGeometry; bin: BufferGeometry } {
  const bench = [
    ...[0, 1, 2].map((k) => box([1.7, 0.045, 0.14], [0, 0.44, -0.1 + k * 0.16])),
    ...[0, 1].map((k) => box([1.7, 0.09, 0.04], [0, 0.62 + k * 0.16, 0.2])),
    ...[0.7, -0.7].map((x) => box([0.06, 0.44, 0.42], [x, 0.22, 0])),
    ...[0.7, -0.7].map((x) => box([0.06, 0.5, 0.05], [x, 0.66, 0.2])),
  ] satisfies BufferGeometry[]
  const bin = [box([0.44, 0.78, 0.44], [0, 0.39, 0]), box([0.48, 0.06, 0.48], [0, 0.8, 0])] satisfies BufferGeometry[]
  return { bench: mergePainted(bench.map((geometry) => [geometry, 1] as [BufferGeometry, number])), bin: mergePainted(bin.map((geometry) => [geometry, 1] as [BufferGeometry, number])) }
}

/** Paints a geometry's vertices one flat value: exported for the tests that count a figure's triangles. */
export { paint }
