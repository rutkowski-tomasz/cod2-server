// An xmodel as a static prop: its first LOD in its bind pose, one mesh a material, each image a PNG beside it.
import { join } from 'node:path'
import { readRig } from '../shared/xmodel.js'
import { Gltf } from './gltf.js'
import { materials } from './materials.js'
import { assetName } from './names.js'
import { modelPoint, modelDirection } from './axes.js'
import { cross, dot } from '../mapview/math.js'

// The prop's name of the xmodel `xmodel` (xmodel/prop_barrel_benzin): its name after xmodel/, as an asset's.
export const propName = (xmodel) => assetName(xmodel.replace(/^xmodel\//i, ''))

// Writes `folder/<name>.gltf` of the xmodel `xmodel`, its drawn meshes stopping nothing, as a map's collision comes
// from its brushes; its see-through materials drawn from both sides, as CoD2 draws a model's. Gives the files written,
// the materials it skipped, each with why, and whether it draws anything; null when the model is missing.
export function writeStaticModel(xmodel, folder, search) {
  const rig = readRig([xmodel], search)
  if (!rig) return null
  const gltf = new Gltf()
  const { look, files } = materials(search, folder)
  const skipped = new Set()
  for (const [material, surfaces] of Map.groupBy(rig.surfaces, (s) => s.material)) {
    const drawn = look(material)
    if (drawn.skip) {
      if (drawn.skip !== 'tool') skipped.add(`${material}: ${drawn.why ?? drawn.skip}`)
      continue
    }
    const mesh = gltf.mesh(material, [{ ...merge(surfaces), material: gltf.material({ ...drawn, doubleSided: drawn.alpha !== 'OPAQUE' }) }])
    if (mesh !== null) gltf.node({ name: material, mesh, extras: { solid: false } })
  }
  const written = gltf.write(join(folder, `${propName(xmodel)}.gltf`))
  return { files: [...(written ?? []), ...files], skipped: [...skipped], isDrawn: written !== null }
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
  const point = (i) => positions.slice(i * 3, i * 3 + 3)
  const [pa, pb, pc] = [point(a), point(b), point(c)]
  const facing = cross([pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]], [pc[0] - pa[0], pc[1] - pa[1], pc[2] - pa[2]])
  let along = 0
  for (const i of [a, b, c]) along += dot(facing, normals.slice(i * 3, i * 3 + 3))
  return along < 0
}
