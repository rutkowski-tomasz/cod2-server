// CoD materials as glTF materials: each one's colour image as a PNG in an output folder, and how its techset blends.
import { writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { parseMaterial } from '../shared/material.js'
import { decodeIwi } from '../shared/iwi.js'
import { encodePng } from '../shared/png.js'

// Where an alpha-tested image is cut, as mapview cuts it.
const ALPHA_CUTOFF = 0.4
// mapview draws water as a flat colour this opaque.
const WATER_OPACITY = 0.55
const TOOL = /^(caulk|clip|nodraw|hint|skip|trigger|portal|lightgrid|ladder|mantle|origin|areaportal|sun_|lightmap_|\$|util_|physics|mirror|textures\/common)/i

// Gives `drawn(name)`: how to draw the material `name` in a glTF — its image's file in `folder`, written once, its
// alpha mode, cutoff, colour and whether it is unlit — or `{ skip }`, why it is not drawn: a tool, the sky, a decal, a blend glTF cannot
// say, or a missing image.
export function materials(search, folder) {
  const found = new Map()
  const written = new Map()
  const files = []
  const drawn = (name) => {
    if (!found.has(name)) found.set(name, describe(name))
    return found.get(name)
  }
  function describe(name) {
    if (TOOL.test(name)) return { skip: 'tool' }
    const buf = search.read(`materials/${name}`)
    const material = buf && parseMaterial(buf)
    if (!material) return { skip: 'missing' }
    const { techset } = material
    if (techset === 'sky' || /^sky/.test(name)) return { skip: 'sky' }
    if (techset.startsWith('tools')) return { skip: 'tool' }
    if (/decal/.test(name) || /decal/.test(techset)) return { skip: 'decal' }
    if (techset.includes('multiply') || /(^|_)add(_|$)/.test(techset)) return { skip: 'blend' }
    if (material.image.startsWith('$')) return { skip: 'missing' }
    const image = writeImage(material.image)
    if (!image) return { skip: 'missing' }
    const water = /water/.test(techset) || /^water/.test(name)
    if (water) return { name, image: image.file, alpha: 'BLEND', color: [1, 1, 1, WATER_OPACITY] }
    if (/(^|_)blend(_|$)/.test(techset)) return { name, image: image.file, alpha: 'BLEND' }
    // A replace techset draws opaque whatever its image's alpha, as mapview does.
    const cut = techset.includes('alphatest') || (image.hasAlpha && !/(^|_)replace(_|$)/.test(techset))
    const unlit = techset.startsWith('unlit')
    return cut ? { name, image: image.file, alpha: 'MASK', cutoff: ALPHA_CUTOFF, unlit } : { name, image: image.file, alpha: 'OPAQUE', unlit }
  }
  function writeImage(image) {
    if (!written.has(image)) {
      const iwi = search.read(`images/${image}.iwi`)
      const decoded = iwi && decodeIwi(iwi)
      if (!decoded) {
        written.set(image, null)
      } else {
        const file = `${fileName(image, [...written.values()].filter(Boolean).map((w) => w.file))}.png`
        mkdirSync(folder, { recursive: true })
        writeFileSync(join(folder, file), encodePng(decoded.width, decoded.height, decoded.rgba))
        files.push(join(folder, file))
        written.set(image, { file, hasAlpha: hasAlpha(decoded.rgba) })
      }
    }
    return written.get(image)
  }
  return { drawn, files }
}

// `name` in lowercase letters, digits and _, as Raw Front names a texture by its file, unique among `taken`.
function fileName(name, taken) {
  const clean = name.toLowerCase().replace(/[^a-z0-9]/g, '_')
  let file = clean
  for (let n = 2; taken.includes(`${file}.png`); n++) file = `${clean}_${n}`
  return file
}

function hasAlpha(rgba) {
  for (let i = 3; i < rgba.length; i += 4) if (rgba[i] < 255) return true
  return false
}
