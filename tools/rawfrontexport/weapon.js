// A CoD2 weapon file as a Raw Front weapon: its gun and hands with their view animations through
// `rawfront-tools convert --weapon` (`guides/weapon-with-arms.md`), joined with its sounds (weapon-sounds.js), icons
// and item file (item.js).
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { spawnSync } from 'node:child_process'
import { readRig } from '../shared/xmodel.js'
import { readWeaponFile, xmodelPath, gunAnims } from '../mapview/bundle.js'
import { withLocalNormals, joinRigs, writeSkinned, modelQuaternion } from './skinned.js'
import { writeStaticSurfaces } from './model.js'
import { modelPoint } from './axes.js'
import { poseAt, compose, invert, keyAt, turnOf, degreesOf } from './pose.js'
import { handsSkeleton, skeletonFile } from './skeletons.js'
import { assetName } from './names.js'
import { toMillimetre } from './numbers.js'
import { isMelee, aims, isThrowable, isTurret, itemOf, whyLeftOut } from './item.js'
import { convertWeaponSounds } from './weapon-sounds.js'
import { convertWeaponEffects } from './weapon-effects.js'
import { convertImage } from './image.js'
import { luauModule } from './luau.js'

// The height stock's kill feed draws its icons at, its WIDTHS' SOURCE (weapons/icons.shared.luau).
const KILL_ICON_HEIGHT = 80

