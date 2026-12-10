// node --test tools/rawfrontexport/*.test.js: converts mp_box from nl-cod2-library and checks what it wrote.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir, homedir } from 'node:os'
import { createSearch } from '../shared/assets.js'
import { convertMap, ambientOf, glowOf, lightmapFloor } from './map.js'

const IWD = join(homedir(), 'Dev/nl-cod2-library/src/iwds/mp_box.iwd')

test('worldspawn\'s ambient glows in its colour\'s hue, or its lightmaps\' floor where more and not a lamp\'s fringe, all of it on a map with no lightmaps', () => {
  assert.deepEqual(ambientOf({ ambient: '0.2', _color: ' .35 .35 .5' }, [0, 0, 0]), [0.14, 0.14, 0.2])
  assert.deepEqual(ambientOf({ ambient: '0.2', _color: ' .35 .35 .5' }, [0.3, 0, 0]), [0.3, 0.14, 0.2])
  assert.deepEqual(ambientOf({}, [0.08, 0.07, 0.07]), [0, 0, 0])
  assert.deepEqual(ambientOf({}, undefined), [1, 1, 1])
})

test('a lightmap floor is the light of all but the darkest twentieth of the drawn area, a tool\'s left out', () => {
  // One texel a soup: a dark triangle of 4 % of the drawn area, a lit one of the rest, and a tool's black one.
  const page = (values) => ({ rgba: Buffer.from(values.flatMap((value) => [value, value, value, value])) })
  const lightmaps = [[page([51, 153]), page([51, 102]), page([51, 0])]]
  const square = (side, u) => [[0, 0, 0], [side, 0, 0], [side, side, 0]].map((position) => ({ position, lmuv: [u, 0] }))
  const vertices = [...square(2, 0), ...square(Math.sqrt(96), 1.5 / 512), ...square(10, 0)]
  const soup = (material, first) => ({ material, lightmap: 0, triangles: [[first, first + 1, first + 2]] })
  const model = { soups: [soup('dark', 0), soup('lit', 3), soup('caulk', 6)] }
  const looks = { material: (name) => (name === 'caulk' ? { skip: 'tool' } : {}) }
  assert.deepEqual(lightmapFloor(model, (v) => vertices[v], lightmaps, looks), [0.6, 0.4, 0])
})

test('a glow tone maps an image\'s mean colour to that colour times the ambient light, as CoD2 shows it', () => {
  const toneMapped = (x) => (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14)
  const linear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  const mean = [0.6, 0.15, 0.4]
  const ambient = [0.2, 0.2, 1]
  const glow = glowOf(mean, ambient)
  mean.forEach((colour, c) => assert.ok(Math.abs(toneMapped(linear(colour) * glow[c]) - linear(colour * ambient[c])) < 0.02 * linear(colour * ambient[c])))
  // A dark image glows more than a bright one under the same light.
  assert.ok(glow[1] > glow[0])
  assert.deepEqual(glowOf(mean, [0, 0, 0]), [0, 0, 0])
})

test('mp_box converts into a map source, its drawn props and its own file', { skip: !existsSync(IWD) && `no ${IWD}` }, (context) => {
  const repo = mkdtempSync(join(tmpdir(), 'rawfrontexport-'))
  context.after(() => rmSync(repo, { recursive: true, force: true }))
  const { warnings } = convertMap('mp_box', createSearch([IWD]), { content: join(repo, 'content'), mod: join(repo, 'nl-infected') })
  assert.deepEqual(warnings, ['left out: 2 weapon_luger_mp'])

  const text = readFileSync(join(repo, 'content/maps/mp_box/mp_box.map.jsonc'), 'utf8')
  const source = JSON.parse(text.replace(/^\/\/.*\n/, ''))
  const objects = source.objects
  assert.equal(source.next_number, objects.length + 1)
  const named = (name) => objects.filter((o) => o.name === name)
  assert.equal(named('spawn_allies').length, 24)
  assert.equal(named('spawn_axis').length, 24)
  assert.equal(named('intermission').length, 1)
  // CoD2's allied spawn #2 at (128, 616, 8) facing 270, on the floor at z 8 inches, faces +Z.
  assert.deepEqual(named('spawn_allies')[0], { number: named('spawn_allies')[0].number, kind: 'marker', name: 'spawn_allies', position: [3.251, 0.203, -15.646], yaw: 0 })
  assert.equal(objects.filter((o) => o.kind === 'lamp').length, 17)
  assert.deepEqual(objects.filter((o) => o.kind === 'prop').map((o) => [o.prop, o.name, o.is_part]), [
    ['maps/mp_box/props/geometry/world', undefined, undefined],
    ['maps/mp_box/props/geometry/nl', 'nl', true],
  ])

  const shapes = objects.filter((o) => o.kind === 'shape')
  assert.ok(shapes.length > 300)
  for (const shape of shapes) {
    for (const face of shape.faces) {
      assert.ok(face.corners.length >= 3)
      assert.ok(face.corners.every((i) => i < shape.corners.length))
    }
  }
  const materials = new Set(shapes.flatMap((s) => [s.material, ...s.faces.map((f) => f.material)]).filter(Boolean))
  assert.ok(materials.has('tools/ladder') && materials.has('tools/no_mantle') && materials.has('tools/clip_glass'))
  // The mantle_on brushes leave the brushes under them mantled over, of tools/clip.
  assert.ok(materials.has('tools/clip'))

  const world = JSON.parse(readFileSync(join(repo, 'content/maps/mp_box/props/geometry/world.gltf'), 'utf8'))
  assert.ok(world.nodes.length > 10)
  assert.ok(world.nodes.every((node) => node.extras.solid === false))
  assert.ok(world.images.every((image) => existsSync(join(repo, 'content/maps/mp_box/props/geometry', image.uri))))
  const glass = world.materials.find((m) => m.name === 'ordi_glass_darkblue')
  assert.equal(glass.alphaMode, 'BLEND')

  const own = JSON.parse(readFileSync(join(repo, 'nl-infected/maps/mp_box/mp_box.jsonc'), 'utf8'))
  assert.equal(own.title, 'Box')
  assert.deepEqual(own.gametypes, ['zom'])
  assert.deepEqual(own.sky, { image: 'skies/mp_box' })
  const sky = { time_of_day: 'day', sun_light: [2.1, 2.1, 2.1] }
  assert.deepEqual(JSON.parse(readFileSync(join(repo, 'nl-infected/skies/mp_box.jsonc'), 'utf8')), sky)
  assert.deepEqual(JSON.parse(readFileSync(join(repo, 'nl-infected/maps/mp_box/skies/mp_box.jsonc'), 'utf8')), sky)
  const hdr = readFileSync(join(repo, 'content/skies/mp_box.hdr'))
  assert.ok(hdr.subarray(0, 10).toString('latin1') === '#?RADIANCE')
  assert.ok(hdr.equals(readFileSync(join(repo, 'content/maps/mp_box/skies/mp_box.hdr'))))
})
