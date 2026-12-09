// Rigs of CoD xmodels (readRig's) as skinned glTF: their bones as joints, their surfaces bound at a pose, and xanims
// as animations, played as mapview's skin.js plays them. Poses are worked out in CoD's axes and inches, then written
// in Raw Front's.
import { dirname } from 'node:path'
import { Gltf } from './gltf.js'
import { materials } from './materials.js'
import { merge } from './model.js'
import { modelPoint } from './axes.js'

const IDENTITY = [0, 0, 0, 1]

// A CoD model's rotation in Raw Front's axes: its vector part turned as a point is, (x, y, z) to (y, z, x).
export const modelQuaternion = ([x, y, z, w]) => [y, z, x, w]

// `rig` with each surface's normals as readRig read them, from each vertex's first bone, so they can be posed again.
export function withLocalNormals(rig) {
  const bind = poseAt(rig.bones, null, 0)
  const surfaces = rig.surfaces.map((s) => {
    const localNormals = []
    for (let v = 0; v < s.positions.length / 3; v++) {
      localNormals.push(...rotate(conjugate(bind[s.skinIndices[v * 4]].rotation), s.normals.slice(v * 3, v * 3 + 3)))
    }
    return { ...s, localNormals }
  })
  return { bones: rig.bones, surfaces }
}

// `attached`'s bones hung by their roots from `rig`'s bone `attachTo`, as a gun hangs from the hands' tag_weapon, and
// both rigs' surfaces (withLocalNormals') bound to them.
export function joinRigs(rig, attached, attachTo) {
  const first = rig.bones.length
  const at = rig.bones.findIndex((b) => b.name === attachTo)
  return {
    bones: [...rig.bones, ...attached.bones.map((b) => ({ ...b, parent: b.parent < 0 ? at : b.parent + first }))],
    surfaces: [...rig.surfaces, ...attached.surfaces.map((s) => ({ ...s, skinIndices: s.skinIndices.map((i) => i + first) }))],
  }
}

// Each bone's turn and place from its parent, `{ rotation, translation }`, at `frame` of `anim` (none: the rig's own
// pose). An xanim's rotation replaces a bone's own; its translation is an offset from the bone's place in the model
// file (`fileOffset`). A bone the animation leaves alone keeps its place in the rig.
export function localPoseAt(bones, anim, frame) {
  const keyed = new Map((anim?.bones ?? []).map((b) => [b.name, b]))
  return bones.map((bone) => {
    const track = keyed.get(bone.name)
    const rotation = track?.rotations ? keyAt(track.rotations, frame, 4) : bone.rotation
    const delta = track?.translations && keyAt(track.translations, frame, 3)
    return { rotation, translation: delta ? add(delta, bone.fileOffset) : bone.offset }
  })
}

// localPoseAt's pose from the model's origin.
export function poseAt(bones, anim, frame) {
  const local = localPoseAt(bones, anim, frame)
  const world = []
  bones.forEach((bone, i) => world.push(bone.parent < 0 ? local[i] : compose(world[bone.parent], local[i])))
  return world
}

// The value of `keys` (`size` numbers each) at `frame`, between the keys around it: rotations by slerp, as three.js
// plays a quaternion track, the rest linearly.
export function keyAt({ frames, values }, frame, size) {
  const value = (i) => values.slice(i * size, i * size + size)
  const next = frames.findIndex((f) => f >= frame)
  if (next < 0) return value(frames.length - 1)
  if (next === 0 || frames[next] === frame) return value(next)
  const share = (frame - frames[next - 1]) / (frames[next] - frames[next - 1])
  return size === 4 ? slerp(value(next - 1), value(next), share) : value(next - 1).map((v, k) => v + (value(next)[k] - v) * share)
}

