// readRig's surfaces as one glTF primitive in Raw Front's axes, for the glTF writer (gltf.js).
import { modelPoint, modelDirection } from './axes.js'
import { cross, dot } from '../mapview/math.js'

// `surfaces` as one primitive in Raw Front's axes, each triangle turned to face the way its corners' normals do; with
// `isSkinned`, each corner's joints and weights too, its weights made to add up to 1 and an unused joint its first.
export function merge(surfaces, { isSkinned = false } = {}) {
  const out = { positions: [], normals: [], uvs: [], indices: [], ...(isSkinned && { joints: [], weights: [] }) }
  for (const s of surfaces) {
    const base = out.positions.length / 3
    const corners = s.positions.length / 3
    for (let v = 0; v < corners; v++) {
      out.positions.push(...modelPoint(s.positions.slice(v * 3, v * 3 + 3)))
      out.normals.push(...modelDirection(s.normals.slice(v * 3, v * 3 + 3)))
      if (!isSkinned) continue
      const weights = s.skinWeights.slice(v * 4, v * 4 + 4).map((w) => Math.max(0, w))
      const total = weights.reduce((sum, w) => sum + w, 0) || 1
      out.joints.push(...s.skinIndices.slice(v * 4, v * 4 + 4).map((joint, k) => (weights[k] ? joint : s.skinIndices[v * 4])))
      out.weights.push(...weights.map((w) => w / total))
    }
    out.uvs.push(...s.uvs)
    for (let t = 0; t < s.indices.length; t += 3) {
      const [a, b, c] = s.indices.slice(t, t + 3)
      const turned = facesAway(s.positions, s.normals, a, b, c)
      out.indices.push(base + a, base + (turned ? c : b), base + (turned ? b : c))
    }
  }
  return out
}

// Whether the triangle a, b, c, counterclockwise, faces away from its corners' normals.
function facesAway(positions, normals, a, b, c) {
  const point = (i) => positions.slice(i * 3, i * 3 + 3)
  const [pa, pb, pc] = [point(a), point(b), point(c)]
  const facing = cross([pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]], [pc[0] - pa[0], pc[1] - pa[1], pc[2] - pa[2]])
  let along = 0
  for (const i of [a, b, c]) along += dot(facing, normals.slice(i * 3, i * 3 + 3))
  return along < 0
}
