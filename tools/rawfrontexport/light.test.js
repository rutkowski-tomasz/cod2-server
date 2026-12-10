// node --test tools/rawfrontexport/*.test.js: the glow standing for CoD2's light that Raw Front 0.17 has none for.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { FULLBRIGHT, mapAmbient, lightmapLight, glowOf, linear, toneMapped, luma } from './light.js'
import { referencesOf } from './materials.js'

const shaded = { floor: [0, 0, 0], sunShare: 0 }

test('worldspawn\'s ambient glows in its colour\'s hue, or its lightmaps\' floor where more, none below 0.1', () => {
  assert.deepEqual(mapAmbient({ ambient: '0.2', _color: ' .35 .35 .5' }, shaded), [0.14, 0.14, 0.2])
  assert.deepEqual(mapAmbient({ ambient: '0.2', _color: ' .35 .35 .5' }, { ...shaded, floor: [0.3, 0, 0] }), [0.3, 0.14, 0.2])
  // A lamp's fringe, mp_box's floor, or mp_cake's ambient of 0.05.
  assert.deepEqual(mapAmbient({}, { ...shaded, floor: [0.08, 0.07, 0.07] }), [0, 0, 0])
  assert.deepEqual(mapAmbient({ ambient: '0.05', _color: '1 .95 .95' }, shaded), [0, 0, 0])
  // No `_color`: cod2rad's ambient is black.
  assert.deepEqual(mapAmbient({ ambient: '0.2' }, shaded), [0, 0, 0])
})

test('a map without lightmaps is fullbright whatever its sky; a sunlit one glows not', () => {
  assert.equal(mapAmbient({ ambient: '0.2', _color: '1 1 1' }, undefined), FULLBRIGHT)
  assert.deepEqual(mapAmbient({ ambient: '0.2', _color: '1 1 1' }, { floor: [0.3, 0.3, 0.3], sunShare: 0.24 }), [0, 0, 0])
  assert.deepEqual(mapAmbient({ ambient: '0.2', _color: '1 1 1' }, { floor: [0.3, 0.3, 0.3], sunShare: 0.22 }), [0.3, 0.3, 0.3])
})

test('a lightmap\'s floor is the light of all but the darkest twentieth of the drawn area, its sun share by area, a tool left out', () => {
  // One texel a soup: a dark triangle of 4 % of the drawn area, a lit and sunlit one of the rest, a tool's black one.
  const page = (values) => ({ width: 2, height: 1, rgba: Buffer.from(values.flatMap((value) => [value, value, value, value])) })
  const lightmaps = [[page([51, 153]), page([51, 102]), page([51, 0]), page([0, 255])]]
  const triangle = (side, u) => [[0, 0, 0], [side, 0, 0], [side, side, 0]].map((position) => ({ position, lmuv: [u, 0] }))
  const vertices = [...triangle(2, 0), ...triangle(Math.sqrt(96), 0.75), ...triangle(10, 0)]
  const soup = (material, first) => ({ material, lightmap: 0, triangles: [[first, first + 1, first + 2]] })
  const model = { soups: [soup('dark', 0), soup('lit', 3), soup('caulk', 6)] }
  const looks = { material: (name) => (name === 'caulk' ? { skip: 'tool' } : {}) }
  const { floor, sunShare } = lightmapLight(model, (v) => vertices[v], lightmaps, looks)
  assert.deepEqual(floor, [0.6, 0.4, 0])
  assert.ok(Math.abs(sunShare - 0.96) < 1e-9)
})

test('a glow tone maps an image\'s reference to it times the ambient\'s brightness, more on a dark image', () => {
  const ambient = [0.2, 0.2, 0.25]
  for (const reference of [0.15, 0.6]) {
    const glow = glowOf(reference, ambient)
    const shown = toneMapped(linear(reference) * luma(glow))
    assert.ok(Math.abs(shown - linear(reference * luma(ambient))) < 0.02 * shown)
  }
  assert.ok(glowOf(0.15, ambient)[0] > glowOf(0.6, ambient)[0])
  assert.equal(glowOf(0.5, [0, 0, 0]), undefined)
})

test('a grey texel on a coloured image stays grey: the glow is one number times the ambient\'s hue', () => {
  // A red image with grey marks, under a grey ambient.
  const rgba = Buffer.from(Array.from({ length: 100 }, (_, i) => (i < 80 ? [200, 30, 30, 255] : [128, 128, 128, 255])).flat())
  const [red, green, blue] = glowOf(referencesOf(rgba).opaque, [0.2, 0.2, 0.2])
  assert.ok(red === green && green === blue)
})

test('a cut image\'s reference counts only the texels its cutoff keeps, a blend\'s each by its alpha', () => {
  // Half white and seen through, half black and opaque.
  const rgba = Buffer.from(Array.from({ length: 100 }, (_, i) => (i < 50 ? [255, 255, 255, 0] : [0, 0, 0, 255])).flat())
  const { opaque, cut, blended } = referencesOf(rgba)
  assert.equal(opaque, 1)
  assert.equal(cut, 0)
  assert.equal(blended, 0)
})
