// A map's sky as one HDR photo, latitude by longitude as Raw Front's import reads it: CoD's sky cube, or mapview's
// flat sky colour for a map without one, with a small bright sun painted in, so the import finds the sun there.
import { writeFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

const WIDTH = 2048
const HEIGHT = WIDTH / 2
// mapview's background where a map draws no sky.
const FLAT_SKY = [0x5b, 0x7d, 0x9e]
// The least light a pixel has, so a black sky still has an upper half the import can scale and a sun brighter than it.
const LEAST_LIGHT = 0.001
// The painted sun: its radius, and how many times the sky's mean light it is.
const SUN_RADIUS = 0.5 * Math.PI / 180
const SUN_OVER_SKY = 2000

// Writes `path`: the sky of `faces` (CoD's six cube faces, +X, -X, +Y, -Y, +Z, -Z, each { width, height, rgba }),
// or the flat sky without, its sun toward `sun`, a unit vector in Raw Front's axes.
export function writeSky(path, faces, sun) {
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
  return [path]
}

// The direction through pixel (x, y) in Raw Front's axes, as its import lays a photo: the middle column along +Z,
// columns turning right across it, row 0 straight up.
function direction(x, y) {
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
