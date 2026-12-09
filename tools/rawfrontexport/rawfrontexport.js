#!/usr/bin/env node
// Converts CoD2 assets into Raw Front's: a map, a model, a character, a weapon, a sound or an image, or all that a
// repo's convert.jsonc lists.
import { existsSync, readFileSync } from 'node:fs'
import { join, basename, dirname, resolve } from 'node:path'
import { homedir } from 'node:os'
import { parseArgs } from 'node:util'
import { createSearch } from '../shared/assets.js'
import { readSoundAliases } from '../mapview/sound-aliases.js'
import { convertMap } from './map.js'
import { writeStaticModel, propName } from './model.js'
import { readSkins, convertCharacter } from './character.js'
import { convertWeapon } from './weapon.js'
import { convertSound, writeAliasModule } from './sound.js'
import { convertImage } from './image.js'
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
  weapon <weapon>        a weapon file of weapons/mp/, like mp40_mp; needs --tools; --turn x,y,z in degrees
  sound <alias>          a sound alias
  image <material>       a material as a HUD image
  all <convert.jsonc>    everything the file lists, into its folder, and its ASSETS.md; needs --tools

Sources go into <repo>/content/, the files the mod reads as they are into <repo>/nl-infected/.`

const options = { out: { type: 'string' }, tools: { type: 'string' }, turn: { type: 'string' }, help: { type: 'boolean', short: 'h' } }
const { positionals, values } = parseArgs({ allowPositionals: true, options })
const [command, target] = positionals
const commands = { map: convertMapCommand, model: convertModel, character: convertSkin, weapon: convertWeaponCommand, sound: convertAlias, image: convertMaterial, all: convertAll }
const needsTools = command === 'weapon' || command === 'all'
if (values.help || !commands[command] || !target || (command !== 'all' && !values.out) || (needsTools && !values.tools)) {
  console.error(USAGE)
  process.exit(values.help ? 0 : 1)
}
const repo = resolve(command === 'all' ? dirname(target) : values.out)
const paths = { repo, content: join(repo, 'content'), mod: join(repo, 'nl-infected'), scriptDir: LIBRARY_SCRIPTS }
const sounds = new Map()
const done = commands[command](target, createSearch())
for (const { name, files, warnings } of [done].flat()) {
  console.log(`${name}: ${files.length} files`)
  for (const warning of warnings) console.warn(`warning: ${warning.startsWith(`${name}: `) ? '' : `${name}: `}${warning}`)
}

function convertMapCommand(target) {
  const libraryIwd = join(LIBRARY_IWDS, `${target}.iwd`)
  const iwd = target.endsWith('.iwd') ? target : existsSync(libraryIwd) ? libraryIwd : null
  const name = basename(target, '.iwd')
  const read = recording(createSearch(iwd ? [iwd] : []))
  const { files, warnings } = convertMap(name, read, paths)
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

function convertWeaponCommand(target, search, settings = {}) {
  const turn = settings.turn ?? values.turn?.split(',').map(Number) ?? VIEWMODEL_TURN
  const { name, files, lines, warnings } = convertWeapon(target, search, paths, { tools: values.tools, turn }, sounds)
  files.push(writeAliasModule(paths.mod, lines))
  return { name, files, warnings }
}

function convertAlias(target, search) {
  const converted = convertSound(target, readSoundAliases(search), search, paths.content)
  if (converted.why) return { name: target, files: [], warnings: [converted.why] }
  return { name: target, files: [...converted.files, writeAliasModule(paths.mod, [converted.line])], warnings: [] }
}

function convertMaterial(target, search) {
  const image = convertImage(target, search, paths.content)
  return image.why ? { name: target, files: [], warnings: [image.why] } : { name: target, files: [image.file], warnings: [] }
}

// Each asset convert.jsonc lists, by its own command and settings, the sources each read noted for ASSETS.md.
function convertAll(file, search) {
  const listed = readJsonc(file)
  const each = (names) => (Array.isArray(names) ? names.map((name) => [name, {}]) : Object.entries(names ?? {}))
  const done = []
  const run = (kind, convert, names) => {
    for (const [name, settings] of each(names)) {
      const read = recording(search)
      const converted = convert(name, read, settings)
      done.push({ ...converted, name: `${kind} ${converted.name}`, sources: read.sources })
    }
  }
  for (const [name] of each(listed.maps)) done.push({ ...convertMapCommand(name), name: `map ${name}` })
  run('model', convertModel, listed.models)
  run('character', convertSkin, listed.characters)
  run('weapon', convertWeaponCommand, listed.weapons)
  run('sound', convertAlias, listed.sounds)
  run('image', convertMaterial, listed.images)
  writeAssetsFile(repo, done)
  return done
}

// A .jsonc file's value: its `//` comments and trailing commas left out.
function readJsonc(file) {
  const text = readFileSync(file, 'utf8').replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*/g, (all, string) => string ?? '')
  return JSON.parse(text.replace(/,(\s*[}\]])/g, '$1'))
}
