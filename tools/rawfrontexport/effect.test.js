// node --test tools/rawfrontexport/*.test.js: CoD2 effect elements, written as .efx text, as Raw Front's emitters,
// lights, marks and runs; and flesh_hit converted and imported by the published rawfront-tools.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { parseEfx } from '../shared/efx-parse.js'
import { normalizeElement } from '../shared/efx-normalize.js'
import { createSearch } from '../shared/assets.js'
import { convertEffectOnce, effectPath, emitter, fitted, light, mark, runner } from './effect.js'

const TOOLS = process.env.RAWFRONT_TOOLS ?? '/usr/local/bin/rawfront-tools'

// The element of type `type` with `keys`, written as an .efx's lines and read as effect.js reads it: a string or a
// number is a key's values, a list of strings a list, and `{ curve, scale }` a curve of rows.
function element(type, keys) {
  const lines = [type, '{']
  for (const [key, value] of Object.entries(keys)) {
    if (Array.isArray(value)) lines.push(key, '[', ...value, ']')
    else if (typeof value === 'object') lines.push(key, '{', 'curve', '[', ...value.curve.map((row) => row.join(' ')), ']', ...(value.scale ? [`scale ${value.scale}`] : []), '}')
    else lines.push(`${key} ${value}`)
  }
  lines.push('}')
  return normalizeElement(parseEfx(lines.join('\n')).elements[0])
}

// emitter()'s helpers for made-up materials: `grids` gives each material's columns and rows, blending additively.
function helpers(grids = {}) {
  const material = (name) => ({ image: name, atlasCols: grids[name]?.[0] ?? 1, atlasRows: grids[name]?.[1] ?? 1, blend: 'add' })
  return { materialOf: material, image: (name, suffix) => ({ file: `${name}${suffix}.png`, material: material(name) }), run: (fx) => `effects/${fx}` }
}

test('an effect is named by its path after fx/, its folders joined by _', () => {
  assert.equal(effectPath('fx/muzzleflashes/heavy.efx'), 'effects/muzzleflashes_heavy')
  assert.equal(effectPath('/fx/smoke/smoke_panzerfaust'), 'effects/smoke_smoke_panzerfaust')
})

test('a particle turns CoD2\'s axes and inches into Raw Front\'s, its gravity falling, its colour linear and its width twice its size', () => {
  const [out] = emitter(element('Particle', {
    name: 'spark',
    flags: 'relative usePhysics impactKills',
    count: '2 4',
    life: 500,
    delay: '0 100',
    gravity: '-200 -200',
    bounce: '0.5 0.5',
    origin: '10 20 30 10 20 30',
    rgb: { curve: [[0, 0.5, 0.5, 0.5], [1, 0.5, 0.5, 0.5]] },
    size: { curve: [[0, 1], [1, 2]], scale: 10 },
    shaders: ['gfx_spark'],
    impactfx: 'fx/impacts/dirt',
  }), helpers(), [], [])
  assert.deepEqual(out.textures, ['gfx_spark.png'])
  assert.equal(out.blend, 'additive')
  assert.deepEqual(out.count, [2, 4])
  assert.deepEqual(out.delay_seconds, [0, 0.1])
  assert.equal(out.life_seconds, 0.5)
  // CoD2's (x forward, y left, z up) is Raw Front's (z, x, y).
  assert.deepEqual(out.from.box, { min: [0.508, 0.762, 0.254], max: [0.508, 0.762, 0.254] })
  assert.equal(out.gravity, 5.08)
  assert.deepEqual(out.color, [0.21404, 0.21404, 0.21404])
  assert.deepEqual(out.size, [0.508, 1.016])
  assert.equal(out.is_relative, true)
  assert.deepEqual(out.ground, { bounce: 0.5, is_ended: true })
  assert.deepEqual(out.runs, [{ effect: 'effects/fx/impacts/dirt', at: 'ground' }])
})

test('a scale past Raw Front\'s ±100 goes into the keys', () => {
  const [out] = emitter(element('Particle', { name: 'puff', velocityX: { curve: [[0, 1], [1, 1]], scale: 440 }, shaders: ['gfx_puff'] }), helpers(), [], [])
  assert.deepEqual(out.velocity, { x: 0, y: 0, z: 11.176 })
})

test('images cut into different grids make one emitter each, each its share of the count, rounded down and up', () => {
  const out = emitter(element('Particle', { name: 'smoke', count: 12, shaders: ['gfx_sheet', 'gfx_plain', 'gfx_plain2'] }), helpers({ gfx_sheet: [4, 4] }), [], [])
  assert.deepEqual(out.map((each) => [each.textures, each.sheet?.columns ?? 1, each.count]), [
    [['gfx_sheet.png'], 4, 4],
    [['gfx_plain.png', 'gfx_plain2.png'], 1, 8],
  ])
  const few = emitter(element('Particle', { name: 'smoke', count: '1 3', shaders: ['gfx_sheet', 'gfx_plain'] }), helpers({ gfx_sheet: [4, 4] }), [], [])
  assert.deepEqual(few.map((each) => each.count), [[0, 2], [0, 2]])
})

test('a Rand curve is the other end of the range a particle picks from, colours between linear ends', () => {
  const [out] = emitter(element('Particle', {
    name: 'puff',
    flags: 'useRandomSize useRandomColors',
    size: { curve: [[0, 1], [1, 1]] },
    sizeRand: { curve: [[0, 3], [1, 3]] },
    rgb: { curve: [[0, 0.5, 0.5, 0.5], [1, 0.5, 0.5, 0.5]] },
    rgbRand: { curve: [[0, 1, 1, 1], [1, 1, 1, 1]] },
    shaders: ['gfx_puff'],
  }), helpers(), [], [])
  assert.deepEqual(out.size, { keys: [[0, 0.0508], [1, 0.0508]], random: [[0, 0.1016], [1, 0.1016]] })
  assert.deepEqual(out.color.random, [[0, 0.78596, 0.78596, 0.78596], [1, 0.78596, 0.78596, 0.78596]])
})