// Each view animation (gunAnims') by the name Raw Front plays it as, the idle first: the weapon rests as the first
// animation starts. `aimed` ones play with the sights up; `like` names the animation Raw Front plays in its place, so
// one of the same xanim is left out. CoD2's adsUpAnim and adsDownAnim are left out: Raw Front moves the weapon from where it
// holds it at the hip (its hip_offset) to the eye and back itself. CoD2 has no sprint, so a gun sprints as it idles: without
// its own, one named as a gun of stock's, as g3, would play stock's, made for another model, and not load.
const CLIPS = [
  { anim: 'idle', name: 'idle', key: 'idleAnim' },
  { anim: 'idle', name: 'sprint', key: 'idleAnim', isGun: true },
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

// The joint `rawfront-tools convert --weapon` takes as the weapon in the joined rig `rig` (joinRigs' of `hands` and a
// gun): the gun's one bone hanging from the hands' tag_weapon, as the MP40's j_gun; else, or when a gun surface follows
// tag_weapon itself, tag_weapon. Convert keeps only the meshes below that joint and drops the rest as the player's arms,
// and sig_mp's viewmodel_sg552 hangs j_bolt, j_clip, j_gun and its tags from tag_weapon side by side.
export function weaponJoint(rig, hands) {
  const { bones } = rig
  const tag = bones.findIndex((bone) => bone.name === 'tag_weapon')
  const onTag = bones.map((_, i) => i).filter((i) => i >= hands.bones.length && bones[i].parent === tag)
  const isTagFollowed = rig.surfaces.slice(hands.surfaces.length)
    .some((surface) => surface.skinIndices.some((bone, k) => bone === tag && surface.skinWeights[k] > 0))
  return onTag.length === 1 && !isTagFollowed ? onTag[0] : tag
}

// The rig `gun` with a name for each bone CoD2 left unnamed: `gun` for the first, as axe_mp's and rocket_mp's one root,
// else `gun_<index>`. Convert takes the weapon joint by its name.
export function withNamedBones(gun) {
  return { ...gun, bones: gun.bones.map((bone, index) => (bone.name ? bone : { ...bone, name: index === 0 ? 'gun' : `gun_${index}` })) }
}

// `anims` (gunAnims') with a throwable's idle the first pose of its holdFire: CoD2 never shows a throwable's idle, its
// key playing holdFire at once, and its hands rest out of sight in it, the German grenade's behind the eye. Convert
// holds the right hand where Raw Front holds every weapon as the idle starts, so a throwable rests as CoD2 first shows
// it.
export function withThrowableRest(file, anims) {
  if (!isThrowable(file) || !anims.holdFire) return anims
  const first = (keys, size) => keys && { frames: [0], values: keyAt(keys, 0, size) }
  const bones = anims.holdFire.bones.map((bone) => ({ name: bone.name, rotations: first(bone.rotations, 4), translations: first(bone.translations, 3) }))
  return { ...anims, idle: { ...anims.holdFire, frames: 1, bones } }
}

// The turn, degrees about x, then y, then z (Raw Front's `animation_source::turn_of`), that `rawfront-tools convert`
// gives a throwable: `turn`, after the weapon joint's turn from the eye, both at the idle's start (`eye` the hands'
// tag_view, `joint` the weapon's, poseAt's). Convert faces the model the way the weapon joint faces at rest, and a gun's
// faces the eye's way (the MP40's within 1°), but a throwable's is turned 53° to 66° from it: the throwable came out turned
// so, its hold and throw swinging it out of sight. So the model faces the eye's way, as CoD2 moves it before the eye.
export function heldTurn(turn, eye, joint) {
  const fromEye = { rotation: modelQuaternion(compose(invert(eye), joint).rotation), translation: [0, 0, 0] }
  return degreesOf(compose(turnOf(turn), fromEye).rotation)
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
  const rig = joinRigs(withLocalNormals(hands), withLocalNormals(withNamedBones(gun)), 'tag_weapon')
  const rootIndex = weaponJoint(rig, hands)
  const root = rig.bones[rootIndex].name

  const anims = withThrowableRest(file, gunAnims(file, search))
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
      rigid: rig.bones.slice(hands.bones.length).map((bone) => bone.name),
      clips: clips.map((clip) => ({ name: clip.name, anim: anims[clip.anim], view: clip.isAimed ? view : null })),
    }, search)
    const joints = Object.fromEntries(Object.entries(handsSkeleton()).filter(([, joint]) => typeof joint !== 'string' || written.joints.includes(joint)))
    writeFileSync(join(folder, `${name}.skeleton.jsonc`), skeletonFile(joints))
    const converting = join(folder, 'content', 'weapons', name)
    const turned = isThrowable(file) ? heldTurn(turn, idle[0], idle[rootIndex]) : turn
    const run = spawnSync(tools, ['convert', source, '--weapon', root, '--turn', turned.map((degrees) => +degrees.toFixed(2)).join(','), '--out', converting], { cwd: repo, encoding: 'utf8' })
    if (run.status !== 0) throw new Error(`${tools} convert failed: ${run.error?.message ?? `${run.stdout}${run.stderr}`.trim()}`)
    const out = join(content, 'weapons', name)
    rmSync(out, { recursive: true, force: true })
    mkdirSync(dirname(out), { recursive: true })
    renameSync(converting, out)
    const lengths = Object.fromEntries(clips.map((clip) => [clip.name, Math.max(1, anims[clip.anim].frames - 1) / anims[clip.anim].fps]))
    const hip = isMelee(file) || isThrowable(file) ? null : hipOffset(rig.bones, idle, rootIndex, glbPosition(join(out, `${name}.glb`), 'muzzle'))
    return { anims, clips, lengths, hipOffset: hip, skipped: written.skipped }
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

// Where Raw Front holds every weapon at the hip: its model's origin before the eye, in metres to the left, up and ahead
// (its axes, as modelPoint's). Raw Front's docs do not give it (concepts/item-files/aiming.md); its scene::viewmodel's
// REST does.
const RAW_FRONT_HIP = [-0.15, -0.13, 0.25]
// Raw Front holds a weapon at the hip unturned. CoD2's idle turns a gun's weapon joint by under 7°, but nL's
// panzerschreck's by 50°: a gun turned so far, matched at its muzzle, would be wrong everywhere else on it.
const MOST_HIP_TURN = 10

