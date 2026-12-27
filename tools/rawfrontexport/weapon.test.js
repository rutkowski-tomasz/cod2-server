// node --test tools/rawfrontexport/*.test.js: converts mp40_mp through the published rawfront-tools, and checks the
// clips, the item file's units and the sound aliases on made-up weapon files and aliases.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, existsSync, rmSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { createSearch } from '../shared/assets.js'
import { convertWeapon, hipOffset, writeMaxAmmoModule, clipsOf, weaponJoint, withNamedBones, heldTurn, withThrowableRest } from './weapon.js'
import { turnOf, degreesOf } from './pose.js'
import { joinRigs, rigidPieces } from './skinned.js'
import { parseMaterial } from '../shared/material.js'
import { itemOf } from './item.js'
import { burstEffect, trailEffect } from './weapon-effects.js'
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
  writeFileSync(join(repo, '.rawfront-build'), '0.19-preview.2\n')
  const paths = { repo, content: join(repo, 'content'), mod: join(repo, 'nl-infected') }
  const { name, entries, notes } = convertWeapon('mp40_mp', createSearch(), paths, { tools: TOOLS, turn: [0, 0, 0], sounds: new Map() })
  assert.equal(name, 'mp40')
  const written = readdirSync(join(repo, 'content/weapons/mp40')).sort()
  for (const clip of ['idle', 'sprint', 'fire', 'reload', 'raise', 'lower', 'melee', 'aim_fire']) assert.ok(written.includes(`${clip}.animation.jsonc`), clip)
  assert.ok(written.includes('mp40.glb'))
  const item = readFileSync(join(repo, 'nl-infected/weapons/mp40/mp40.item.luau'), 'utf8')
  assert.match(item, /model = "weapons\/mp40"/)
  assert.match(item, /magazine_round_count = 32,/)
  assert.match(item, /fire = \{ \{ 0, "sounds\/weap_mp40_fire" \} \}/)
  assert.ok(entries.some((entry) => entry.name === 'weap_mp40_fire'))
  assert.ok(existsSync(join(repo, 'content/sounds/weap_mp40_fire.wav')))
  assert.match(item, /muzzle_effect = "effects\/muzzleflashes_\w+"/)
  // Its muzzle where CoD2's idle puts tag_flash: 6.6 cm left of, 7.8 cm under and 13.7 cm nearer than Raw Front's place.
  assert.match(item, /hip_offset = \{\n\t\tright = -0\.066,\n\t\tup = -0\.078,\n\t\tforward = -0\.137,\n\t\}/)
  assert.match(item, /aim_gun_fov = 65,/)
  assert.ok(existsSync(join(repo, 'content/images/kill_mp40.png')))
  assert.ok(notes.some((note) => /^kill icon images\/kill_mp40: \d+ px wide at 80 high/.test(note)), notes.join('\n'))
})

test('a gun\'s hip_offset moves its muzzle to where CoD2\'s idle holds tag_flash, but not a gun turned far, nor one without', () => {
  const unturned = [0, 0, 0, 1]
  const bones = [{ name: 'j_gun' }, { name: 'tag_flash' }]
  // tag_flash 28 inches ahead, 3 to the right and 4 under the eye; Raw Front's muzzle 0.6 m ahead of its origin.
  const idle = [{ rotation: unturned, translation: [0, 0, 0] }, { rotation: unturned, translation: [28, -3, -4] }]
  assert.deepEqual(hipOffset(bones, idle, 0, [0, 0.1, 0.6]), { right: -0.074, up: -0.072, forward: -0.139 })
  assert.equal(hipOffset([{ name: 'j_gun' }], idle, 0, [0, 0.1, 0.6]), null)
  const turned = [{ rotation: [0, 0, Math.sin(Math.PI / 12), Math.cos(Math.PI / 12)], translation: [0, 0, 0] }, idle[1]]
  assert.equal(hipOffset(bones, turned, 0, [0, 0.1, 0.6]), null)
})

