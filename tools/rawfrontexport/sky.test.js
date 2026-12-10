import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { writeMapSky, direction } from './sky.js'

test('the painted sun is where CoD2 puts it', (context) => {
  const repo = mkdtempSync(join(tmpdir(), 'rawfrontexport-'))
  context.after(() => rmSync(repo, { recursive: true, force: true }))
  // CoD2's sun 30 degrees up toward +Y, which is Raw Front's -Z.
  const worldspawn = { sundirection: '-30 90 0', sunlight: '1.2' }
  const { image, warnings } = writeMapSky({ name: 'test', worldspawn, search: { read: () => null }, content: join(repo, 'content'), mod: join(repo, 'mod') })
  assert.equal(image, 'skies/test')
  assert.deepEqual(warnings, [])
  const hdr = readFileSync(join(repo, 'content/skies/test.hdr'))
  const header = hdr.indexOf('+X 2048\n') + 8
  let brightest = 0
  for (let i = header; i < hdr.length; i += 4) if (hdr[i + 3] > hdr[brightest + 3]) brightest = i
  const pixel = (brightest - header) / 4
  const sun = direction(pixel % 2048, Math.floor(pixel / 2048))
  const expected = [0, Math.sin(Math.PI / 6), -Math.cos(Math.PI / 6)]
  assert.ok(sun.every((c, k) => Math.abs(c - expected[k]) < 0.01), `${sun}`)
  const own = JSON.parse(readFileSync(join(repo, 'mod/skies/test.jsonc'), 'utf8'))
  assert.deepEqual(own, { time_of_day: 'day', sun_light: [2.1, 2.1, 2.1] })
})

test('the sun is its colour\'s hue times sunlight less ambient, as cod2rad lights it', (context) => {
  const repo = mkdtempSync(join(tmpdir(), 'rawfrontexport-'))
  context.after(() => rmSync(repo, { recursive: true, force: true }))
  // mp_loop's suncolor, as cod2rad scales it to a largest part of 1.
  const worldspawn = { sunlight: '1', ambient: '0.2', suncolor: '100 100 105' }
  writeMapSky({ name: 'test', worldspawn, search: { read: () => null }, content: join(repo, 'content'), mod: join(repo, 'mod') })
  const own = JSON.parse(readFileSync(join(repo, 'mod/skies/test.jsonc'), 'utf8'))
  assert.deepEqual(own.sun_light, [1.333, 1.333, 1.4])
})
