#!/usr/bin/env node
// Converts CoD2 assets into Raw Front's: a map, a model, a character, a weapon, an effect, a sound, an image or nL's
// placements,
// or all that a repo's convert.jsonc lists.
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, basename, dirname, resolve } from 'node:path'
import { homedir } from 'node:os'
import { parseArgs } from 'node:util'
import { createSearch } from '../shared/assets.js'
import { readSoundAliases } from '../mapview/sound-aliases.js'
import { convertMap } from './map.js'
import { writeStaticModel, propName } from './model.js'
import { readSkins, convertCharacter } from './character.js'
import { convertWeapon } from './weapon.js'
import { convertSoundOnce, writeAliasModule } from './sound.js'
import { convertImage } from './image.js'
import { convertEffectOnce } from './effect.js'
import { convertPlacements } from './placements.js'
import { recording, writeAssetsFile } from './sources.js'

const LIBRARY_IWDS = join(homedir(), 'Dev/nl-cod2-library/src/iwds')
const LIBRARY_SCRIPTS = join(homedir(), 'Dev/nl-cod2-library/src/scripts')
const SKINS_CONFIG = join(homedir(), 'Dev/nl-cod2-zom-iwds/src/nl/config/skins_config.gsc')
// CoD2's viewmodels already have the barrel along +X, Raw Front's +Z once in its axes, so no weapon needs a turn of its
// own unless convert.jsonc gives one.
const VIEWMODEL_TURN = [0, 0, 0]
const USAGE = `usage: rawfrontexport.js <command> <target> --out <repo> [--tools <rawfront-tools>]

  map <map>              a map: an nl-cod2-library name like mp_box, its .iwd, or a stock name like mp_harbor
  model <xmodel>         an xmodel as a prop, content/props/cod2/<xmodel>/
  character <skin>       a skin of nL's skins_config.gsc: its bodies, heads, hats and hands
  weapon <weapon>        a weapon file of weapons/mp/, like mp40_mp; needs --tools; --turn x,y,z in degrees; a
                         turret, like 30cal_stand_mp, needs --model, the xmodel a script places it as
  effect <fx>            a CoD2 effect, like fx/muzzleflashes/heavy, and the effects it runs
  sound <alias>          a sound alias
  image <material>       a material as a HUD image
  placements <folder>    nL's tables exported as CSV: each map's placements and the rotation, as Luau; --maps a,b
                         keeps those maps alone, every library map without it
  all <convert.jsonc>    everything the file lists, into its folder, and its ASSETS.md; needs --tools

Sources go into <repo>/content/, the files the mod reads as they are into <repo>/nl-infected/.`

const options = { out: { type: 'string' }, tools: { type: 'string' }, turn: { type: 'string' }, model: { type: 'string' }, maps: { type: 'string' }, help: { type: 'boolean', short: 'h' } }
const { positionals, values } = parseArgs({ allowPositionals: true, options })
const [command, target] = positionals
const commands = { map: convertMapCommand, model: convertModel, character: convertSkin, weapon: convertWeaponCommand, effect: convertEffectCommand, sound: convertAlias, image: convertMaterial, placements: convertPlacementsCommand, all: convertAll }
const needsTools = command === 'weapon' || command === 'all'
if (values.help || !commands[command] || !target || (command !== 'all' && !values.out) || (needsTools && !values.tools)) {
  console.error(USAGE)
  process.exit(values.help ? 0 : 1)
}
for (const option of ['turn', 'model']) {
  if (command === 'weapon' || !values[option]) continue
  console.error(`--${option} is the weapon command's; ${command === 'all' ? `give a weapon its "${option}" in convert.jsonc` : `${command} takes none`}`)
  process.exit(1)
}
if (command !== 'placements' && values.maps) {
  console.error(`--maps is the placements command's; ${command === 'all' ? 'all keeps the maps convert.jsonc lists' : `${command} takes none`}`)
  process.exit(1)
}
const repo = resolve(command === 'all' ? dirname(target) : values.out)
const paths = { repo, content: join(repo, 'content'), mod: join(repo, 'nl-infected'), scriptDir: LIBRARY_SCRIPTS }
// What a command takes besides its target: the rawfront-tools to convert weapons with, the turn of a weapon given by
// --turn, the maps placements keeps given by --maps, and the sound aliases and effects converted, by name, shared by
// every asset of a run.
const run = { tools: values.tools, turn: values.turn?.split(',').map(Number) ?? VIEWMODEL_TURN, model: values.model, maps: values.maps?.split(','), sounds: new Map(), effects: new Map() }
const done = commands[command](target, createSearch(), run)
for (const { name, files, warnings, notes = [] } of [done].flat()) {
  console.log(`${name}: ${files.length} files`)
  for (const note of notes) console.log(`${name}: ${note}`)
  for (const warning of warnings) console.warn(`warning: ${warning.startsWith(`${name}: `) ? '' : `${name}: `}${warning}`)
}

