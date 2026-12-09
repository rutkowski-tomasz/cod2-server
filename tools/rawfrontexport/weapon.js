// A CoD2 weapon file as a Raw Front weapon: its gun and hands with their view animations through
// `rawfront-tools convert --weapon` (`guides/weapon-with-arms.md`), its sounds and icons, and its item file (item.js).
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { readRig } from '../shared/xmodel.js'
import { readWeaponFile, xmodelPath, gunAnims } from '../mapview/bundle.js'
import { withLocalNormals, joinRigs, writeSkinned, poseAt, compose, invert } from './skinned.js'
import { handsSkeleton, skeletonFile } from './arms.js'
import { assetName } from './names.js'
import { isMelee, aims, itemOf } from './item.js'
import { convertSound } from './sound.js'
import { convertImage } from './image.js'
import { luauModule } from './luau.js'
import { readSoundAliases } from '../mapview/sound-aliases.js'
import { METRES_PER_INCH } from './axes.js'
import { toMillimetre, toThousandth } from './numbers.js'

// Each view animation (gunAnims') by the name Raw Front plays it as, the idle first: the weapon rests as the first
// animation starts. `aimed` ones play with the sights up; `like` names the animation Raw Front plays in its place, so
// one of the same xanim is left out. CoD2's adsUpAnim and adsDownAnim are left out: Raw Front holds a weapon at the hip
// where it holds every weapon, not where CoD2's viewmodel does, so it moves the weapon to the eye and back itself.
const CLIPS = [
  { anim: 'idle', name: 'idle', key: 'idleAnim' },
  { anim: 'idleEmpty', name: 'idle_empty', key: 'emptyIdleAnim', like: 'idleAnim' },
  { anim: 'fire', name: 'fire', key: 'fireAnim', isGun: true },
  { anim: 'fireLast', name: 'fire_last', key: 'lastShotAnim', like: 'fireAnim', isGun: true },
  { anim: 'rechamber', name: 'rechamber', key: 'rechamberAnim', isGun: true },
  { anim: 'reload', name: 'reload', key: 'reloadAnim', isGun: true },
  { anim: 'reloadEmpty', name: 'reload_empty', key: 'reloadEmptyAnim', like: 'reloadAnim', isGun: true },
  { anim: 'reloadStart', name: 'reload_start', key: 'reloadStartAnim', isGun: true },
  { anim: 'reloadEnd', name: 'reload_end', key: 'reloadEndAnim', isGun: true },
  { anim: 'melee', name: 'melee', key: 'meleeAnim' },
  { anim: 'holdFire', name: 'hold', key: 'holdFireAnim' },
  { anim: 'raise', name: 'raise', key: 'raiseAnim' },
  { anim: 'drop', name: 'lower', key: 'dropAnim' },
  { anim: 'adsFire', name: 'aim_fire', key: 'adsFireAnim', isAimed: true },
  { anim: 'adsFireLast', name: 'aim_fire_last', key: 'adsLastShotAnim', isAimed: true },
  { anim: 'adsRechamber', name: 'aim_rechamber', key: 'adsRechamberAnim', isAimed: true },
]

// The animations Raw Front plays of the weapon file `file`, CLIPS' of those in `anims` (gunAnims').
export function clipsOf(file, anims) {
  return CLIPS.filter((clip) => anims[clip.anim] && !(clip.isGun && isMelee(file)) && !(clip.isAimed && !aims(file)))
    .filter((clip) => !clip.like || file[clip.key] !== file[clip.like])
}

// The name Raw Front's files give the weapon `weapon`: mp40_mp is mp40.
export const weaponName = (weapon) => assetName(weapon.replace(/_mp$/i, ''))

