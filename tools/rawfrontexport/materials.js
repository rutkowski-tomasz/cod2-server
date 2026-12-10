// CoD materials as glTF materials: each one's colour image as a PNG in an output folder, and how its techset blends.
import { writeFileSync, mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { parseMaterial } from '../shared/material.js'
import { decodeIwi } from '../shared/iwi.js'
import { encodePng } from '../shared/png.js'
import { uniqueName } from './names.js'
import { referencesOf } from './light.js'

// Where an alpha-tested image is cut, as mapview cuts it.
const ALPHA_CUTOFF = 0.4
// mapview draws water as a flat colour this opaque.
const WATER_OPACITY = 0.55
// What CoD2 draws a material no iwd has as.
const DEFAULT = '$default'
const TOOL = /^(caulk|clip|nodraw|hint|skip|trigger|portal|lightgrid|ladder|mantle|origin|areaportal|sun_|lightmap_|\$|util_|physics|mirror|textures\/common)/i

// Gives `material(name)`: what the material `name` is, read without writing anything — `{ skip, why }` for one not
// drawn: a tool, the sky (with its `image`), a decal, a blend glTF cannot say or a material that does not read; else
// its `image`, `isWater`, `isBlend`, whether it blends over what is behind it, `isTwoSided`, whether its state bits
// cull nothing, and `isDefault` for one no iwd has, drawn as CoD2's `$default`, as CoD2 draws it
// (`Material_MakeDefault`): character_dmbrn's body names `mtl_char_dmbrn`, which nL never shipped. And `look(name)`: how to draw it in a glTF — its image's file in `folder`, written once, its alpha mode,
// cutoff, colour, whether it is unlit, `doubleSided` for a see-through or two-sided one, as CoD2 draws a model's, and
// its image's `reference` brightness for its glow (`referencesOf`) — or `{ skip, why }`, its image missing too. Also the
// files written.
export function materials(search, folder) {
  const read = new Map()
  const drawn = new Map()
  const written = new Map()
  const taken = new Set()
  const files = []
  const material = (name) => {
    if (!read.has(name)) read.set(name, describe(name))
    return read.get(name)
  }
  const look = (name) => {
    if (!drawn.has(name)) drawn.set(name, lookOf(name))
    return drawn.get(name)
  }
  function describe(name) {
    // A surface past its model's list of materials, as viewmodel_hands_yellow's last, names none.
    if (name === undefined) return { skip: 'missing', why: 'its model names no material for it' }
    if (name !== DEFAULT && TOOL.test(name)) return { skip: 'tool' }
    const buf = search.read(`materials/${name}`)
    if (!buf) return name === DEFAULT ? { skip: 'missing', why: 'no such material' } : { ...describe(DEFAULT), isDefault: true }
    const parsed = parseMaterial(buf)
    if (!parsed) return { skip: 'missing', why: 'its material does not read' }
    const { techset, image, isTwoSided } = parsed
    if (techset === 'sky' || /^sky/.test(name)) return { skip: 'sky', image }
    if (techset.startsWith('tools')) return { skip: 'tool' }
    if (/decal/.test(name) || /decal/.test(techset)) return { skip: 'decal', why: 'a decal' }
    if (techset.includes('multiply') || /(^|_)add(_|$)/.test(techset)) return { skip: 'blend', why: 'a multiply or add blend' }
    if (image.startsWith('$')) return { skip: 'missing', why: `its image ${image} is missing` }
    const isWater = /water/.test(techset) || /^water/.test(name)
    return { image, techset, isTwoSided, isWater, isBlend: !isWater && /(^|_)blend(_|$)/.test(techset) }
  }
  function lookOf(name) {
    const described = material(name)
    if (described.skip) return described
    const { techset, isTwoSided, isWater, isBlend, isDefault } = described
    const image = writeImage(described.image)
    if (!image) return { skip: 'missing', why: `its image ${described.image} is missing` }
    const blended = { name, image: image.file, alpha: 'BLEND', doubleSided: true, reference: image.reference.blended }
    if (isWater) return { ...blended, color: [1, 1, 1, WATER_OPACITY] }
    if (isBlend) return blended
    // A replace techset draws opaque whatever its image's alpha, as mapview does.
    const cut = techset.includes('alphatest') || (image.hasAlpha && !/(^|_)replace(_|$)/.test(techset))
    const unlit = techset.startsWith('unlit')
    const look = { name, image: image.file, unlit, isDefault }
    return cut ? { ...look, alpha: 'MASK', cutoff: ALPHA_CUTOFF, doubleSided: true, reference: image.reference.cut } : { ...look, alpha: 'OPAQUE', doubleSided: isTwoSided, reference: image.reference.opaque }
  }
  function writeImage(image) {
    if (!written.has(image)) {
      const name = uniqueName(image, taken)
      const decoded = writeIwiPng(search, image, join(folder, `${name}.png`))
      if (decoded) files.push(join(folder, `${name}.png`))
      else taken.delete(name)
      written.set(image, decoded && { file: `${name}.png`, hasAlpha: hasAlpha(decoded.rgba), reference: referencesOf(decoded.rgba, ALPHA_CUTOFF) })
    }
    return written.get(image)
  }
  return { material, look, files }
}

// Writes the CoD image `image` as the PNG `path`, and gives it decoded, or null when it is missing or does not decode.
export function writeIwiPng(search, image, path) {
  const iwi = search.read(`images/${image}.iwi`)
  const decoded = iwi && decodeIwi(iwi)
  if (!decoded) return null
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, encodePng(decoded.width, decoded.height, decoded.rgba))
  return decoded
}

function hasAlpha(rgba) {
  for (let i = 3; i < rgba.length; i += 4) if (rgba[i] < 255) return true
  return false
}
