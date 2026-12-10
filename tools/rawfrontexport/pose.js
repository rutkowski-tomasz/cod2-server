// Poses of CoD rigs (readRig's bones) and xanims, in CoD's axes and inches: each bone's turn, a quaternion
// [x, y, z, w], and place, `{ rotation, translation }`.

// Each bone's turn and place from its parent at `frame` of `anim` (none: the rig's own pose). An xanim's rotation
// replaces a bone's own; its translation is an offset from the bone's place in the model file (`fileOffset`). A bone
// the animation leaves alone keeps its place in the rig.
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

export const compose = (a, b) => ({ rotation: multiply(a.rotation, b.rotation), translation: add(rotate(a.rotation, b.translation), a.translation) })

export function invert({ rotation, translation }) {
  const back = conjugate(rotation)
  return { rotation: back, translation: rotate(back, translation).map((x) => -x) }
}

// The turn `turn`, degrees about x, then y, then z, as Raw Front's `animation_source::turn_of` reads them: about z,
// then y, then x, each about the axes the one before left.
export function turnOf(turn) {
  const [x, y, z] = turn.map((degrees) => (degrees * Math.PI) / 360)
  const about = (axis, half) => ({ rotation: axis.map((k) => k * Math.sin(half)).concat(Math.cos(half)), translation: [0, 0, 0] })
  return compose(compose(about([0, 0, 1], z), about([0, 1, 0], y)), about([1, 0, 0], x))
}

// The degrees about x, then y, then z of the turn `rotation`, as turnOf takes them.
export function degreesOf([x, y, z, w]) {
  const degrees = (radians) => (radians * 180) / Math.PI
  return [
    degrees(Math.atan2(2 * (w * x + y * z), 1 - 2 * (x * x + y * y))),
    degrees(Math.asin(Math.max(-1, Math.min(1, 2 * (w * y - z * x))))),
    degrees(Math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z))),
  ]
}

export const conjugate = ([x, y, z, w]) => [-x, -y, -z, w]
export const add = (a, b) => a.map((x, k) => x + b[k])

export function rotate([qx, qy, qz, qw], [x, y, z]) {
  const tx = 2 * (qy * z - qz * y)
  const ty = 2 * (qz * x - qx * z)
  const tz = 2 * (qx * y - qy * x)
  return [x + qw * tx + qy * tz - qz * ty, y + qw * ty + qz * tx - qx * tz, z + qw * tz + qx * ty - qy * tx]
}

function multiply([ax, ay, az, aw], [bx, by, bz, bw]) {
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ]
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
