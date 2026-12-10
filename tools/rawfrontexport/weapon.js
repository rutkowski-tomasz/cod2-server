// A CoD2 weapon file as a Raw Front weapon: its gun and hands with their view animations through
// `rawfront-tools convert --weapon` (`guides/weapon-with-arms.md`), joined with its sounds (weapon-sounds.js), icons
// and item file (item.js).
import { mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { spawnSync } from 'node:child_process'
import { readRig } from '../shared/xmodel.js'
import { readWeaponFile, xmodelPath, gunAnims } from '../mapview/bundle.js'
import { withLocalNormals, joinRigs, writeSkinned } from './skinned.js'
import { poseAt, compose, invert } from './pose.js'
import { handsSkeleton, skeletonFile } from './skeletons.js'
import { assetName } from './names.js'
import { isMelee, aims, itemOf, whyLeftOut } from './item.js'
import { convertWeaponSounds } from './weapon-sounds.js'
import { convertWeaponEffects } from './weapon-effects.js'
import { convertImage } from './image.js'
import { luauModule } from './luau.js'

// The height stock's kill feed draws its icons at, its WIDTHS' SOURCE (weapons/icons.shared.luau).
const KILL_ICON_HEIGHT = 80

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
  { anim: 'adsFireLast', name: 'aim_fire_last', key: 'adsLastShotAnim', like: 'adsFireAnim', isAimed: true },
  { anim: 'adsRechamber', name: 'aim_rechamber', key: 'adsRechamberAnim', isAimed: true },
]

// The animations Raw Front plays of the weapon file `file`, CLIPS' of those in `anims` (gunAnims').
export function clipsOf(file, anims) {
  return CLIPS.filter((clip) => anims[clip.anim] && !(clip.isGun && isMelee(file)) && !(clip.isAimed && !aims(file)))
    .filter((clip) => !clip.like || file[clip.key] !== file[clip.like])
}

// The name Raw Front's files give the weapon `weapon`: mp40_mp is mp40.
export const weaponName = (weapon) => assetName(weapon.replace(/_mp$/i, ''))

// Converts the weapon `weapon`, its weapon file `file`, into `<content>/weapons/<name>/` by `tools` (the published
// rawfront-tools, run in `repo`), turned `turn` degrees (x, y, z) so its barrel faces +Z: into a folder of its own
// first, which replaces the earlier one only once the convert succeeds. Gives the animations written
// and their lengths in seconds by name, for its sounds and item file, and the materials skipped; throws on a missing
// model or a failed convert.
export function convertWeaponModel(weapon, file, search, { repo, content }, { tools, turn }) {
  const name = weaponName(weapon)
  const hands = readRig([xmodelPath(file.handModel)], search)
  const gun = readRig([xmodelPath(file.gunModel)], search)
  if (!hands || !gun) throw new Error(`its model ${hands ? file.gunModel : file.handModel} is missing`)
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

  // Inside `content`, so the finished folder moves into place; under a folder named content of its own, which Raw
  // Front's convert names the animations' model from.
  mkdirSync(content, { recursive: true })
  const folder = mkdtempSync(join(content, '.converting-'))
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
    const converting = join(folder, 'content', 'weapons', name)
    const run = spawnSync(tools, ['convert', source, '--weapon', root, '--turn', turn.join(','), '--out', converting], { cwd: repo, encoding: 'utf8' })
    if (run.status !== 0) throw new Error(`${tools} convert failed: ${run.error?.message ?? `${run.stdout}${run.stderr}`.trim()}`)
    const out = join(content, 'weapons', name)
    rmSync(out, { recursive: true, force: true })
    mkdirSync(dirname(out), { recursive: true })
    renameSync(converting, out)
    const lengths = Object.fromEntries(clips.map((clip) => [clip.name, Math.max(1, anims[clip.anim].frames - 1) / anims[clip.anim].fps]))
    return { anims, clips, lengths, skipped: written.skipped }
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

// Converts the weapon file `weapon`: its model and animations (convertWeaponModel), its sounds (weapon-sounds.js),
// effects and projectile (weapon-effects.js) and icons, and its item file `<mod>/weapons/<name>/<name>.item.luau`.
// `sounds` and `effects` keep the aliases and effects converted, shared by the weapons of a run. Gives the files written, the alias module's entries and the warnings; a weapon that cannot be
// converted says why in its warnings, and what an earlier run wrote of it is removed, so no item names a weapon gone.
// Its notes say its kill icon's width at stock's kill feed's 80 pixels high, for the mod's weapons/icons.shared.luau.
export function convertWeapon(weapon, search, paths, { tools, turn, sounds, effects = new Map() }) {
  const name = weaponName(weapon)
  const leftOut = (why) => {
    for (const folder of [paths.content, paths.mod]) rmSync(join(folder, 'weapons', name), { recursive: true, force: true })
    for (const file of [`effects/${name}_trail.fx.json`, `effects/${name}_burst.fx.json`, `images/kill_${name}.png`]) rmSync(join(paths.content, file), { force: true })
    return { name, files: [], entries: [], warnings: [`${why}, left out`], notes: [] }
  }
  const file = readWeaponFile(weapon, search)
  if (!file) return leftOut(`no weapon file weapons/mp/${weapon}`)
  const why = whyLeftOut(file)
  if (why) return leftOut(why)
  let model
  try {
    model = convertWeaponModel(weapon, file, search, paths, { tools, turn })
  } catch (error) {
    return leftOut(error.message)
  }
  const fired = convertWeaponEffects(file, name, { search, content: paths.content, run: { effects, sounds } })
  if (fired.why) return leftOut(fired.why)
  const { clips, lengths } = model
  const warnings = model.skipped.map((skipped) => `${skipped}, not drawn`)
  const heard = convertWeaponSounds(file, model, { search, content: paths.content, sounds })
  const files = [...heard.files, ...fired.files]
  warnings.push(...heard.warnings, ...fired.warnings)
  // Its kill icon as kill_<weapon>, the name Raw Front's kill feed draws once the mod's icons module lists its width
  // (stock's weapons/icons.shared.luau, its WIDTHS at SOURCE pixels high).
  const notes = []
  for (const [icon, as] of [[file.hudIcon], [file.killIcon, `kill_${name}`]].filter(([icon]) => icon)) {
    const image = convertImage(icon, search, paths.content, as)
    if (image.why) warnings.push(image.why)
    else files.push(image.file)
    if (as && !image.why) notes.push(`kill icon ${image.path}: ${Math.round((KILL_ICON_HEIGHT * image.width) / image.height)} px wide at ${KILL_ICON_HEIGHT} high, for WIDTHS in the mod's weapons/icons.shared.luau`)
  }
  const { item, warnings: itemWarnings } = itemOf(file, { model: `weapons/${name}`, sounds: heard.others, ownSounds: heard.own, soundRange: heard.soundRange, effects: fired.effects, projectile: fired.projectile })
  warnings.push(...itemWarnings)
  const itemPath = join(paths.mod, 'weapons', name, `${name}.item.luau`)
  mkdirSync(dirname(itemPath), { recursive: true })
  writeFileSync(itemPath, luauModule(`${file.displayName}, converted from CoD2's weapon file weapons/mp/${weapon} by cod2-server's rawfrontexport.`, item))
  files.push(itemPath, ...readdirSync(join(paths.content, 'weapons', name)).map((written) => join(paths.content, 'weapons', name, written)))
  const entries = [...sounds.values()].filter((converted) => !converted.why).map((converted) => converted.entry)
  return { name, files, entries, warnings, notes }
}
