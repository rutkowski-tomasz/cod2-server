// node --test tools/rawfrontexport/*.test.js: a map's ambient loop, read from its script and converted as a sound.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, existsSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir, homedir } from 'node:os'
import { createSearch } from '../shared/assets.js'
import { ambientAlias, convertAmbient } from './ambient.js'

const ALIASES = join(homedir(), 'Dev/nl-cod2-zom-iwds/iwds/zz.iwd/all/soundaliases/sounds.csv')

test('the ambient alias is the first ambientPlay\'s, none without one', () => {
  assert.equal(ambientAlias('main()\n{\n\tambientPlay( "ambient_africa_nl" );\n\tambientPlay("other");\n}'), 'ambient_africa_nl')
  assert.equal(ambientAlias('main()\n{\n\tsetExpFog(0.0001, 0, 0, 0, 0);\n}'), null)
  assert.equal(ambientAlias(null), null)
})

test('a map\'s ambient loop is converted once a run and named by its module', { skip: !existsSync(ALIASES) && `no ${ALIASES}` }, (context) => {
  const content = mkdtempSync(join(tmpdir(), 'rawfrontexport-ambient-'))
  context.after(() => rmSync(content, { recursive: true, force: true }))
  const search = createSearch()
  const sounds = new Map()
  const first = convertAmbient('mp_one', 'ambient_space_nl', search, content, sounds)
  assert.match(first.module, /^-- mp_one's ambient loop, .*\nreturn \{ sound = "sounds\/ambient_space_nl" \}\n$/)
  assert.deepEqual(first.files, [join(content, 'sounds/ambient_space_nl.wav')])
  assert.deepEqual(first.warnings, [])
  const again = convertAmbient('mp_two', 'ambient_space_nl', search, content, sounds)
  assert.deepEqual(again.files, [])
  assert.match(again.module, /sound = "sounds\/ambient_space_nl"/)
})

test('a map with no ambient loop, or one its alias\'s loadspec leaves out, gets an empty module', { skip: !existsSync(ALIASES) && `no ${ALIASES}` }, () => {
  const search = createSearch()
  const none = convertAmbient('mp_one', null, search, tmpdir(), new Map())
  assert.match(none.module, /\nreturn \{\}\n$/)
  assert.deepEqual(none.warnings, [])
  // Stock CoD2's ambient_france loads on its own France maps alone.
  const cake = convertAmbient('mp_cake', 'ambient_france', search, tmpdir(), new Map())
  assert.match(cake.module, /\nreturn \{\}\n$/)
  assert.deepEqual(cake.files, [])
  assert.deepEqual(cake.warnings, ['ambient ambient_france: its loadspec leaves mp_cake out, so CoD2 plays nothing'])
  const missing = convertAmbient('mp_one', 'no_such_alias', search, tmpdir(), new Map())
  assert.deepEqual(missing.warnings, ['ambient no sound alias no_such_alias'])
})