// The `hip_offset` (concepts/item-files/aiming.md) that holds a gun at the hip where CoD2's viewmodel holds it: its
// muzzle where the idle's first frame puts tag_flash, the converted model's marker at `muzzle`; `idle`, poseAt's of
// `bones`, its weapon joint `rootIndex`. None for a gun without tag_flash or turned further than MOST_HIP_TURN.
export function hipOffset(bones, idle, rootIndex, muzzle) {
  const flash = bones.findIndex((bone) => bone.name === 'tag_flash')
  const turn = (2 * Math.acos(Math.min(1, Math.abs(idle[rootIndex].rotation[3]))) * 180) / Math.PI
  if (flash < 0 || !muzzle || turn > MOST_HIP_TURN) return null
  const [left, up, forward] = modelPoint(idle[flash].translation).map((metres, axis) => toMillimetre(metres - RAW_FRONT_HIP[axis] - muzzle[axis]))
  return { right: -left || 0, up, forward }
}

// Where the node `name` is in the model's frame of the glTF binary `file`, through every node above it, or null. The
// minigun's muzzle hangs from j_gun, not from the root.
function glbPosition(file, name) {
  const bytes = readFileSync(file)
  const nodes = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)).toString('utf8')).nodes
  let index = nodes.findIndex((node) => node.name === name)
  if (index < 0) return null
  let position = [0, 0, 0]
  while (index >= 0) {
    const { translation = [0, 0, 0], rotation = [0, 0, 0, 1], scale = [1, 1, 1] } = nodes[index]
    position = rotated(rotation, position.map((value, axis) => value * scale[axis])).map((value, axis) => value + translation[axis])
    const child = index
    index = nodes.findIndex((node) => node.children?.includes(child))
  }
  return position
}

// `point` turned by the quaternion `[x, y, z, w]`.
function rotated([x, y, z, w], point) {
  const [px, py, pz] = point
  const tx = 2 * (y * pz - z * py)
  const ty = 2 * (z * px - x * pz)
  const tz = 2 * (x * py - y * px)
  return [px + w * tx + (y * tz - z * ty), py + w * ty + (z * tx - x * tz), pz + w * tz + (x * ty - y * tx)]
}

// A turret's model, the xmodel `xmodel` a script places it as (nL's browning.gsc sets weapon_30cal on its
// 30cal_stand_mp), as the static `<content>/weapons/<name>/<name>.gltf`: the mod places it and turns it with its
// gunner, who holds its item out of sight, so the item names it but never draws it. Its `muzzle` marker is at
// tag_flash; its `grip` at its origin, the pivot it turns on, and its `handguard` at tag_butt, or the
// origin without, as Raw Front loads no weapon without both. Gives the files written and the materials skipped; throws
// on a missing model or one that draws nothing.
export function convertTurretModel(name, xmodel, search, content) {
  const rig = readRig([xmodelPath(xmodel)], search)
  if (!rig) throw new Error(`its model ${xmodel} is missing`)
  const pose = poseAt(rig.bones, null, 0)
  const tag = (name) => {
    const bone = rig.bones.findIndex((each) => each.name === name)
    return bone < 0 ? null : { translation: modelPoint(pose[bone].translation), rotation: modelQuaternion(pose[bone].rotation) }
  }
  const markers = [{ name: 'grip' }, { name: 'handguard', ...tag('tag_butt') }]
  if (tag('tag_flash')) markers.push({ name: 'muzzle', ...tag('tag_flash') })
  const folder = join(content, 'weapons', name)
  rmSync(folder, { recursive: true, force: true })
  const written = writeStaticSurfaces(rig.surfaces, join(folder, `${name}.gltf`), search, markers)
  if (!written.isDrawn) throw new Error(`its model ${xmodel} draws nothing`)
  return { clips: [], anims: {}, lengths: {}, skipped: written.skipped }
}

const MAX_AMMO_HEAD = `-- Written by cod2-server's rawfrontexport: each converted weapon's maxAmmo, by its item's name, the most rounds
-- CoD2 lets a player hold of it besides its magazine, which its HUD reads for low ammo (cg_newDraw_mp.c's
-- CG_CheckPlayerForLowAmmo). Raw Front's item files take no such key.
return {
`