// Writes `path` (.gltf) of the rig `bones` and `surfaces` (withLocalNormals'), one mesh a material, its images as PNGs
// beside it:
// - the joints are the bones some vertex follows, their parents, and those `keep` names; every one rests and is bound
//   at the first frame of `bindAnim`, or where the rig puts it without one. Each vertex is bound where its bones put
//   it there, as the game skins it: the average of its place from each bone, by weight;
// - a surface whose vertices all follow one bone that `rigid` names hangs from its joint as a mesh of its own, as a
//   weapon's part does; the rest are skinned;
// - `markers` are empty nodes, each `{ name, bone, translation, rotation }` from its bone in CoD's inches, hung from
//   the joint nearest above it, as it lies at the bind;
// - each of `clips`, `{ name, anim, view }`, is an animation; `view` holds the first bone at that turn and place
//   through it.
// Gives the files written, the joints' names and the materials it skipped, each with why.
export function writeSkinned(path, { bones, surfaces, markers = [], clips = [], bindAnim = null, keep = [], rigid = [] }, search) {
  const bind = poseAt(bones, bindAnim, 0)
  const bindLocal = localPoseAt(bones, bindAnim, 0)
  const isKept = keptBones(bones, surfaces, keep)
  const kept = bones.map((_, i) => i).filter((i) => isKept[i])
  const joint = new Map(kept.map((i, index) => [i, index]))

  const gltf = new Gltf()
  const nodes = kept.map((i) => gltf.node({ name: bones[i].name, ...inRawFront(bindLocal[i]) }, { root: bones[i].parent < 0 }))
  const children = new Map(kept.map((i) => [i, []]))
  for (const i of kept) if (bones[i].parent >= 0) children.get(bones[i].parent).push(nodes[joint.get(i)])
  for (const marker of markers) {
    const bone = bones.findIndex((b) => b.name === marker.bone)
    let above = bone
    while (!isKept[above]) above = bones[above].parent
    const placed = compose(bind[bone], { rotation: marker.rotation ?? IDENTITY, translation: marker.translation ?? [0, 0, 0] })
    children.get(above).push(gltf.node({ name: marker.name, ...inRawFront(compose(invert(bind[above]), placed)) }, { root: false }))
  }
  const skin = gltf.skin(nodes, kept.flatMap((i) => columns(invert(inRawFront(bind[i])))))
  const { look, files } = materials(search, dirname(path))
  const skipped = new Set()
  for (const [material, group] of Map.groupBy(surfaces, (s) => s.material)) {
    const drawn = look(material)
    if (drawn.skip) {
      if (drawn.skip !== 'tool') skipped.add(`${material}: ${drawn.why ?? drawn.skip}`)
      continue
    }
    const gltfMaterial = gltf.material({ ...drawn, doubleSided: drawn.alpha !== 'OPAQUE' })
    const [held, bent] = partition(group, (s) => s.bone >= 0 && rigid.includes(bones[s.skinIndices[0]].name))
    for (const [bone, surfacesOfBone] of Map.groupBy(held, (s) => s.skinIndices[0])) {
      const local = surfacesOfBone.map((s) => ({ ...s, positions: s.bonePositions.filter((_, k) => k % 12 < 3), normals: s.localNormals }))
      const mesh = gltf.mesh(`${material}_${bones[bone].name}`, [{ ...merge(local), material: gltfMaterial }])
      if (mesh !== null) children.get(bone).push(gltf.node({ name: `${material}_${bones[bone].name}`, mesh }, { root: false }))
    }
    const posed = bent.map((s) => bound(s, bind, joint))
    const mesh = gltf.mesh(material, [{ ...merge(posed, { isSkinned: true }), material: gltfMaterial }])
    if (mesh !== null) gltf.node({ name: material, mesh, skin })
  }
  for (const [i, list] of children) if (list.length) gltf.json.nodes[nodes[joint.get(i)]].children = list

  for (const { name, anim, view } of clips) {
    const end = Math.max(1, anim.frames - 1)
    const times = (frames) => frames.map((f) => f / anim.fps)
    const channels = []
    for (const track of anim.bones) {
      const i = bones.findIndex((b) => b.name === track.name)
      if (!isKept[i] || (i === 0 && view)) continue
      if (track.rotations) {
        const keys = lasting(track.rotations, end, 4)
        channels.push({ node: nodes[joint.get(i)], path: 'rotation', times: times(keys.frames), values: chunks(keys.values, 4).flatMap(modelQuaternion) })
      }
      if (track.translations) {
        const keys = lasting(track.translations, end, 3)
        const values = chunks(keys.values, 3).flatMap((delta) => modelPoint(add(delta, bones[i].fileOffset)))
        channels.push({ node: nodes[joint.get(i)], path: 'translation', times: times(keys.frames), values })
      }
    }
    if (view) {
      const held = inRawFront(view)
      channels.push({ node: nodes[0], path: 'rotation', times: times([0, end]), values: [...held.rotation, ...held.rotation] })
      channels.push({ node: nodes[0], path: 'translation', times: times([0, end]), values: [...held.translation, ...held.translation] })
    }
    gltf.animation(name, channels)
  }
  return { files: [...(gltf.write(path) ?? []), ...files], joints: kept.map((i) => bones[i].name), skipped: [...skipped] }
}

