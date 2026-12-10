// readRig's surfaces as one glTF primitive in Raw Front's axes, for the glTF writer (gltf.js).
import { modelPoint, modelDirection } from './axes.js'

// `surfaces` as one primitive in Raw Front's axes, each triangle facing as CoD2 culls it, by its winding alone: an
// xmodel winds a triangle's front clockwise, glTF counterclockwise. Its normals stay as they are, though some point the
// other way: oma_sas_playermodel's do on a third of its triangles, which faced in and were culled when they were turned
// to face its normals. With `isSkinned`, each corner's joints and weights too, its weights made to add up to 1 and an
// unused joint its first.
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
      out.indices.push(base + a, base + c, base + b)
    }
  }
  return out
}
