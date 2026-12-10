// An nL skin of skins_config.gsc as Raw Front characters: each body a skinned glTF in its bind pose, with the
// `.skeleton.jsonc` naming CoD2's joints; each head and hat a prop placed from the body's head joint, as a mod
// attaches it there; and the first-person hands as arms (`concepts/characters/first-person-arms.md`).
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { readRig } from '../shared/xmodel.js'
import { xmodelPath, buildAnim } from '../mapview/bundle.js'
import { withLocalNormals, writeSkinned } from './skinned.js'
import { poseAt } from './pose.js'
import { writeStaticSurfaces } from './model.js'
import { bodySkeleton, handsSkeleton, skeletonFile } from './skeletons.js'
import { assetName } from './names.js'

// CoD2's hands keep their joints where their bones' vertices meet, which bends no arm, so the arms are bound as they
// hold this weapon: all CoD2's hands share one skeleton.
const ARMS_POSE = 'viewmodel_mp40_idle'

// Each skin of skins_config.gsc by its name: whether it is a zombie's, its bodies, its first-person hands, and a
// hunter's heads and hats, each a list of xmodel names.
export function readSkins(config) {
  const text = readFileSync(config, 'latin1')
  const lists = new Map()
  for (const [, list, model] of text.matchAll(/(\w+)\[\d+\]\s*=\s*"([^"]+)"/g)) lists.set(list, [...(lists.get(list) ?? []), model])
  const models = (argument) => (argument === undefined ? [] : argument.startsWith('"') ? [argument.slice(1, -1)] : lists.get(argument) ?? [])
  const skins = new Map()
  for (const [, kind, args] of text.matchAll(/\b(hunterSkin|zombieSkin)\(([^;]*)\);/g)) {
    const [, name, bodies, hands, , heads, hats] = args.split(',').map((argument) => argument.trim())
    skins.set(name.slice(1, -1), { isZombie: kind === 'zombieSkin', bodies: models(bodies), hands: models(hands)[0], heads: models(heads), hats: models(hats) })
  }
  return skins
}

// Converts the skin `skin`: its bodies into `content/characters/<body>/`, its heads and hats into
// `content/characters/heads/` and `hats/`, and its hands into `content/arms/<hands>/`. Gives the files written and the
// warnings.
export function convertCharacter(skin, search, content) {
  const files = []
  const warnings = []
  const keep = (written, what) => {
    if (!written) return warnings.push(`${what}: its xmodel is missing, left out`)
    files.push(...written.files)
    for (const skipped of written.skipped) warnings.push(`${what}: ${skipped}, not drawn`)
    for (const material of written.defaulted) warnings.push(`${what}: ${material}: no such material, drawn as CoD2's $default`)
  }
  for (const body of skin.bodies) {
    const rig = readRig([xmodelPath(body)], search)
    const name = assetName(body)
    const folder = join(content, 'characters', name)
    const bones = rig?.bones.map((b) => b.name)
    keep(rig && writeHumanoid(join(folder, `${name}.gltf`), withLocalNormals(rig), bodySkeleton(bones), { keep: bones }, search), body)
  }
  // A head and a hat sit on the first body as CoD2 attaches them, from its head joint.
  const body = skin.bodies[0]
  for (const head of skin.heads) keep(writeAttached([body, head], join(content, 'characters', 'heads'), search), head)
  for (const hat of skin.hats) keep(writeAttached([body, skin.heads[0], hat].filter(Boolean), join(content, 'characters', 'hats'), search), hat)
  if (skin.hands) {
    const rig = readRig([xmodelPath(skin.hands)], search)
    const name = assetName(skin.hands)
    const pose = { bindAnim: buildAnim(ARMS_POSE, search) }
    keep(rig && writeHumanoid(join(content, 'arms', name, `${name}.gltf`), withLocalNormals(rig), handsSkeleton(), pose, search), skin.hands)
  }
  return { files, warnings }
}

// writeSkinned's `path` of `rig`, and beside it its `.skeleton.jsonc` of the `joints` it has.
function writeHumanoid(path, rig, joints, options, search) {
  const written = writeSkinned(path, { ...rig, ...options }, search)
  const named = Object.entries(joints).filter(([, joint]) => typeof joint !== 'string' || written.joints.includes(joint))
  const skeleton = path.replace(/\.gltf$/, '.skeleton.jsonc')
  writeFileSync(skeleton, skeletonFile(Object.fromEntries(named)))
  return { ...written, files: [...written.files, skeleton] }
}

// The last of the xmodels `models`, attached to the ones before it as CoD2 attaches a head to a body and a hat to a
// head, as a prop in `folder` placed from the first's head joint; null when one is missing.
function writeAttached(models, folder, search) {
  const rig = readRig(models.map(xmodelPath), search)
  const before = readRig(models.slice(0, -1).map(xmodelPath), search)
  if (!rig || !before) return null
  const head = poseAt(rig.bones, null, 0)[rig.bones.findIndex((b) => b.name === 'j_head')].translation
  const surfaces = rig.surfaces.slice(before.surfaces.length).map((s) => ({ ...s, positions: s.positions.map((x, i) => x - head[i % 3]) }))
  return writeStaticSurfaces(surfaces, join(folder, `${assetName(models.at(-1))}.gltf`), search)
}
