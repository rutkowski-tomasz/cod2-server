// Rigs of CoD xmodels (readRig's) as skinned glTF: their bones as joints, their surfaces bound at a pose, and xanims
// as animations, played as mapview's skin.js plays them. Poses are worked out in CoD's axes and inches, then written
// in Raw Front's.
import { dirname } from 'node:path'
import { Gltf } from './gltf.js'
import { materials } from './materials.js'
import { merge } from './surfaces.js'
import { modelPoint } from './axes.js'
import { localPoseAt, poseAt, compose, invert, rotate, conjugate, add } from './pose.js'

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
// both rigs' surfaces (withLocalNormals') bound to them. A bone of `attached` named as one of `rig`'s is that bone, as
// modelview joins them (mapview/skin.js attachSkinned): saw_mp's gun brings its own tag_view, tag_torso and tag_weapon.
// The joined rig's bones from `rig`'s on are `attached`'s own.
export function joinRigs(rig, attached, attachTo) {
  const bones = [...rig.bones]
  const at = rig.bones.findIndex((b) => b.name === attachTo)
  const index = []
  for (const bone of attached.bones) {
    const same = rig.bones.findIndex((b) => b.name === bone.name)
    index.push(same >= 0 ? same : bones.push({ ...bone, parent: bone.parent < 0 ? at : index[bone.parent] }) - 1)
  }
  return {
    bones,
    surfaces: [...rig.surfaces, ...attached.surfaces.map((s) => ({ ...s, skinIndices: s.skinIndices.map((i) => index[i]) }))],
  }
}

// Writes `path` (.gltf) of the rig `bones` and `surfaces` (withLocalNormals'), one mesh a material, its images as PNGs
// beside it:
// - the joints are the bones some vertex follows, their parents, and those `keep` names; every one rests and is bound
//   at the first frame of `bindAnim`, or where the rig puts it without one. Each vertex is bound where its bones put
//   it there, as the game skins it: the average of its place from each bone, by weight;
// - a surface whose vertices follow only bones `rigid` names hangs from their joints as meshes of their own, as a
//   weapon's parts do, each triangle from the bone its corners follow most (rigidPieces); the rest are skinned;
// - `markers` are empty nodes, each `{ name, bone, translation, rotation }` from its bone in CoD's inches, hung from
//   the joint nearest above it, as it lies at the bind;
// - each of `clips`, `{ name, anim, view }`, is an animation; `view` holds the first bone at that turn and place
//   through it.
// Gives the files written, the joints' names, the materials it skipped, each with why, and those drawn as CoD2's
// `$default`, which no iwd has.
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
  const defaulted = new Set()
  for (const [material, group] of Map.groupBy(surfaces, (s) => s.material)) {
    const drawn = look(material)
    if (drawn.skip) {
      if (drawn.skip !== 'tool') skipped.add(`${material}: ${drawn.why ?? drawn.skip}`)
      continue
    }
    if (drawn.isDefault) defaulted.add(material)
    const gltfMaterial = gltf.material(drawn)
    const [held, bent] = partition(group, (s) => weightedBones(s).every((bone) => rigid.includes(bones[bone].name)))
    for (const [bone, pieces] of Map.groupBy(held.flatMap((s) => rigidPieces(s, bind)), (piece) => piece.bone)) {
      const mesh = gltf.mesh(`${material}_${bones[bone].name}`, [{ ...merge(pieces), material: gltfMaterial }])
      if (mesh !== null) children.get(bone).push(gltf.node({ name: `${material}_${bones[bone].name}`, mesh }, { root: false }))
    }
    const posed = bent.map((s) => bound(s, bind, joint))
    const mesh = gltf.mesh(material, [{ ...merge(posed, { isSkinned: true }), material: gltfMaterial }])
    if (mesh !== null) gltf.node({ name: material, mesh, skin })
  }
  for (const [i, list] of children) if (list.length) gltf.json.nodes[nodes[joint.get(i)]].children = list

  for (const clip of clips) writeClip(gltf, clip, bones, isKept, (i) => nodes[joint.get(i)])
  return { files: [...(gltf.write(path) ?? []), ...files], joints: kept.map((i) => bones[i].name), skipped: [...skipped], defaulted: [...defaulted] }
}

