// An xmodel as a static prop: its first LOD in its bind pose, one mesh a material, each image a PNG beside it.
import { join } from 'node:path'
import { readRig } from '../shared/xmodel.js'
import { Gltf } from './gltf.js'
import { materials } from './images.js'
import { modelPoint, modelDirection } from './axes.js'

// The prop's name of the xmodel `xmodel` (xmodel/prop_barrel_benzin): its name after xmodel/, in lowercase letters,
// digits and _.
export const propName = (xmodel) => xmodel.replace(/^xmodel\//i, '').toLowerCase().replace(/[^a-z0-9]/g, '_')

// Writes `folder/<name>.gltf` of the xmodel `xmodel`, its drawn meshes stopping nothing, as a map's collision comes
// from its brushes. Gives the files written and the materials it skipped, or null when the model is missing.
export function writeStaticModel(xmodel, folder, search) {
  const rig = readRig([xmodel], search)
  if (!rig) return null
  const name = propName(xmodel)
  const gltf = new Gltf('rawfrontexport')
  const { drawn, files } = materials(search, folder)
  const skipped = new Set()
  const byMaterial = Map.groupBy(rig.surfaces, (s) => s.material)
  for (const [material, surfaces] of byMaterial) {
    const look = drawn(material)
    if (look.skip) { skipped.add(`${material} (${look.skip})`); continue }
    const merged = merge(surfaces)
    const index = gltf.material(look)
    const mesh = gltf.mesh(material, [{ ...merged, material: index }])
    gltf.node({ name: material, mesh, extras: { solid: false } })
  }
  return { files: [...gltf.write(join(folder, `${name}.gltf`)), ...files], skipped: [...skipped] }
}

// `surfaces` as one primitive in Raw Front's axes, each triangle turned to face the way its corners' normals do.
function merge(surfaces) {
  const out = { positions: [], normals: [], uvs: [], indices: [] }
  for (const s of surfaces) {
    const base = out.positions.length / 3
    const corners = s.positions.length / 3
    for (let v = 0; v < corners; v++) {
      out.positions.push(...modelPoint(s.positions.slice(v * 3, v * 3 + 3)))
      out.normals.push(...modelDirection(s.normals.slice(v * 3, v * 3 + 3)))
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
  const p = (i) => positions.slice(i * 3, i * 3 + 3)
  const [pa, pb, pc] = [p(a), p(b), p(c)]
  const u = [pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]]
  const v = [pc[0] - pa[0], pc[1] - pa[1], pc[2] - pa[2]]
  const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
  let along = 0
  for (const i of [a, b, c]) along += n[0] * normals[i * 3] + n[1] * normals[i * 3 + 1] + n[2] * normals[i * 3 + 2]
  return along < 0
}