// Converts the weapon file `weapon` into `<content>/weapons/<name>/` by `tools` (the published rawfront-tools, run in
// `repo`), turned `turn` degrees (x, y, z) so its barrel faces +Z. Gives the files written, the weapon file and the
// lengths in seconds of the animations written, by name, for its item file; throws on a missing model or a failed
// convert.
export function convertWeaponModel(weapon, search, { repo, content }, { tools, turn }) {
  const file = readWeaponFile(weapon, search)
  if (!file) throw new Error(`${weapon}: no weapon file weapons/mp/${weapon}`)
  const name = weaponName(weapon)
  const hands = readRig([xmodelPath(file.handModel)], search)
  const gun = readRig([xmodelPath(file.gunModel)], search)
  if (!hands || !gun) throw new Error(`${weapon}: its model ${hands ? file.gunModel : file.handModel} is missing`)
  const rig = joinRigs(withLocalNormals(hands), withLocalNormals(gun), 'tag_weapon')
  const root = gun.bones[0].name
  const rootIndex = hands.bones.length

  const anims = gunAnims(file, search)
  const clips = clipsOf(file, anims)
  const markers = ['tag_flash', 'tag_brass'].filter((tag) => rig.bones.some((b) => b.name === tag))
    .map((tag) => ({ name: tag === 'tag_flash' ? 'muzzle' : 'ejection', bone: tag }))
  const idle = poseAt(rig.bones, anims.idle, 0)
  let view = null
  if (aims(file) && anims.aimed) {
    // The sights are where the eye is, at the viewmodel's origin, as the sights are fully up.
    const aimed = poseAt(rig.bones, anims.aimed, 0)
    markers.push({ name: 'sight', bone: root, ...invert(aimed[rootIndex]) })
    // An aimed animation is moved so the gun is where the idle holds it as the sights are fully up: Raw Front plays
    // it from the weapon held at the eye.
    view = compose(compose(idle[rootIndex], invert(aimed[rootIndex])), aimed[0])
  }

  const folder = mkdtempSync(join(tmpdir(), 'rawfrontexport-'))
  try {
    const source = join(folder, `${name}.gltf`)
    const written = writeSkinned(source, {
      ...rig,
      markers,
      bindAnim: anims.idle,
      rigid: gun.bones.map((bone) => bone.name),
      clips: clips.map((clip) => ({ name: clip.name, anim: anims[clip.anim], view: clip.isAimed ? view : null })),
    }, search)
    const joints = Object.fromEntries(Object.entries(handsSkeleton()).filter(([, joint]) => typeof joint !== 'string' || written.joints.includes(joint)))
    writeFileSync(join(folder, `${name}.skeleton.jsonc`), skeletonFile(joints))
    const out = join(content, 'weapons', name)
    rmSync(out, { recursive: true, force: true })
    const run = spawnSync(tools, ['convert', source, '--weapon', root, '--turn', turn.join(','), '--out', out], { cwd: repo, encoding: 'utf8' })
    if (run.status !== 0) throw new Error(`${weapon}: ${tools} convert failed:\n${run.stdout}${run.stderr}`)
    const lengths = Object.fromEntries(clips.map((clip) => [clip.name, Math.max(1, anims[clip.anim].frames - 1) / anims[clip.anim].fps]))
    return { name, file, anims, clips, lengths, skipped: written.skipped, said: `${run.stdout}${run.stderr}`.trim() }
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

// The sounds each animation plays, by the weapon file's keys: others hear `<key>`, the holder `<key>Player`.
const SOUNDS = [
  { name: 'fire', key: 'fireSound' },
  { name: 'fire_last', key: 'lastShotSound' },
  { name: 'rechamber', key: 'rechamberSound' },
  { name: 'reload', key: 'reloadSound' },
  { name: 'reload_empty', key: 'reloadEmptySound' },
  { name: 'reload_start', key: 'reloadStartSound' },
  { name: 'reload_end', key: 'reloadEndSound' },
  { name: 'melee', key: 'meleeSwipeSound' },
  { name: 'raise', key: 'raiseSound' },
  { name: 'lower', key: 'putawaySound' },
]
// The keys naming the sounds a view animation's notetracks play, by the notetrack's name in lower case.
const NOTETRACK_SOUNDS = ['A', 'B', 'C', 'D'].map((letter) => [`notetracksound${letter.toLowerCase()}`, `noteTrackSound${letter}`])

// Converts the weapon file `weapon`: its model and animations (convertWeaponModel), its sounds and icons, and its item
// file `<mod>/weapons/<name>/<name>.item.luau`. `sounds` keeps the aliases converted, shared by the weapons of a run.
// Gives the files written, the alias module's entries and the warnings.
export function convertWeapon(weapon, search, paths, options, sounds = new Map()) {
  const model = convertWeaponModel(weapon, search, paths, options)
  const { name, file, anims, clips, lengths } = model
  const files = []
  const warnings = [...model.skipped.map((skipped) => `${skipped}, not drawn`)]
  const aliases = readSoundAliases(search)
  const sound = (alias) => {
    if (!alias) return null
    if (!sounds.has(alias)) {
      const converted = convertSound(alias, aliases, search, paths.content)
      if (converted.why) warnings.push(converted.why)
      else files.push(...converted.files)
      sounds.set(alias, converted)
    }
    return sounds.get(alias).why ? null : sounds.get(alias)
  }
  const entry = (converted) => [toThousandth(converted.delaySeconds), converted.path]
  const played = new Set(['fire', 'fire_last', 'rechamber', 'reload', 'reload_empty', 'reload_start', 'reload_end', ...clips.map((clip) => clip.name)])
  const others = {}
  const own = {}
  for (const { name: animation, key } of SOUNDS) {
    if (!played.has(animation) || (isMelee(file) && animation !== 'melee' && animation !== 'raise' && animation !== 'lower')) continue
    const heard = sound(file[key])
    const ownHeard = sound(file[`${key}Player`])
    if (heard) others[animation] = [entry(heard)]
    if (ownHeard) own[animation] = [entry(ownHeard)]
  }
  for (const clip of clips) {
    const anim = anims[clip.anim]
    const notes = (anim.notes ?? []).flatMap(({ name: note, share }) => {
      const key = NOTETRACK_SOUNDS.find(([track]) => track === note.toLowerCase())?.[1]
      const heard = key && sound(file[key])
      return heard ? [[toThousandth(share * lengths[clip.name] + heard.delaySeconds), heard.path]] : []
    })
    if (notes.length) own[clip.name] = [...(own[clip.name] ?? others[clip.name] ?? []), ...notes]
  }
  const fire = sound(file.fireSound)
  const soundRange = fire ? Math.min(1000, toMillimetre(fire.distanceMax * METRES_PER_INCH)) : null

  for (const icon of new Set([file.hudIcon, file.killIcon].filter(Boolean))) {
    const image = convertImage(icon, search, paths.content)
    if (image.why) warnings.push(image.why)
    else files.push(image.file)
  }
  const { item, warnings: itemWarnings } = itemOf(file, { model: `weapons/${name}`, sounds: others, ownSounds: own, soundRange })
  warnings.push(...itemWarnings)
  const itemPath = join(paths.mod, 'weapons', name, `${name}.item.luau`)
  mkdirSync(dirname(itemPath), { recursive: true })
  writeFileSync(itemPath, luauModule(`${file.displayName}, converted from CoD2's weapon file weapons/mp/${weapon} by cod2-server's rawfrontexport.`, item))
  files.push(itemPath, ...readdirSync(join(paths.content, 'weapons', name)).map((written) => join(paths.content, 'weapons', name, written)))
  const lines = [...sounds.values()].filter((converted) => !converted.why).map((converted) => converted.line)
  return { name, files, lines, warnings }
}