test('clips take the names Raw Front plays, one of an xanim its fallback plays left out', () => {
  const anims = Object.fromEntries(['idle', 'fire', 'fireLast', 'reload', 'melee', 'adsFire', 'drop'].map((anim) => [anim, {}]))
  const gun = { clipSize: '30', aimDownSight: '1', fireAnim: 'shoot', lastShotAnim: 'shoot' }
  assert.deepEqual(clipsOf(gun, anims).map((clip) => clip.name), ['idle', 'sprint', 'fire', 'reload', 'melee', 'lower', 'aim_fire'])
  assert.deepEqual(clipsOf({ ...gun, lastShotAnim: 'shoot_last' }, anims).map((clip) => clip.name), ['idle', 'sprint', 'fire', 'fire_last', 'reload', 'melee', 'lower', 'aim_fire'])
  // A melee weapon plays no gun's clip, and one with no sights no aimed clip.
  assert.deepEqual(clipsOf({ clipSize: '0', aimDownSight: '1' }, anims).map((clip) => clip.name), ['idle', 'melee', 'lower'])
  assert.deepEqual(clipsOf({ ...gun, aimDownSight: '0' }, anims).map((clip) => clip.name), ['idle', 'sprint', 'fire', 'reload', 'melee', 'lower'])
})

test('a turret with no model writes nothing, says why and removes what an earlier run wrote of it, its effects and kill icon too', (context) => {
  const repo = scratch(context)
  const paths = { repo, content: join(repo, 'content'), mod: join(repo, 'nl-infected') }
  const earlier = [
    join(paths.mod, 'weapons', '30cal_stand', '30cal_stand.item.luau'),
    ...['effects/30cal_stand_trail.effect.jsonc', 'effects/30cal_stand_burst.effect.jsonc', 'images/kill_30cal_stand.png'].map((file) => join(paths.content, file)),
  ]
  for (const file of earlier) mkdirSync(dirname(file), { recursive: true }), writeFileSync(file, '{}\n')
  const done = convertWeapon('30cal_stand_mp', createSearch(), paths, { tools: TOOLS, turn: [0, 0, 0], sounds: new Map() })
  assert.deepEqual(done.files, [])
  assert.deepEqual(done.warnings, ['a turret converts only with its "model" in convert.jsonc, the xmodel a script places it as, left out'])
  for (const file of earlier) assert.ok(!existsSync(file), file)
})

test('a turret with its model converts into that model, unrigged, its muzzle, grip and handguard marked, and its gunner\'s item', (context) => {
  const repo = scratch(context)
  const paths = { repo, content: join(repo, 'content'), mod: join(repo, 'nl-infected') }
  const done = convertWeapon('30cal_stand_mp', createSearch(), paths, { tools: TOOLS, turn: [0, 0, 0], model: 'weapon_30cal', sounds: new Map() })
  const gltf = JSON.parse(readFileSync(join(paths.content, 'weapons/30cal_stand/30cal_stand.gltf'), 'utf8'))
  assert.equal(gltf.skins, undefined)
  assert.deepEqual(gltf.nodes.find((node) => node.name === 'grip'), { name: 'grip' })
  // tag_butt, 49.63 inches behind the pivot and 10.95 over it: Raw Front loads no weapon without one.
  assert.deepEqual(gltf.nodes.find((node) => node.name === 'handguard').translation.map((metres) => Math.round(metres / 0.0254)), [0, 11, -50])
  // tag_flash, 3.26 inches before the pivot and 14.71 over it.
  assert.deepEqual(gltf.nodes.find((node) => node.name === 'muzzle').translation.map((metres) => Math.round(metres / 0.0254)), [0, 15, 3])
  const item = readFileSync(join(paths.mod, 'weapons/30cal_stand/30cal_stand.item.luau'), 'utf8')
  assert.match(item, /model = "weapons\/30cal_stand"/)
  assert.match(item, /fire_loop = \{ \{ 0, "sounds\/weap_cal30_loop" \} \}/)
  assert.match(item, /fire_stop = \{ \{ 0, "sounds\/weap_cal30_cooldown_plr" \} \}/)
  assert.ok(existsSync(join(paths.content, 'images/kill_30cal_stand.png')))
  assert.ok(!done.warnings.some((warning) => warning.includes('left out')), done.warnings.join('\n'))
})

