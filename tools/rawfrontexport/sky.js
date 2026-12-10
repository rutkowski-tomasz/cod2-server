// A map's sky as one HDR photo, latitude by longitude as Raw Front's import reads it: CoD's sky cube, or mapview's
// flat sky colour for a map without one, with a small bright sun painted in, so the import finds the sun there.
import { writeFileSync, mkdirSync, copyFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { decodeIwi } from '../shared/iwi.js'
import { anglesToForward, normalize, parseVec } from '../mapview/math.js'
import { mapDirection } from './axes.js'
import { toThousandth } from './numbers.js'
import { hueOf } from './light.js'

const WIDTH = 2048
const HEIGHT = WIDTH / 2
// mapview's background where a map draws no sky.
const FLAT_SKY = [0x5b, 0x7d, 0x9e]
// The least light a pixel has, so a black sky still has an upper half the import can scale and a sun brighter than it.
const LEAST_LIGHT = 0.001
// The painted sun: its radius, and how many times the sky's mean light it is.
const SUN_RADIUS = 0.5 * Math.PI / 180
const SUN_OVER_SKY = 2000
// The sun's light a CoD2 sunlight of 1 is, so mapview's default sunlight of 1.2 is Raw Front's default sun of 2.1.
const SUN_LIGHT_SCALE = 2.1 / 1.2
// mapview's sun where a map sets none.
const DEFAULT_SUN = { direction: [-50, 40, 0], light: 1.2, color: [1, 1, 1] }
// CoD2's night skies, dimmed; every other sky is a day's.
const NIGHT_SKIES = /^(sky_black|creep_nightsky|sky_spooky_lf|sky_space)$/
const NIGHT_BRIGHTNESS = 0.25

// Writes the sky of the map `name`: `sky`, its sky material and that material's image, or none, under `worldspawn`'s
// sun; the photo into `content` and its own file into `mod`. Gives the files written, the image the map's own file
// names and warnings.
export function writeMapSky({ name, worldspawn, sky, search, content, mod }) {
  const warnings = []
  const iwi = sky?.image && search.read(`images/${sky.image}.iwi`)
  const cube = iwi && decodeIwi(iwi)
  const faces = cube?.faces?.map((rgba) => ({ width: cube.width, height: cube.height, rgba }))
  if (sky && !faces) warnings.push(`sky ${sky.material}: its image ${sky.image} is missing or not a cube, the flat sky instead`)
  // The sun is `sunlight` less `ambient`, as cod2rad lights it.
  const light = Math.max(0, (worldspawn.sunlight ? +worldspawn.sunlight : DEFAULT_SUN.light) - +(worldspawn.ambient ?? 0))
  // cod2rad takes `suncolor` as a hue, as a lamp's `_color`: mp_loop's `100 100 105` is near white.
  const color = hueOf(worldspawn.suncolor, DEFAULT_SUN.color)
  const isNight = NIGHT_SKIES.test(sky?.material ?? '')
  const skyFile = { time_of_day: isNight ? 'night' : 'day', sun_light: color.map((c) => toThousandth(c * light * SUN_LIGHT_SCALE)) }
  if (isNight) skyFile.brightness = NIGHT_BRIGHTNESS
  // The sky is built twice: in the mod's skies/, where the import's check of the map's file looks for it, and in the
  // map's own skies/, where Raw Front 0.17's tools look for it when they draw the map, through the map's folder and
  // stock alone. The game finds the map's copy first.
  const hdr = join(content, 'skies', `${name}.hdr`)
  const mapCopy = join(content, 'maps', name, 'skies', `${name}.hdr`)
  writeSky(hdr, faces, sunDirection(worldspawn))
  mkdirSync(dirname(mapCopy), { recursive: true })
  copyFileSync(hdr, mapCopy)
  const files = [hdr, mapCopy]
  for (const built of [join(mod, 'skies'), join(mod, 'maps', name, 'skies')]) {
    mkdirSync(built, { recursive: true })
    writeFileSync(join(built, `${name}.jsonc`), `${JSON.stringify(skyFile, null, 2)}\n`)
    files.push(join(built, `${name}.jsonc`))
  }
  return { files, image: `skies/${name}`, warnings }
}

// The unit vector toward `worldspawn`'s sun in Raw Front's axes, mapview's without one.
export function sunDirection(worldspawn) {
  const angles = worldspawn.sundirection ? parseVec(worldspawn.sundirection) : DEFAULT_SUN.direction
  return normalize(mapDirection(anglesToForward(angles)))
}

// Writes `path`: the sky of `faces` (CoD's six cube faces, +X, -X, +Y, -Y, +Z, -Z, each { width, height, rgba }),
// or the flat sky without, its sun toward `sun`, a unit vector in Raw Front's axes.
function writeSky(path, faces, sun) {
  const pixels = new Float32Array(WIDTH * HEIGHT * 3)
  for (let y = 0; y < HEIGHT; y++) {
    for (let x = 0; x < WIDTH; x++) {
      const colour = faces ? sampleCube(faces, cubeDirection(direction(x, y))) : FLAT_SKY
      const at = (y * WIDTH + x) * 3
      for (let c = 0; c < 3; c++) pixels[at + c] = Math.max(LEAST_LIGHT, linear(colour[c] / 255))
    }
  }
  let mean = 0
  for (let i = 0; i < pixels.length; i++) mean += pixels[i]
  mean /= pixels.length
  const cos = Math.cos(SUN_RADIUS)
  for (let y = 0; y < HEIGHT; y++) {
    for (let x = 0; x < WIDTH; x++) {
      const d = direction(x, y)
      if (d[0] * sun[0] + d[1] * sun[1] + d[2] * sun[2] < cos) continue
      pixels.fill(mean * SUN_OVER_SKY, (y * WIDTH + x) * 3, (y * WIDTH + x) * 3 + 3)
    }
  }
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, radiance(pixels))
}

