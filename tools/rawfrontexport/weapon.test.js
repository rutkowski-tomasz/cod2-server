// node --test tools/rawfrontexport/*.test.js: converts mp40_mp through the published rawfront-tools, and checks the
// clips, the item file's units and the sound aliases on made-up weapon files and aliases.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, existsSync, rmSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { createSearch } from '../shared/assets.js'
import { convertWeapon, clipsOf } from './weapon.js'
import { itemOf } from './item.js'
import { convertSound, convertSoundOnce, writeAliasModule, writeWav } from './sound.js'
import { recording, writeAssetsFile } from './sources.js'

const TOOLS = process.env.RAWFRONT_TOOLS ?? '/usr/local/bin/rawfront-tools'

function scratch(context) {
  const repo = mkdtempSync(join(tmpdir(), 'rawfrontexport-'))
  context.after(() => rmSync(repo, { recursive: true, force: true }))
  return repo
}

test('mp40_mp converts into a weapon, its animations, sounds and item file', { skip: !existsSync(TOOLS) && `no ${TOOLS}` }, (context) => {
  const repo = scratch(context)
  writeFileSync(join(repo, '.rawfront-build'), '0.17\n')
  const paths = { repo, content: join(repo, 'content'), mod: join(repo, 'nl-infected') }
  const { name, entries } = convertWeapon('mp40_mp', createSearch(), paths, { tools: TOOLS, turn: [0, 0, 0], sounds: new Map() })
  assert.equal(name, 'mp40')
  const written = readdirSync(join(repo, 'content/weapons/mp40')).sort()
  for (const clip of ['idle', 'fire', 'reload', 'raise', 'lower', 'melee', 'aim_fire']) assert.ok(written.includes(`${clip}.animation.jsonc`), clip)
  assert.ok(written.includes('mp40.glb'))
  const item = readFileSync(join(repo, 'nl-infected/weapons/mp40/mp40.item.luau'), 'utf8')
  assert.match(item, /model = "weapons\/mp40"/)
  assert.match(item, /magazine_round_count = 32,/)
  assert.match(item, /fire = \{ \{ 0, "sounds\/weap_mp40_fire" \} \}/)
  assert.ok(entries.some((entry) => entry.name === 'weap_mp40_fire'))
  assert.ok(existsSync(join(repo, 'content/sounds/weap_mp40_fire.wav')))
})

test('clips take the names Raw Front plays, one of an xanim its fallback plays left out', () => {
  const anims = Object.fromEntries(['idle', 'fire', 'fireLast', 'reload', 'melee', 'adsFire', 'drop'].map((anim) => [anim, {}]))
  const gun = { clipSize: '30', aimDownSight: '1', fireAnim: 'shoot', lastShotAnim: 'shoot' }
  assert.deepEqual(clipsOf(gun, anims).map((clip) => clip.name), ['idle', 'fire', 'reload', 'melee', 'lower', 'aim_fire'])
  assert.deepEqual(clipsOf({ ...gun, lastShotAnim: 'shoot_last' }, anims).map((clip) => clip.name), ['idle', 'fire', 'fire_last', 'reload', 'melee', 'lower', 'aim_fire'])
  // A melee weapon plays no gun's clip, and one with no sights no aimed clip.
  assert.deepEqual(clipsOf({ clipSize: '0', aimDownSight: '1' }, anims).map((clip) => clip.name), ['idle', 'melee', 'lower'])
  assert.deepEqual(clipsOf({ ...gun, aimDownSight: '0' }, anims).map((clip) => clip.name), ['idle', 'fire', 'reload', 'melee', 'lower'])
})

test('a grenade or a rocket writes nothing, says why and removes what an earlier run wrote of it', (context) => {
  const repo = scratch(context)
  const paths = { repo, content: join(repo, 'content'), mod: join(repo, 'nl-infected') }
  for (const [weapon, name] of [['grenade_mp', 'grenade'], ['panzerschreck_mp', 'panzerschreck']]) {
    const earlier = join(paths.mod, 'weapons', name, `${name}.item.luau`)
    mkdirSync(dirname(earlier), { recursive: true })
    writeFileSync(earlier, 'return {}\n')
    const done = convertWeapon(weapon, createSearch(), paths, { tools: TOOLS, turn: [0, 0, 0], sounds: new Map() })
    assert.deepEqual(done.files, [])
    assert.match(done.warnings[0], /^weaponType (grenade|projectile) does not convert yet, left out$/)
    assert.ok(!existsSync(dirname(earlier)), name)
  }
})