// Sets the weapon `name`'s maxAmmo in `<content>/weapons/max_ammo.json`, which keeps every weapon's between runs, or
// takes it out with null, and writes `<mod>/weapons/max_ammo.shared.luau` of them all. Gives the module's path.
export function writeMaxAmmoModule({ content, mod }, name, maxAmmo) {
  const data = join(content, 'weapons', 'max_ammo.json')
  const byName = existsSync(data) ? JSON.parse(readFileSync(data, 'utf8')) : {}
  if (maxAmmo === null) delete byName[name]
  else byName[name] = maxAmmo
  const names = Object.keys(byName).sort()
  mkdirSync(dirname(data), { recursive: true })
  writeFileSync(data, `${JSON.stringify(Object.fromEntries(names.map((each) => [each, byName[each]])), null, 2)}\n`)
  const path = join(mod, 'weapons', 'max_ammo.shared.luau')
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `${MAX_AMMO_HEAD}${names.map((each) => `\t${each} = ${byName[each]},\n`).join('')}}\n`)
  return path
}

// Converts the weapon file `weapon`: its model and animations (convertWeaponModel), its sounds (weapon-sounds.js),
// effects and projectile (weapon-effects.js) and icons, and its item file `<mod>/weapons/<name>/<name>.item.luau`.
// `sounds` and `effects` keep the aliases and effects converted, shared by the weapons of a run. Gives the files written, the alias module's entries and the warnings; a weapon that cannot be
// converted says why in its warnings, and what an earlier run wrote of it is removed, so no item names a weapon gone.
// Its notes say its kill icon's width at stock's kill feed's 80 pixels high, for the mod's weapons/icons.shared.luau.
export function convertWeapon(weapon, search, paths, { tools, turn, model: turretModel, sounds, effects = new Map() }) {
  const name = weaponName(weapon)
  const leftOut = (why) => {
    for (const folder of [paths.content, paths.mod]) rmSync(join(folder, 'weapons', name), { recursive: true, force: true })
    for (const file of [`effects/${name}_trail.effect.jsonc`, `effects/${name}_burst.effect.jsonc`, `images/kill_${name}.png`]) rmSync(join(paths.content, file), { force: true })
    writeMaxAmmoModule(paths, name, null)
    return { name, files: [], entries: [], warnings: [`${why}, left out`], notes: [] }
  }
  const file = readWeaponFile(weapon, search)
  if (!file) return leftOut(`no weapon file weapons/mp/${weapon}`)
  const why = whyLeftOut(file, turretModel)
  if (why) return leftOut(why)
  let model
  try {
    model = isTurret(file) ? convertTurretModel(name, turretModel, search, paths.content) : convertWeaponModel(weapon, file, search, paths, { tools, turn })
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
  const { item, warnings: itemWarnings } = itemOf(file, { model: `weapons/${name}`, hipOffset: model.hipOffset, sounds: heard.others, ownSounds: heard.own, soundRange: heard.soundRange, effects: fired.effects, projectile: fired.projectile })
  warnings.push(...itemWarnings)
  const itemPath = join(paths.mod, 'weapons', name, `${name}.item.luau`)
  mkdirSync(dirname(itemPath), { recursive: true })
  writeFileSync(itemPath, luauModule(`${item.title}, converted from CoD2's weapon file weapons/mp/${weapon} by cod2-server's rawfrontexport.`, item))
  files.push(itemPath, ...readdirSync(join(paths.content, 'weapons', name)).map((written) => join(paths.content, 'weapons', name, written)))
  // A turret never runs dry: no maxAmmo for the HUD's low ammo.
  files.push(writeMaxAmmoModule(paths, name, isTurret(file) ? null : Number(file.maxAmmo) || 0))
  const entries = [...sounds.values()].filter((converted) => !converted.why).map((converted) => converted.entry)
  return { name, files, entries, warnings, notes }
}