test('a turret\'s item fires its bullets in playerSpread\'s cone, with no kick, ammo, reload or raise; its arcs are the mod\'s', () => {
  const file = {
    weaponClass: 'turret', weaponType: 'bullet', damage: '90', minDamage: '70', maxDamageRange: '2000', minDamageRange: '5000', fireTime: '0.1',
    playerSpread: '0.5', rifleBullet: '1', leftArc: '30', rightArc: '30', topArc: '10', bottomArc: '10', playerPositionDist: '46', horizViewJitter: '0.5',
  }
  const sounds = { fire_loop: [[0, 'sounds/loop']], fire_stop: [[0, 'sounds/cooldown']] }
  const { item, warnings } = itemOf(file, { model: 'weapons/turret', sounds, ownSounds: {}, soundRange: null, effects: { muzzle: 'effects/flash' } })
  assert.equal(item.title, 'turret')
  assert.deepEqual(item.falloff, { from: 50.8, to: 127, damage: 70 })
  assert.deepEqual([item.fire_interval_seconds, item.is_automatic, item.penetration_depth], [0.1, true, 0.4])
  assert.deepEqual([item.spread.standing, item.spread.crouched, item.spread.prone, item.spread.per_shot], [[0.5, 0.5], [0.5, 0.5], [0.5, 0.5], 0])
  assert.deepEqual([item.magazine_round_count, item.reserve_round_count, item.reload_seconds, item.raise_seconds, item.lower_seconds], [999, 0, 0, 0, 0])
  assert.deepEqual(item.max_gun_kick, { up: 0, left: 0 })
  assert.deepEqual([item.sounds, item.muzzle_effect], [sounds, 'effects/flash'])
  assert.deepEqual(warnings, ['dropped horizViewJitter 0.5'])
})

test('an off hand grenade is a throwable: spinning, its fuse, throw speed, radius and damage from its weapon file, a burst of none still hurting', () => {
  const file = {
    displayName: 'Grenade', weaponType: 'grenade', offhandClass: 'Frag Grenade', clipSize: '1', maxAmmo: '4', cookOffHold: '1', holdFireTime: '0.6',
    fireTime: '0.3', fireDelay: '0.1', fuseTime: '3.5', projectileSpeed: '940', projectileSpeedUp: '120', explosionRadius: '256',
    explosionInnerDamage: '800', explosionOuterDamage: '300', parallelDefaultBounce: '0.5', perpendicularDefaultBounce: '0.25', parallelWoodBounce: '0.7',
  }
  const projectile = { model: 'props/cod2/grenade', touch_sound: 'sounds/grenade_bounce', burst_effect: 'effects/grenade_burst' }
  const { item, warnings } = itemOf(file, { model: 'weapons/grenade', sounds: {}, ownSounds: {}, soundRange: null, projectile })
  assert.deepEqual(item, {
    title: 'Grenade', model: 'weapons/grenade', equipment_key: 'lethal', can_cook: true, magazine_round_count: 4, raise_seconds: 0.6,
    fire_interval_seconds: 0.3, fire_delay_seconds: 0.1, range: 208.077,
    projectile: {
      model: 'props/cod2/grenade', speed: 23.876, upward_speed: 3.048, gravity_scale: 1, spins_per_second: 2, touch: 'bounce', bounce_speed_scale: 0.375,
      touch_sound: 'sounds/grenade_bounce', fuse_seconds: 3.5, explosion: { radius: 6.502, damage: 800, min_damage: 300 }, burst_effect: 'effects/grenade_burst',
    },
    sway: item.sway, wander: item.wander,
  })
  assert.deepEqual(warnings, [])
  assert.equal(itemOf({ ...file, offhandClass: 'Smoke Grenade' }, { model: 'm', sounds: {}, ownSounds: {}, soundRange: null, projectile }).item.equipment_key, 'tactical')
  const none = itemOf({ ...file, projExplosionType: 'none' }, { model: 'm', sounds: {}, ownSounds: {}, soundRange: null, projectile }).item
  assert.deepEqual(none.projectile.explosion, { radius: 6.502, damage: 800, min_damage: 300 })
})

test('a rocket launcher fires one projectile, flying straight, wobbling and bursting as it touches anything, but one of type none', () => {
  const file = {
    displayName: 'Zooka', weaponType: 'projectile', clipSize: '1', shotCount: '1', projectileSpeed: '2000', projImpactExplode: '1', explosionRadius: '300',
    explosionInnerDamage: '700', explosionOuterDamage: '250', destabilizeDistance: '1000', destabilizationAngleMax: '10', destabilizationBaseTime: '0.1',
    destabilizationTimeReductionRatio: '0.8', projectileDLight: '200',
  }
  const effects = { muzzle: 'effects/flash', ownMuzzle: 'effects/flash' }
  const { item } = itemOf(file, { model: 'weapons/zooka', sounds: {}, ownSounds: {}, soundRange: null, effects, projectile: { model: 'props/cod2/rocket', trail_effect: 'effects/zooka_trail' } })
  assert.equal(item.pellet_count, undefined)
  assert.equal(item.muzzle_effect, 'effects/flash')
  assert.equal(item.own_muzzle_effect, undefined)
  assert.deepEqual(item.projectile, {
    model: 'props/cod2/rocket', speed: 50.8, wobble: { from_distance: 25.4, max_degrees: 10, interval_seconds: 0.1, interval_scale: 0.8 },
    trail_effect: 'effects/zooka_trail', touch: 'end', explosion: { radius: 7.62, damage: 700, min_damage: 250 },
  })
  const resting = itemOf({ ...file, projExplosionType: 'none' }, { model: 'm', sounds: {}, ownSounds: {}, soundRange: null, projectile: { model: 'props/cod2/bolt' } })
  assert.equal(resting.item.projectile.touch, 'bounce')
  const unshortened = itemOf({ ...file, destabilizationTimeReductionRatio: '0' }, { model: 'm', sounds: {}, ownSounds: {}, soundRange: null, projectile: { model: 'props/cod2/rocket' } })
  assert.equal(unshortened.item.projectile.wobble.interval_scale, 10)
})

