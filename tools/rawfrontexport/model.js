// An xmodel as a static prop: its first LOD in its bind pose, one mesh a material, each image a PNG beside it.
import { join, dirname } from 'node:path'
import { readRig } from '../shared/xmodel.js'
import { Gltf } from './gltf.js'
import { materials } from './materials.js'
import { assetName } from './names.js'
import { merge } from './surfaces.js'

// The prop's name of the xmodel `xmodel` (xmodel/prop_barrel_benzin): its name after xmodel/, as an asset's.
export const propName = (xmodel) => assetName(xmodel.replace(/^xmodel\//i, ''))

// Writes `folder/<name>.gltf` of the xmodel `xmodel`, its drawn meshes stopping nothing, as a map's collision comes
// from its brushes; its see-through and two-sided materials drawn from both sides, as CoD2 draws a model's. Gives the files written,
// the materials it skipped, each with why, those drawn as CoD2's `$default`, which no iwd has, and whether it draws
// anything; null when the model is missing.
export function writeStaticModel(xmodel, folder, search) {
  const rig = readRig([xmodel], search)
  return rig && writeStaticSurfaces(rig.surfaces, join(folder, `${propName(xmodel)}.gltf`), search)
}

// writeStaticModel's of readRig's `surfaces`, as `path`, with `markers`: empty nodes, each `{ name, translation,
// rotation }` in Raw Front's axes and metres.
export function writeStaticSurfaces(surfaces, path, search, markers = []) {
  const folder = dirname(path)
  const gltf = new Gltf()
  const { look, files } = materials(search, folder)
  const skipped = new Set()
  const defaulted = new Set()
  for (const [material, group] of Map.groupBy(surfaces, (s) => s.material)) {
    const drawn = look(material)
    if (drawn.skip) {
      if (drawn.skip !== 'tool') skipped.add(`${material}: ${drawn.why ?? drawn.skip}`)
      continue
    }
    if (drawn.isDefault) defaulted.add(material)
    const mesh = gltf.mesh(material, [{ ...merge(group), material: gltf.material(drawn) }])
    if (mesh !== null) gltf.node({ name: material, mesh, extras: { solid: false } })
  }
  for (const marker of markers) gltf.node(marker)
  const written = gltf.write(path)
  return { files: [...(written ?? []), ...files], skipped: [...skipped], defaulted: [...defaulted], isDrawn: written !== null }
}
