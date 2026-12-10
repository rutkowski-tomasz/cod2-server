// The joints of CoD2's first-person hands and of its characters, by Raw Front's names, for the `.skeleton.jsonc` a
// skinned glTF of them goes with (`concepts/characters/skeleton-file.md`).

const SIDES = [['l', 'le'], ['r', 'ri']]
const FINGERS = [['thumb', 'thumb'], ['index', 'index'], ['middle', 'mid'], ['ring', 'ring'], ['little', 'pinky']]

// The hands' joints: viewmodel hands number a finger's joints from 0 at its root, as j_index_le_0, and their last,
// j_index_le_3, is its tip, which no joint of Raw Front's is.
export function handsSkeleton() {
  const joints = { is_arms_only: true }
  for (const [side, cod] of SIDES) {
    joints[`upper_arm_${side}`] = `j_shoulder_${cod}`
    joints[`lower_arm_${side}`] = `j_elbow_${cod}`
    joints[`hand_${side}`] = `j_wrist_${cod}`
    for (const [finger, codFinger] of FINGERS) for (let n = 1; n <= 3; n++) joints[`${finger}_${n}_${side}`] = `j_${codFinger}_${cod}_${n - 1}`
  }
  return joints
}

// A character's joints, of a body with the joints `bones`: the same in every CoD2 body (playerbody_*, the zombies'),
// its fingers numbered from 1. A hand with no wrist joint, its fingers hung from the elbow, as nL's zombie's and
// zk_gho's left, is the wrist's twist joint, which sits a few centimetres short of the wrist, as Raw Front's import
// refuses a body without a hand. CoD2 moves no such hand by its wrist, so a wrist turn now turns the twist joint's
// skin alone, the fingers still on the elbow.
export function bodySkeleton(bones) {
  const joints = { hips: 'pelvis', spine: 'j_spine2', chest: 'j_spine3', upper_chest: 'j_spine4', neck: 'j_neck', head: 'j_head' }
  for (const [side, cod] of SIDES) {
    joints[`shoulder_${side}`] = `j_clavicle_${cod}`
    joints[`upper_arm_${side}`] = `j_shoulder_${cod}`
    joints[`lower_arm_${side}`] = `j_elbow_${cod}`
    const hasWrist = bones.includes(`j_wrist_${cod}`) || !bones.includes(`j_wristtwist_${cod}`)
    joints[`hand_${side}`] = hasWrist ? `j_wrist_${cod}` : `j_wristtwist_${cod}`
    for (const [finger, codFinger] of FINGERS) for (let n = 1; n <= 3; n++) joints[`${finger}_${n}_${side}`] = `j_${codFinger}_${cod}_${n}`
    joints[`upper_leg_${side}`] = `j_hip_${cod}`
    joints[`lower_leg_${side}`] = `j_knee_${cod}`
    joints[`foot_${side}`] = `j_ankle_${cod}`
    joints[`toes_${side}`] = `j_ball_${cod}`
  }
  return joints
}

// `joints` as a .skeleton.jsonc's text.
export const skeletonFile = (joints) => `${JSON.stringify(joints, null, 2)}\n`