test('a colour is scaled in sRGB and held at 1 before it turns linear', () => {
  const color = (scale) => emitter(element('Particle', { name: 'flash', rgb: { curve: [[0, 0.5, 0.25, 0.5], [1, 0.5, 0.25, 0.5]], scale }, shaders: ['gfx_flash'] }), helpers(), [], [])[0].color
  assert.deepEqual(color(1.5), [0.52252, 0.11602, 0.52252])
  assert.deepEqual(color(3), [1, 0.52252, 1])
})

test('past Raw Front\'s limits a delay and life are cut to 60 seconds, a start to 100 m and a sheet\'s start, counted from 1, to its frames', () => {
  const warnings = []
  const [out] = emitter(element('Particle', {
    name: 'smoke',
    delay: '0 50000',
    life: 20000,
    origin: '10000 0 0 10000 0 0',
    sequenceFixedFrameValue: 20,
    shaders: ['gfx_sheet'],
  }), helpers({ gfx_sheet: [4, 4] }), [], warnings)
  assert.deepEqual(out.delay_seconds, [0, 50])
  assert.equal(out.life_seconds, 10)
  assert.deepEqual(out.from.box, { min: [0, 0, 100], max: [0, 0, 100] })
  assert.equal(out.sheet.start, 3)
  assert.equal(new Set(warnings).size, 3)
  const start = (frame) => emitter(element('Particle', { name: 'smoke', sequenceFixedFrameValue: frame, shaders: ['gfx_sheet'] }), helpers({ gfx_sheet: [4, 4] }), [], [])[0].sheet.start
  assert.equal(start(1), undefined)
  assert.equal(start(2), 1)
})

test('an image\'s name is cut, with a hash of the whole, so the effect\'s texture name fits 64 bytes', () => {
  assert.equal(fitted('muzzleflashes_heavy', 'gfx_flash'), 'gfx_flash')
  const effect = 'e'.repeat(40)
  const [one, two] = [fitted(effect, 'b'.repeat(40)), fitted(effect, `${'b'.repeat(39)}c`)]
  assert.equal(`${effect}_${one}`.length, 64)
  assert.notEqual(one, two)
})

test('a light\'s range is its largest size, its intensity dimming with its alpha and size, its hue kept whatever its scale', () => {
  const out = light(element('Light', {
    name: 'flash',
    life: 100,
    rgb: { curve: [[0, 1, 0.5, 0], [1, 1, 0.5, 0]] },
    alpha: { curve: [[0, 1], [1, 0]] },
    size: { curve: [[0, 1], [1, 1]], scale: 236.22 },
  }), () => {})
  assert.deepEqual(out, { color: [1, 0.214, 0], intensity: { keys: [[0, 200], [1, 0]] }, range: 6, life_seconds: 0.1 })
  const scaled = light(element('Light', { name: 'flash', rgb: { curve: [[0, 1, 0.5, 0], [1, 1, 0.5, 0]], scale: 1.307 } }), () => {}, [])
  assert.deepEqual(scaled.color, [1, 0.214, 0])
})

test('a decal is a mark of its own image, twice the size it starts at; an FxRunner one run for each of its count', () => {
  const decal = element('Decal', { name: 'crater', size: { curve: [[0, 1], [1, 1]], scale: '50 100' }, shaders: ['gfx_crater'] })
  assert.deepEqual(mark(decal, helpers().image, []), { texture: 'gfx_crater_mark.png', size: [2.54, 5.08] })
  const runs = runner(element('FxRunner', { name: 'sparks', count: 3, delay: '0 200', playfx: 'fx/sparks' }), helpers().run, () => {})
  assert.deepEqual(runs, [{ effect: 'effects/fx/sparks' }, { effect: 'effects/fx/sparks', delay_seconds: 0.1 }, { effect: 'effects/fx/sparks', delay_seconds: 0.2 }])
})

test('flesh_hit converts and Raw Front\'s import takes it', { skip: !existsSync(TOOLS) && `no ${TOOLS}` }, (context) => {
  const search = createSearch()
  if (!search.read('fx/impacts/flesh_hit.efx')) return context.skip('no fx/impacts/flesh_hit.efx')
  const repo = mkdtempSync(join(tmpdir(), 'rawfrontexport-'))
  context.after(() => rmSync(repo, { recursive: true, force: true }))
  writeFileSync(join(repo, '.rawfront-build'), '0.19-preview.2\n')
  const converted = convertEffectOnce('fx/impacts/flesh_hit', search, join(repo, 'content'), new Map())
  assert.equal(converted.path, 'effects/impacts_flesh_hit')
  assert.ok(converted.warnings.some((warning) => /spray_distant shows only from 1500 inches away/.test(warning)))
  const effect = JSON.parse(readFileSync(join(repo, 'content/effects/impacts_flesh_hit.effect.jsonc'), 'utf8'))
  assert.ok(effect.emitters.length > 0)
  const run = spawnSync(TOOLS, ['import', 'content', '--out', 'nl-infected'], { cwd: repo, encoding: 'utf8' })
  assert.equal(run.status, 0, run.stderr)
  assert.ok(existsSync(join(repo, 'nl-infected/effects/impacts_flesh_hit.effect')))
})