test('a launcher\'s burst plays the default surface\'s explosion and the weapon\'s own; its trail rides the rocket, lit and heard', () => {
  const search = { read: (path) => (path === 'fx/iw_impacts.csv' ? Buffer.from('grenade_explode,default,fx/explosions/grenadeExp_blacktop.efx\r\n') : null) }
  const effect = (fx) => fx && { path: `effects/${fx.replace(/^fx\//, '').replace(/\.efx$/, '').replace(/\//g, '_')}` }
  const sound = (alias) => alias && { path: `sounds/${alias}`, delaySeconds: 0, distanceMax: 1500 }
  assert.deepEqual(burstEffect({ projExplosionEffect: 'fx/nl/ice', projExplosionSound: 'glass' }, { search, effect, sound }), {
    emitters: [],
    runs: [{ effect: 'effects/explosions_grenadeExp_blacktop' }, { effect: 'effects/nl_ice' }],
    sounds: [{ sound: 'sounds/grenade_explode_default', range: 38.1, category: 'weapons' }, { sound: 'sounds/glass', range: 38.1, category: 'weapons' }],
  })
  assert.equal(burstEffect({ projExplosionType: 'none' }, { search, effect, sound }), null)
  const trail = trailEffect({ projectileDLight: '200', projectileRed: '0.75', projectileGreen: '0.3', projectileBlue: '1' }, { effect: { emitters: [{ kind: 'none' }] } }, sound('rocket_fly'))
  assert.deepEqual(trail, {
    emitters: [{ kind: 'none' }],
    lights: [{ color: [0.75, 0.3, 1], intensity: 143.4, range: 5.08, life_seconds: 30 }],
    sounds: [{ sound: 'sounds/rocket_fly', is_looping: true, range: 38.1, category: 'weapons' }],
  })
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

test('an asset read from a folder with a credits file carries its credit', (context) => {
  const repo = scratch(context)
  const folder = join(repo, 'nl2.iwd', 'xwing')
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'xwing_credits.txt'), 'Based on "Xwing" by GaryPhelps,\nlicensed under CC-BY-4.0.\n')
  writeAssetsFile(repo, [{ name: 'model nl_xwing', files: [], sources: new Set([folder]) }])
  assert.match(readFileSync(join(repo, 'ASSETS.md'), 'utf8'), /^Credit: Based on "Xwing" by GaryPhelps, licensed under CC-BY-4\.0\.$/m)
})

