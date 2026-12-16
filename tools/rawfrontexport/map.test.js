// node --test tools/rawfrontexport/*.test.js: converts mp_box from nl-cod2-library and checks what it wrote.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir, homedir } from 'node:os'
import { createSearch } from '../shared/assets.js'
import { convertMap, lamp, northModule, numberTargetedSpawns } from './map.js'

const IWD = join(homedir(), 'Dev/nl-cod2-library/src/iwds/mp_box.iwd')
const SCRIPTS = join(homedir(), 'Dev/nl-cod2-library/src/scripts')

test('a light without a radius is left out and warned of; one with a radius is a lamp in its colour\'s hue', () => {
  const map = { warnings: [] }
  assert.equal(lamp({ keys: { _color: '1 1 1' }, origin: [8, 16, 32] }, map), null)
  assert.equal(lamp({ keys: { radius: '0' }, origin: [8, 16, 32] }, map), null)
  assert.deepEqual(map.warnings, ['light at 8 16 32: no radius, left out, as cod2rad compiles none', 'light at 8 16 32: no radius, left out, as cod2rad compiles none'])
  assert.equal(lamp({ keys: { radius: '100', _color: '0.5 0.5 0.25' }, origin: [0, 0, 0] }, map).color, '#ffff80')
})

test('a map\'s north is its northyaw turned into Raw Front\'s yaw, in radians, 90° when it has none', () => {
  assert.match(northModule('mp_none', {}), /^-- mp_none's north, .*\nreturn \{ north_yaw = 1\.5708 \}\n$/)
  assert.match(northModule('mp_turned', { northyaw: '90' }), /return \{ north_yaw = 3\.14159 \}/)
  assert.match(northModule('mp_back', { northyaw: '-90' }), /return \{ north_yaw = 0 \}/)
})

test('spawns with a targetname are numbered by it from 0, a lone one too', () => {
  const spawns = [{ name: 'spawn_allies_1' }, { name: 'spawn_axis_1' }, { name: 'spawn_allies_1' }, { name: 'spawn_allies_2' }]
  numberTargetedSpawns(spawns)
  assert.deepEqual(spawns.map((spawn) => spawn.name), ['spawn_allies_1_0', 'spawn_axis_1_0', 'spawn_allies_1_1', 'spawn_allies_2_0'])
})

test('mp_box converts into a map source, its drawn props and its own file', { skip: !existsSync(IWD) && `no ${IWD}` }, (context) => {
  const repo = mkdtempSync(join(tmpdir(), 'rawfrontexport-'))
  context.after(() => rmSync(repo, { recursive: true, force: true }))
  const { warnings } = convertMap('mp_box', createSearch([IWD]), { content: join(repo, 'content'), mod: join(repo, 'nl-infected'), scriptDir: SCRIPTS })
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
  // mp_box's script plays ambient_bunker_nl everywhere.
  assert.match(readFileSync(join(repo, 'nl-infected/maps/mp_box/ambient.server.luau'), 'utf8'), /return \{ sound = "sounds\/ambient_bunker_nl" \}/)
  assert.ok(existsSync(join(repo, 'content/sounds/ambient_bunker_nl.wav')))
  const hdr = readFileSync(join(repo, 'content/skies/mp_box.hdr'))
  assert.ok(hdr.subarray(0, 10).toString('latin1') === '#?RADIANCE')
  assert.ok(hdr.equals(readFileSync(join(repo, 'content/maps/mp_box/skies/mp_box.hdr'))))
})