function convertMapCommand(target, _, { sounds }) {
  const libraryIwd = join(LIBRARY_IWDS, `${target}.iwd`)
  const iwd = target.endsWith('.iwd') ? target : existsSync(libraryIwd) ? libraryIwd : null
  const name = basename(target, '.iwd')
  const read = recording(createSearch(iwd ? [iwd] : []))
  const { files, warnings } = convertMap(name, read, { ...paths, sounds })
  return { name, files, warnings, sources: read.sources }
}

function convertModel(target, search) {
  const xmodel = target.startsWith('xmodel/') ? target : `xmodel/${target}`
  const name = propName(xmodel)
  const written = writeStaticModel(xmodel, join(paths.content, 'props', 'cod2', name), search)
  if (!written) return { name, files: [], warnings: ['its xmodel is missing'] }
  const warnings = written.skipped.map((skipped) => `${skipped}, not drawn`)
  if (!written.isDrawn) warnings.push('it draws nothing, so no glTF')
  return { name, files: written.files, warnings }
}

function convertSkin(target, search) {
  const skin = readSkins(SKINS_CONFIG).get(target)
  if (!skin) return { name: target, files: [], warnings: [`no such skin in ${SKINS_CONFIG}`] }
  return { name: target, ...convertCharacter(skin, search, paths.content) }
}

function convertWeaponCommand(target, search, { tools, turn, model, sounds, effects }) {
  const { name, files, entries, warnings, notes } = convertWeapon(target, search, paths, { tools, turn, model, sounds, effects })
  if (files.length) files.push(writeAliasModule(paths, entries))
  return { name, files, warnings, notes }
}

function convertEffectCommand(target, search, { effects }) {
  const converted = convertEffectOnce(target, search, paths.content, effects)
  if (converted.why) return { name: target, files: [], warnings: [converted.why] }
  return { name: converted.path, files: converted.files, warnings: converted.warnings }
}

function convertAlias(target, search, { sounds }) {
  const converted = convertSoundOnce(target, readSoundAliases(search), search, paths.content, sounds)
  if (converted.why) return { name: target, files: [], warnings: [converted.why] }
  return { name: target, files: [...converted.files, writeAliasModule(paths, [converted.entry])], warnings: [] }
}

function convertMaterial(target, search) {
  const image = convertImage(target, search, paths.content)
  return image.why ? { name: target, files: [], warnings: [image.why] } : { name: target, files: [image.file], warnings: [] }
}

// nL's tables in the CSV folder `target`, for the maps of nl-cod2-library alone, and of those only `maps` where given:
// --maps, or the maps `all` converts.
function convertPlacementsCommand(target, search, { maps }) {
  const folder = resolve(target)
  const libraryMaps = readdirSync(LIBRARY_IWDS).filter((file) => file.endsWith('.iwd')).map((file) => basename(file, '.iwd'))
  return { name: 'placements', ...convertPlacements(folder, paths, libraryMaps, maps), sources: new Set([folder]) }
}

// Each asset convert.jsonc lists, by its own command and settings, the sources each read noted for ASSETS.md. A
// weapon's turn is its settings', else none. Its "placements", a CSV folder, is a path from its folder, converted for
// its maps alone.
function convertAll(file, search, { tools, sounds, effects }) {
  const listed = readJsonc(file)
  const each = (names) => (Array.isArray(names) ? names.map((name) => [name, {}]) : Object.entries(names ?? {}))
  const done = []
  const convertEach = (kind, convert, names) => {
    for (const [name, settings] of each(names)) {
      const read = recording(search)
      const converted = convert(name, read, { tools, turn: settings.turn ?? VIEWMODEL_TURN, model: settings.model, sounds, effects })
      done.push({ ...converted, name: `${kind} ${converted.name}`, sources: read.sources })
    }
  }
  for (const [name] of each(listed.maps)) done.push({ ...convertMapCommand(name, search, { sounds }), name: `map ${name}` })
  convertEach('model', convertModel, listed.models)
  convertEach('character', convertSkin, listed.characters)
  convertEach('weapon', convertWeaponCommand, listed.weapons)
  convertEach('effect', convertEffectCommand, listed.effects)
  convertEach('sound', convertAlias, listed.sounds)
  convertEach('image', convertMaterial, listed.images)
  if (listed.placements) done.push(convertPlacementsCommand(resolve(repo, listed.placements), search, { maps: each(listed.maps).map(([name]) => name) }))
  writeAssetsFile(repo, done)
  return done
}

// A .jsonc file's value: its `//` comments and trailing commas left out.
function readJsonc(file) {
  const text = readFileSync(file, 'utf8').replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*/g, (all, string) => string ?? '')
  return JSON.parse(text.replace(/,(\s*[}\]])/g, '$1'))
}