test('all refuses --turn and --model, which are a weapon\'s', () => {
  for (const [option, value] of [['turn', '0,90,0'], ['model', 'weapon_30cal']]) {
    const run = spawnSync(process.execPath, [join(import.meta.dirname, 'rawfrontexport.js'), 'all', 'convert.jsonc', '--tools', TOOLS, `--${option}`, value], { encoding: 'utf8' })
    assert.equal(run.status, 1)
    assert.match(run.stderr, new RegExp(`--${option} is the weapon command's; give a weapon its "${option}" in convert\\.jsonc`))
  }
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

// A bone as readRig gives one: its parent, unturned at its place.
const bone = (name, parent = -1, offset = [0, 0, 0]) => ({ name, parent, offset, fileOffset: offset, rotation: [0, 0, 0, 1] })
const HANDS = { bones: [bone('tag_view'), bone('tag_torso', 0), bone('tag_weapon', 1)], surfaces: [] }

test('a gun of one root is weapon by it; one of several by tag_weapon, so convert keeps its body', () => {
  const mp40 = { bones: [bone('j_gun'), bone('j_bolt', 0), bone('j_clip', 0)], surfaces: [] }
  const joined = joinRigs(HANDS, mp40, 'tag_weapon')
  assert.equal(joined.bones[weaponJoint(joined, HANDS)].name, 'j_gun')
  // sig_mp's viewmodel_sg552: its bolt first, its body beside it, and a tag_weapon of its own.
  const sig = { bones: [bone('j_bolt'), bone('j_clip'), bone('j_gun'), bone('tag_flash'), bone('tag_weapon')], surfaces: [] }
  const sigJoined = joinRigs(HANDS, sig, 'tag_weapon')
  assert.equal(sigJoined.bones[weaponJoint(sigJoined, HANDS)].name, 'tag_weapon')
  // One root, but a surface on tag_weapon beside it, which convert would drop under j_gun.
  const beside = { bones: [bone('j_gun')], surfaces: [{ skinIndices: [0, 0, 0, 0], skinWeights: [1, 0, 0, 0] }] }
  const besideJoined = joinRigs(HANDS, beside, 'tag_weapon')
  besideJoined.surfaces[0] = { skinIndices: [2, 3, 0, 0], skinWeights: [0.5, 0.5, 0, 0] }
  assert.equal(besideJoined.bones[weaponJoint(besideJoined, HANDS)].name, 'tag_weapon')
})

test('a gun bone named as one of the hands\' is that bone, as saw_mp brings its own tag_view to tag_weapon', () => {
  const saw = {
    bones: [bone('tag_view'), bone('tag_torso', 0), bone('tag_weapon', 1), bone('j_gun', 2, [1, 0, 0])],
    surfaces: [{ skinIndices: [3, 3, 3, 3], skinWeights: [1, 0, 0, 0] }],
  }
  const joined = joinRigs(HANDS, saw, 'tag_weapon')
  assert.deepEqual(joined.bones.map((b) => b.name), ['tag_view', 'tag_torso', 'tag_weapon', 'j_gun'])
  assert.equal(joined.bones[3].parent, 2)
  assert.deepEqual(joined.surfaces[0].skinIndices, [3, 3, 3, 3])
  assert.equal(joined.bones[weaponJoint(joined, HANDS)].name, 'j_gun')
})

test('a surface on two of a gun\'s bones hangs a piece from each, each triangle from the bone it follows most', () => {
  // Bone 0 at the origin, bone 1 an inch along x; two triangles, the first on bone 0, the second mostly on bone 1.
  const bind = [{ rotation: [0, 0, 0, 1], translation: [0, 0, 0] }, { rotation: [0, 0, 0, 1], translation: [1, 0, 0] }]
  const corner = (bone, at, other = bone, weight = 1) => ({ bone, at, other, weight })
  const corners = [corner(0, [0, 0, 0]), corner(0, [0, 1, 0]), corner(0, [0, 0, 1]), corner(1, [0, 0, 0]), corner(1, [0, 1, 0]), corner(1, [0, 0, 1], 0, 0.6)]
  const s = {
    skinIndices: corners.flatMap((c) => [c.bone, c.other, 0, 0]),
    skinWeights: corners.flatMap((c) => [c.weight, 1 - c.weight, 0, 0]),
    // Each corner's place from each of its bones: bone 1's corners from bone 0 lie an inch further along x.
    bonePositions: corners.flatMap((c) => [...c.at, ...(c.other === c.bone ? c.at : [c.at[0] + 1, c.at[1], c.at[2]]), 0, 0, 0, 0, 0, 0]),
    localNormals: corners.flatMap(() => [1, 0, 0]),
    uvs: corners.flatMap(() => [0, 0]),
    indices: [0, 1, 2, 3, 4, 5],
  }
  const pieces = rigidPieces(s, bind)
  assert.deepEqual(pieces.map((piece) => piece.bone), [0, 1])
  assert.deepEqual(pieces[1].indices, [0, 1, 2])
  // Corners are where the bind puts them, from their piece's bone: the blended corner too.
  assert.deepEqual(pieces[1].positions.map((x) => +x.toFixed(6)), [0, 0, 0, 0, 1, 0, 0, 0, 1])
})

test('a throwable faces the eye\'s way: its turn is the weapon joint\'s from the eye, after the configured one', () => {
  const still = { rotation: [0, 0, 0, 1], translation: [0, 0, 0] }
  assert.deepEqual(heldTurn([0, 0, 0], still, still).map((d) => +d.toFixed(6) + 0), [0, 0, 0])
  // A grenade's j_gun turned 45° about CoD2's z, up, is Raw Front's 45° about y.
  const turned = { rotation: [0, 0, Math.sin(Math.PI / 8), Math.cos(Math.PI / 8)], translation: [5, 0, 0] }
  assert.deepEqual(heldTurn([0, 0, 0], still, turned).map((d) => +d.toFixed(6) + 0), [0, 45, 0])
  assert.deepEqual(heldTurn([0, 10, 0], still, turned).map((d) => +d.toFixed(6) + 0), [0, 55, 0])
  // Only its turn from the eye counts: an eye turned with it gives none.
  assert.deepEqual(heldTurn([0, 0, 0], turned, turned).map((d) => +d.toFixed(6) + 0), [0, 0, 0])
  // The configured turn first: 90° about x, then the joint's 45° about y, is 45° about z after 90° about x.
  assert.deepEqual(heldTurn([90, 0, 0], still, turned).map((d) => +d.toFixed(6) + 0), [90, 0, 45])
})

test('a material whose state bits cull nothing is two-sided', () => {
  const material = (loadBits) => {
    const buf = Buffer.alloc(0x80)
    buf.write('weapon_sg552\0', 0x50, 'latin1')
    buf.write('weapon_rif_sg552\0', 0x60, 'latin1')
    buf.write('phong_replace_spec\0', 0x70, 'latin1')
    buf.writeUInt32LE(0x50, 0x00)
    buf.writeUInt32LE(0x60, 0x04)
    buf.writeUInt32LE(0x70, 0x38)
    buf.writeUInt32LE(0x7f, 0x3c)
    buf.writeUInt32LE(loadBits, 0x2c)
    return parseMaterial(buf)
  }
  // viewmodel_sg552's state bits, then the MP40's.
  assert.equal(material(0x28124812).isTwoSided, true)
  assert.equal(material(0x28128812).isTwoSided, false)
})

test('a throwable rests as its holdFire starts, a gun as its idle', () => {
  const keys = (values) => ({ frames: [0, 10], values })
  const holdFire = { frames: 11, fps: 30, bones: [{ name: 'j_gun', translations: keys([1, 2, 3, 4, 5, 6]) }] }
  const idle = { frames: 1, fps: 30, bones: [] }
  const grenade = { weaponType: 'grenade', offhandClass: 'Frag Grenade' }
  const rested = withThrowableRest(grenade, { idle, holdFire })
  assert.deepEqual(rested.idle.bones, [{ name: 'j_gun', rotations: undefined, translations: { frames: [0], values: [1, 2, 3] } }])
  assert.equal(rested.idle.frames, 1)
  assert.equal(withThrowableRest({ weaponType: 'bullet' }, { idle, holdFire }).idle, idle)
})

test('a turn\'s degrees about x, then y, then z come back from its quaternion', () => {
  for (const turn of [[0, 0, 0], [90, 0, 0], [10, 20, 30], [-45, 60, 170], [0, -80, -90]]) {
    assert.deepEqual(degreesOf(turnOf(turn).rotation).map((d) => +d.toFixed(6) + 0), turn)
  }
})

test('a gun bone CoD2 left unnamed is named, so convert takes it as the weapon joint', () => {
  const axe = { bones: [bone(''), bone('', 0), bone('tag_flash', 0)], surfaces: [] }
  assert.deepEqual(withNamedBones(axe).bones.map((b) => b.name), ['gun', 'gun_1', 'tag_flash'])
  const joined = joinRigs(HANDS, withNamedBones(axe), 'tag_weapon')
  assert.equal(joined.bones[weaponJoint(joined, HANDS)].name, 'gun')
})

test('the max ammo module keeps every weapon\'s maxAmmo between runs, sorted, and drops a weapon left out', (context) => {
  const repo = scratch(context)
  const paths = { content: join(repo, 'content'), mod: join(repo, 'nl-infected') }
  writeMaxAmmoModule(paths, 'mp40', 330)
  writeMaxAmmoModule(paths, 'beretta', 70)
  const path = writeMaxAmmoModule(paths, 'hbat', 0)
  assert.equal(path, join(paths.mod, 'weapons', 'max_ammo.shared.luau'))
  assert.match(readFileSync(path, 'utf8'), /\nreturn \{\n\tberetta = 70,\n\thbat = 0,\n\tmp40 = 330,\n\}\n$/)
  writeMaxAmmoModule(paths, 'hbat', null)
  assert.match(readFileSync(path, 'utf8'), /\nreturn \{\n\tberetta = 70,\n\tmp40 = 330,\n\}\n$/)
})
