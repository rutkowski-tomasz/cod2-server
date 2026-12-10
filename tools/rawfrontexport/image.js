// A CoD2 material as a Raw Front HUD image: its colour image as `content/images/<material>.png`, which the import
// builds into an `.image` (`modding/images.md`), as a weapon's icons.
import { join } from 'node:path'
import { parseMaterial } from '../shared/material.js'
import { writeIwiPng } from './materials.js'
import { assetName } from './names.js'

// Converts the material `material` into `content`, as `images/<name>.png`, the material's name by default. Gives the
// image's path as a mod names it, the file written and its size in pixels, or `{ why }`.
export function convertImage(material, search, content, name = assetName(material)) {
  const buf = search.read(`materials/${material}`)
  const parsed = buf && parseMaterial(buf)
  if (!parsed) return { why: `${material}: ${buf ? 'its material does not read' : 'no such material'}` }
  const path = join(content, 'images', `${name}.png`)
  const written = writeIwiPng(search, parsed.image, path)
  if (!written) return { why: `${material}: its image ${parsed.image} is missing` }
  return { path: `images/${name}`, file: path, width: written.width, height: written.height }
}
