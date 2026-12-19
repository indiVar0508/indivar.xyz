// The clip library's skeleton as this crowd uses it (S2). It is the Quaternius/Universal Animation Library rest rig, kept
// at its own rest pose and proportions: no retargeting maths, so the clips play as their authors made them. Fingers are
// dropped (22 of them); the 23 body bones here are the whole crowd's rig.
//
// The second name on each line is the VRM 1.0 humanoid bone the rig bone corresponds to. That mapping is documentation:
// runek's applyPose/PoseSource (oss/runek/packages/components/src/person/humanoid.ts) also needs per-rig pre/post rotations
// and rest offsets before it could drive this body, so the crowd is NOT yet a runek PoseSource. The table is here so that
// work has its starting point.
//
// The rig faces +Z and its root translation in `walk`/`jog` advances along +Z; the world's figures face -Z, so the renderer
// turns every instance by half a turn about Y (see Pedestrians.tsx).

/** One body bone: the GLB's name, the VRM 1.0 humanoid name, and its parent (-1 for the root). */
export type Bone = { gltf: string; vrm: string; parent: number }

/** The 23 body bones, depth-first, in the order tools/build-people-clips.ts writes into people-clips.bin. */
export const BONES: readonly Bone[] = [
  { gltf: 'root', vrm: '', parent: -1 },
  { gltf: 'pelvis', vrm: 'hips', parent: 0 },
  { gltf: 'spine_01', vrm: 'spine', parent: 1 },
  { gltf: 'spine_02', vrm: 'chest', parent: 2 },
  { gltf: 'spine_03', vrm: 'upperChest', parent: 3 },
  { gltf: 'neck_01', vrm: 'neck', parent: 4 },
  { gltf: 'Head', vrm: 'head', parent: 5 },
  { gltf: 'clavicle_l', vrm: 'leftShoulder', parent: 4 },
  { gltf: 'upperarm_l', vrm: 'leftUpperArm', parent: 7 },
  { gltf: 'lowerarm_l', vrm: 'leftLowerArm', parent: 8 },
  { gltf: 'hand_l', vrm: 'leftHand', parent: 9 },
  { gltf: 'clavicle_r', vrm: 'rightShoulder', parent: 4 },
  { gltf: 'upperarm_r', vrm: 'rightUpperArm', parent: 11 },
  { gltf: 'lowerarm_r', vrm: 'rightLowerArm', parent: 12 },
  { gltf: 'hand_r', vrm: 'rightHand', parent: 13 },
  { gltf: 'thigh_l', vrm: 'leftUpperLeg', parent: 1 },
  { gltf: 'calf_l', vrm: 'leftLowerLeg', parent: 15 },
  { gltf: 'foot_l', vrm: 'leftFoot', parent: 16 },
  { gltf: 'ball_l', vrm: 'leftToes', parent: 17 },
  { gltf: 'thigh_r', vrm: 'rightUpperLeg', parent: 1 },
  { gltf: 'calf_r', vrm: 'rightLowerLeg', parent: 19 },
  { gltf: 'foot_r', vrm: 'rightFoot', parent: 20 },
  { gltf: 'ball_r', vrm: 'rightToes', parent: 21 },
] as const

/** A bone's index by its GLB name, for the figure builder's weights. */
export const BONE = Object.fromEntries(BONES.map((bone, index) => [bone.gltf, index])) as Record<string, number>

/** The clips the promenade needs (the source's `walk_carry` is left out: it is a heavy-box carry, a backward lean with both arms
 *  held out in front, which read as a falling figure on a walker with nothing in the hands), in the order the file stores them. `ground` is how far the clip's root travels (m) in
 *  one cycle, which is what the walkers' playback rate is calibrated against; 0 for a clip that stands still. */
export type ClipMeta = { name: string; loop: boolean }
export const CLIPS: readonly ClipMeta[] = [
  { name: 'idle', loop: true },
  { name: 'idle_talking', loop: true },
  { name: 'idle_phone', loop: true },
  { name: 'idle_arms_crossed', loop: true },
  { name: 'walk', loop: true },
  { name: 'walk_formal', loop: true },
  { name: 'jog', loop: true },
  { name: 'sit', loop: true },
  { name: 'sit_talking', loop: true },
  { name: 'yes', loop: true },
  { name: 'no', loop: true },
] as const