test('a sound a weapon converted first still names its sources, Activision\'s marked, when listed after it', (context) => {
  const repo = scratch(context)
  const wav = join(repo, 'a.wav')
  writeWav(wav, 22050, [0, 0.5], 1)
  const iwd = '/home/Dev/cod2-binaries/1_0/iw_05.iwd'
  const search = { *readAll(name) { if (name === 'sound/a.wav') yield { path: iwd, buf: readFileSync(wav) } }, list: () => [] }
  const aliases = new Map([['weap_gun_fire', [{ file: 'sound/a.wav', volMin: 1, volMax: 1, pitchMin: 1, pitchMax: 1, delayMs: 0, distMax: 100 }]]])
  const sounds = new Map()
  const content = join(repo, 'content')
  const byWeapon = recording(search)
  convertSoundOnce('weap_gun_fire', aliases, byWeapon, content, sounds)
  const bySound = recording(search)
  convertSoundOnce('weap_gun_fire', aliases, bySound, content, sounds)
  assert.deepEqual([...bySound.sources], [iwd])
  writeAssetsFile(repo, [{ name: 'sound weap_gun_fire', files: [], sources: bySound.sources }])
  assert.match(readFileSync(join(repo, 'ASSETS.md'), 'utf8'), /From ~\/Dev\/cod2-binaries\/1_0\/iw_05\.iwd \(\*\*Activision's\*\*\)\./)
})

test('all refuses --turn, which is a weapon\'s', () => {
  const run = spawnSync(process.execPath, [join(import.meta.dirname, 'rawfrontexport.js'), 'all', 'convert.jsonc', '--tools', TOOLS, '--turn', '0,90,0'], { encoding: 'utf8' })
  assert.equal(run.status, 1)
  assert.match(run.stderr, /--turn is the weapon command's; give a weapon its "turn" in convert\.jsonc/)
})

test('a hip spread at rest above its most is the most at both', () => {
  const file = { displayName: 'Shotgun', clipSize: '6', hipSpreadStandMin: '5', hipSpreadMax: '4', hipSpreadDuckedMin: '2', hipSpreadDuckedMax: '3' }
  const { item, warnings } = itemOf(file, { model: 'weapons/shotgun', sounds: {}, ownSounds: {}, soundRange: null })
  assert.deepEqual([item.spread.standing, item.spread.crouched], [[4, 4], [2, 3]])
  assert.ok(warnings.includes('hipSpreadStandMin 5 is above hipSpreadMax 4: both 4'))
})

test('an item file takes metres, a range and a penetration, and says what it drops', () => {
  const locations = ['Head', 'Neck', 'TorsoUpper', 'TorsoLower', 'RightArmUpper', 'RightArmLower', 'RightHand', 'RightLegUpper', 'RightLegLower', 'RightFoot']
  const file = {
    ...Object.fromEntries(locations.flatMap((location) => [[`loc${location}`, '1'], [`loc${location.replace('Right', 'Left')}`, '1']])),
    displayName: 'Gun', clipSize: '10', startAmmo: '40', damage: '50', minDamage: '20', maxDamageRange: '1000', minDamageRange: '2000',
    fireTime: '0.1', reloadTime: '2', reloadEmptyTime: '2.5', reloadAddTime: '1.5', rifleBullet: '1', dropTime: '0.4', raiseTime: '0.5',
    swayMaxAngle: '4', swayHorizScale: '0.5', swayVertScale: '0.25', hipIdleAmount: '30', locHead: '3', locLeftHand: '0.5', unknownKey: '7',
  }
  const { item, warnings } = itemOf(file, { model: 'weapons/gun', sounds: {}, ownSounds: {}, soundRange: null })
  assert.deepEqual(item.falloff, { from: 25.4, to: 50.8, damage: 20 })
  assert.equal(item.range, 208.077)
  assert.equal(item.penetration_depth, 0.4)
  assert.deepEqual([item.reload_seconds, item.reload_empty_seconds, item.rounds_in_seconds], [2, 2.5, 1.5])
  assert.deepEqual(item.location_damage_scales, { head: 3 })
  assert.deepEqual([item.sway.max_turn_speed, item.sway.up, item.sway.side], [240, 0.0508, 0.0254])
  assert.equal(item.wander.amount, 0.3)
  assert.equal(item.sprint_raise_seconds, 0.5)
  assert.ok(warnings.some((warning) => warning.includes('locLeftHand 0.5 differ')))
  assert.ok(warnings.some((warning) => warning.includes('unknownKey 7')))
})

test('a sound alias of three files makes three sounds, and its module keeps the aliases written before', (context) => {
  const repo = scratch(context)
  const wav = (path) => {
    writeWav(join(repo, 'source', path), 22050, [0, 0.5, -0.5, 0.25], 1)
    return readFileSync(join(repo, 'source', path))
  }
  const files = new Map(['a.wav', 'b.wav', 'c.wav'].map((path) => [`sound/${path}`, wav(path)]))
  const search = { read: (name) => files.get(name) ?? null }
  const entry = (file) => ({ file: `sound/${file}`, volMin: 0.6, volMax: 0.8, pitchMin: 0.9, pitchMax: 1.1, delayMs: 50, distMax: 2000 })
  const aliases = new Map([['weap_gun_fire', ['a.wav', 'b.wav', 'c.wav'].map(entry)], ['weap_gun_reload', [entry('a.wav')]]])
  const content = join(repo, 'content')
  const fire = convertSound('Weap_Gun_Fire', aliases, search, content)
  assert.deepEqual(fire.files.map((file) => file.slice(content.length + 1)), ['sounds/weap_gun_fire.wav', 'sounds/weap_gun_fire_2.wav', 'sounds/weap_gun_fire_3.wav'])
  assert.deepEqual([fire.path, fire.delaySeconds, fire.distanceMax], ['sounds/weap_gun_fire', 0.05, 2000])
  const mod = join(repo, 'nl-infected')
  writeAliasModule({ content, mod }, [fire.entry])
  writeAliasModule({ content, mod }, [convertSound('weap_gun_reload', aliases, search, content).entry])
  const module = readFileSync(join(mod, 'sounds/aliases.shared.luau'), 'utf8')
  assert.match(module, /\tweap_gun_fire = \{\n\t\tsounds = \{ "sounds\/weap_gun_fire", "sounds\/weap_gun_fire_2", "sounds\/weap_gun_fire_3" \},\n\t\tvolume = \{ 0.6, 0.8 \},\n\t\tpitch = \{ 0.9, 1.1 \},\n\t\},/)
  assert.match(module, /\tweap_gun_reload = \{/)
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(join(content, 'sounds/aliases.json'), 'utf8'))), ['weap_gun_fire', 'weap_gun_reload'])
  assert.deepEqual(convertSound('weap_none', aliases, search, content), { why: 'no sound alias weap_none' })
})