// Whether each bone is a joint: one some vertex follows, one above it, or one `keep` names.
function keptBones(bones, surfaces, keep) {
  const isKept = bones.map((b) => keep.includes(b.name))
  for (const s of surfaces) s.skinIndices.forEach((bone, slot) => { if (s.skinWeights[slot] > 0) isKept[bone] = true })
  for (let i = bones.length - 1; i >= 0; i--) if (isKept[i] && bones[i].parent >= 0) isKept[bones[i].parent] = true
  return isKept
}

// Surface `s` bound at the pose `bind`: each vertex where its bones put it, its normal turned with its first bone,
// its bones as `joint` numbers them.
function bound(s, bind, joint) {
  const positions = []
  const normals = []
  for (let v = 0; v < s.positions.length / 3; v++) {
    const at = [0, 0, 0]
    let total = 0
    for (let slot = v * 4; slot < v * 4 + 4; slot++) {
      const weight = s.skinWeights[slot]
      if (!(weight > 0)) continue
      const pose = bind[s.skinIndices[slot]]
      const from = add(rotate(pose.rotation, s.bonePositions.slice(slot * 3, slot * 3 + 3)), pose.translation)
      for (let k = 0; k < 3; k++) at[k] += from[k] * weight
      total += weight
    }
    positions.push(...at.map((x) => x / (total || 1)))
    normals.push(...rotate(bind[s.skinIndices[v * 4]].rotation, s.localNormals.slice(v * 3, v * 3 + 3)))
  }
  return { ...s, positions, normals, skinIndices: s.skinIndices.map((bone) => joint.get(bone) ?? 0) }
}

// `list` split by `test`: those it holds for, then the rest.
function partition(list, test) {
  return [list.filter(test), list.filter((item) => !test(item))]
}

// `keys` holding their last value to frame `end`, so every channel lasts as long as its animation.
function lasting(keys, end, size) {
  if (keys.frames.at(-1) >= end) return keys
  return { frames: [...keys.frames, end], values: [...keys.values, ...keys.values.slice(-size)] }
}

function inRawFront({ rotation, translation }) {
  return { rotation: modelQuaternion(rotation), translation: modelPoint(translation) }
}

// A rigid transform as a 4×4 matrix's 16 numbers, column by column.
function columns({ rotation: [x, y, z, w], translation: [tx, ty, tz] }) {
  return [
    1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w), 0,
    2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w), 0,
    2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y), 0,
    tx, ty, tz, 1,
  ]
}

export const compose = (a, b) => ({ rotation: multiply(a.rotation, b.rotation), translation: add(rotate(a.rotation, b.translation), a.translation) })

export function invert({ rotation, translation }) {
  const back = conjugate(rotation)
  return { rotation: back, translation: rotate(back, translation).map((x) => -x) }
}

const conjugate = ([x, y, z, w]) => [-x, -y, -z, w]
const chunks = (values, size) => Array.from({ length: values.length / size }, (_, i) => values.slice(i * size, i * size + size))
const add = (a, b) => a.map((x, k) => x + b[k])

function multiply([ax, ay, az, aw], [bx, by, bz, bw]) {
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ]
}

export function rotate([qx, qy, qz, qw], [x, y, z]) {
  const tx = 2 * (qy * z - qz * y)
  const ty = 2 * (qz * x - qx * z)
  const tz = 2 * (qx * y - qy * x)
  return [x + qw * tx + qy * tz - qz * ty, y + qw * ty + qz * tx - qx * tz, z + qw * tz + qx * ty - qy * tx]
}

function slerp(a, b, share) {
  const dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]
  const to = dot < 0 ? b.map((x) => -x) : b
  const cos = Math.abs(dot)
  if (cos > 0.9995) {
    const mixed = a.map((x, k) => x + (to[k] - x) * share)
    const length = Math.hypot(...mixed)
    return mixed.map((x) => x / length)
  }
  const angle = Math.acos(cos)
  const [fromA, fromB] = [Math.sin((1 - share) * angle), Math.sin(share * angle)].map((w) => w / Math.sin(angle))
  return a.map((x, k) => x * fromA + to[k] * fromB)
}