// Adds the animation `name` of `anim` to `gltf`, its channels on the joints `isKept` marks, `nodeOf` giving a bone's
// node; `view`, if given, holds the first bone at that turn and place through it.
function writeClip(gltf, { name, anim, view }, bones, isKept, nodeOf) {
  const end = Math.max(1, anim.frames - 1)
  const times = (frames) => frames.map((f) => f / anim.fps)
  const channels = []
  for (const track of anim.bones) {
    const i = bones.findIndex((b) => b.name === track.name)
    if (!isKept[i] || (i === 0 && view)) continue
    if (track.rotations) {
      const keys = lasting(track.rotations, end, 4)
      channels.push({ node: nodeOf(i), path: 'rotation', times: times(keys.frames), values: chunks(keys.values, 4).flatMap(modelQuaternion) })
    }
    if (track.translations) {
      const keys = lasting(track.translations, end, 3)
      const values = chunks(keys.values, 3).flatMap((delta) => modelPoint(add(delta, bones[i].fileOffset)))
      channels.push({ node: nodeOf(i), path: 'translation', times: times(keys.frames), values })
    }
  }
  if (view) {
    const held = inRawFront(view)
    channels.push({ node: nodeOf(0), path: 'rotation', times: times([0, end]), values: [...held.rotation, ...held.rotation] })
    channels.push({ node: nodeOf(0), path: 'translation', times: times([0, end]), values: [...held.translation, ...held.translation] })
  }
  gltf.animation(name, channels)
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
    positions.push(...boundPosition(s, v, bind))
    normals.push(...boundNormal(s, v, bind))
  }
  return { ...s, positions, normals, skinIndices: s.skinIndices.map((bone) => joint.get(bone) ?? 0) }
}

// Where the pose `bind` puts vertex `v` of surface `s`: the average of its place from each of its bones, by weight.
function boundPosition(s, v, bind) {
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
  return at.map((x) => x / (total || 1))
}

// Vertex `v`'s normal of surface `s` at the pose `bind`, turned with its first bone.
const boundNormal = (s, v, bind) => rotate(bind[s.skinIndices[v * 4]].rotation, s.localNormals.slice(v * 3, v * 3 + 3))

// The bones surface `s`'s vertices follow.
function weightedBones(s) {
  const weighted = new Set()
  s.skinIndices.forEach((bone, slot) => { if (s.skinWeights[slot] > 0) weighted.add(bone) })
  return [...weighted]
}

// Surface `s` as pieces hanging from its bones, `{ bone, positions, normals, uvs, indices }`, each triangle in the
// piece of the bone its corners follow most, its corners where the pose `bind` puts them, from that bone. A piece
// moves with its bone alone: barrett_mp's bolt and magazine share a surface, each vertex on one of them, and a
// minigun barrel's few triangles that bend between two bones keep their bind shape.
export function rigidPieces(s, bind) {
  const pieces = new Map()
  for (let t = 0; t < s.indices.length; t += 3) {
    const corners = s.indices.slice(t, t + 3)
    const weights = new Map()
    for (const v of corners) {
      for (let slot = v * 4; slot < v * 4 + 4; slot++) {
        if (s.skinWeights[slot] > 0) weights.set(s.skinIndices[slot], (weights.get(s.skinIndices[slot]) ?? 0) + s.skinWeights[slot])
      }
    }
    const bone = [...weights].reduce((most, entry) => (entry[1] > most[1] ? entry : most))[0]
    if (!pieces.has(bone)) pieces.set(bone, { bone, positions: [], normals: [], uvs: [], indices: [], corner: new Map() })
    const piece = pieces.get(bone)
    const back = invert(bind[bone])
    for (const v of corners) {
      if (!piece.corner.has(v)) {
        piece.corner.set(v, piece.positions.length / 3)
        piece.positions.push(...add(rotate(back.rotation, boundPosition(s, v, bind)), back.translation))
        piece.normals.push(...rotate(back.rotation, boundNormal(s, v, bind)))
        piece.uvs.push(...s.uvs.slice(v * 2, v * 2 + 2))
      }
      piece.indices.push(piece.corner.get(v))
    }
  }
  return [...pieces.values()].map(({ corner, ...piece }) => piece)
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

const chunks = (values, size) => Array.from({ length: values.length / size }, (_, i) => values.slice(i * size, i * size + size))
