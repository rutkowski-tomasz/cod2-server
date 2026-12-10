// CoD materials as glTF materials: each one's colour image as a PNG in an output folder, and how its techset blends.
import { writeFileSync, mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { parseMaterial } from '../shared/material.js'
import { decodeIwi } from '../shared/iwi.js'
import { encodePng } from '../shared/png.js'
import { uniqueName } from './names.js'
import { REFERENCE_SHARE, luma } from './light.js'

// Where an alpha-tested image is cut, as mapview cuts it.
const ALPHA_CUTOFF = 0.4
// mapview draws water as a flat colour this opaque.
const WATER_OPACITY = 0.55
const TOOL = /^(caulk|clip|nodraw|hint|skip|trigger|portal|lightgrid|ladder|mantle|origin|areaportal|sun_|lightmap_|\$|util_|physics|mirror|textures\/common)/i

// Gives `material(name)`: what the material `name` is, read without writing anything — `{ skip, why }` for one not
// drawn: a tool, the sky (with its `image`), a decal, a blend glTF cannot say or a missing material; else its
// `image`, `isWater` and `isBlend`, whether it blends over what is behind it. And `look(name)`: how to draw it in a
// glTF — its image's file in `folder`, written once, its alpha mode, cutoff, colour, whether it is unlit and its
// image's `reference` brightness for its glow (`referencesOf`) — or `{ skip, why }`, its image missing too. Also the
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
    if (TOOL.test(name)) return { skip: 'tool' }
    const buf = search.read(`materials/${name}`)
    const parsed = buf && parseMaterial(buf)
    if (!parsed) return { skip: 'missing', why: buf ? 'its material does not read' : 'no such material' }
    const { techset, image } = parsed
    if (techset === 'sky' || /^sky/.test(name)) return { skip: 'sky', image }
    if (techset.startsWith('tools')) return { skip: 'tool' }
    if (/decal/.test(name) || /decal/.test(techset)) return { skip: 'decal', why: 'a decal' }
    if (techset.includes('multiply') || /(^|_)add(_|$)/.test(techset)) return { skip: 'blend', why: 'a multiply or add blend' }
    if (image.startsWith('$')) return { skip: 'missing', why: `its image ${image} is missing` }
    const isWater = /water/.test(techset) || /^water/.test(name)
    return { image, techset, isWater, isBlend: !isWater && /(^|_)blend(_|$)/.test(techset) }
  }
  function lookOf(name) {
    const described = material(name)
    if (described.skip) return described
    const { techset, isWater, isBlend } = described
    const image = writeImage(described.image)
    if (!image) return { skip: 'missing', why: `its image ${described.image} is missing` }
    const blended = { name, image: image.file, alpha: 'BLEND', reference: image.reference.blended }
    if (isWater) return { ...blended, color: [1, 1, 1, WATER_OPACITY] }
    if (isBlend) return blended
    // A replace techset draws opaque whatever its image's alpha, as mapview does.
    const cut = techset.includes('alphatest') || (image.hasAlpha && !/(^|_)replace(_|$)/.test(techset))
    const unlit = techset.startsWith('unlit')
    const look = { name, image: image.file, unlit }
    return cut ? { ...look, alpha: 'MASK', cutoff: ALPHA_CUTOFF, reference: image.reference.cut } : { ...look, alpha: 'OPAQUE', reference: image.reference.opaque }
  }
  function writeImage(image) {
    if (!written.has(image)) {
      const name = uniqueName(image, taken)
      const decoded = writeIwiPng(search, image, join(folder, `${name}.png`))
      if (decoded) files.push(join(folder, `${name}.png`))
      else taken.delete(name)
      written.set(image, decoded && { file: `${name}.png`, hasAlpha: hasAlpha(decoded.rgba), reference: referencesOf(decoded.rgba) })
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

// The brightness of an image's REFERENCE_SHARE texel (0 to 1, sRGB-encoded), as each way of drawing it shows its
// texels: `opaque` all of them, `cut` those its alpha keeps at ALPHA_CUTOFF, `blended` each as much as its alpha.
export function referencesOf(rgba) {
  const counts = { opaque: new Float64Array(256), cut: new Float64Array(256), blended: new Float64Array(256) }
  for (let i = 0; i < rgba.length; i += 4) {
    const brightness = Math.round(luma([rgba[i], rgba[i + 1], rgba[i + 2]]))
    const alpha = rgba[i + 3] / 255
    counts.opaque[brightness] += 1
    if (alpha >= ALPHA_CUTOFF) counts.cut[brightness] += 1
    counts.blended[brightness] += alpha
  }
  return Object.fromEntries(Object.entries(counts).map(([way, count]) => [way, shareAt(count, REFERENCE_SHARE)]))
}

// The brightness, 0 to 1, that `share` of the texels counted by brightness in `count` are at or below.
function shareAt(count, share) {
  const total = count.reduce((sum, part) => sum + part, 0)
  let below = 0
  for (let brightness = 0; brightness < 256; brightness++) {
    below += count[brightness]
    if (total > 0 && below >= share * total) return brightness / 255
  }
  return 0
}

function hasAlpha(rgba) {
  for (let i = 3; i < rgba.length; i += 4) if (rgba[i] < 255) return true
  return false
}