// The direction through pixel (x, y) in Raw Front's axes, as its import lays a photo: the middle column along +Z,
// columns turning right across it, row 0 straight up.
export function direction(x, y) {
  const turn = ((x + 0.5) / WIDTH - 0.5) * 2 * Math.PI
  const up = (0.5 - (y + 0.5) / HEIGHT) * Math.PI
  return [-Math.sin(turn) * Math.cos(up), Math.sin(up), Math.cos(turn) * Math.cos(up)]
}

// Raw Front's direction (x, y, z) as CoD's (x, -z, y), which looks a cube up as mapview does.
const cubeDirection = ([x, y, z]) => [x, -z, y]

// The texel of `faces` along `d`, as a GL cube map lookup picks it.
function sampleCube(faces, [x, y, z]) {
  const [ax, ay, az] = [Math.abs(x), Math.abs(y), Math.abs(z)]
  let face, sc, tc, ma
  if (ax >= ay && ax >= az) [face, sc, tc, ma] = x > 0 ? [0, -z, -y, ax] : [1, z, -y, ax]
  else if (ay >= az) [face, sc, tc, ma] = y > 0 ? [2, x, z, ay] : [3, x, -z, ay]
  else [face, sc, tc, ma] = z > 0 ? [4, x, -y, az] : [5, -x, -y, az]
  const { width, height, rgba } = faces[face]
  const px = Math.min(width - 1, Math.floor((sc / ma + 1) / 2 * width))
  const py = Math.min(height - 1, Math.floor((tc / ma + 1) / 2 * height))
  const at = (py * width + px) * 4
  return [rgba[at], rgba[at + 1], rgba[at + 2]]
}

const linear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)

// `pixels` (RGB floats, row by row) as a Radiance HDR file, its scanlines flat.
function radiance(pixels) {
  const header = Buffer.from(`#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ${HEIGHT} +X ${WIDTH}\n`, 'latin1')
  const body = Buffer.alloc(WIDTH * HEIGHT * 4)
  for (let i = 0; i < WIDTH * HEIGHT; i++) {
    const [r, g, b] = [pixels[i * 3], pixels[i * 3 + 1], pixels[i * 3 + 2]]
    const exponent = Math.ceil(Math.log2(Math.max(r, g, b)))
    const scale = 256 / 2 ** exponent
    body[i * 4] = Math.min(255, Math.floor(r * scale))
    body[i * 4 + 1] = Math.min(255, Math.floor(g * scale))
    body[i * 4 + 2] = Math.min(255, Math.floor(b * scale))
    body[i * 4 + 3] = exponent + 128
  }
  return Buffer.concat([header, body])
}
