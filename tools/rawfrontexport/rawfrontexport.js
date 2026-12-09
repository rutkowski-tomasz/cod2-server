#!/usr/bin/env node
// Converts CoD2 assets into Raw Front's: `map <name> --out <repo>`.
import { existsSync } from 'node:fs'
import { join, basename } from 'node:path'
import { homedir } from 'node:os'
import { parseArgs } from 'node:util'
import { createSearch } from '../shared/assets.js'
import { convertMap } from './map.js'

const LIBRARY_IWDS = join(homedir(), 'Dev/nl-cod2-library/src/iwds')
const LIBRARY_SCRIPTS = join(homedir(), 'Dev/nl-cod2-library/src/scripts')
const USAGE = `usage: rawfrontexport.js map <map> --out <repo>

<map>: an nl-cod2-library name like mp_box, its .iwd, or a stock name like mp_harbor.
Writes the sources into <repo>/content/ and the mod's files into <repo>/nl-infected/.`

const { positionals, values } = parseArgs({ allowPositionals: true, options: { out: { type: 'string' }, help: { type: 'boolean', short: 'h' } } })
const [command, target] = positionals
if (values.help || command !== 'map' || !target || !values.out) {
  console.error(USAGE)
  process.exit(values.help ? 0 : 1)
}

const libraryIwd = join(LIBRARY_IWDS, `${target}.iwd`)
const iwd = target.endsWith('.iwd') ? target : existsSync(libraryIwd) ? libraryIwd : null
const name = basename(target, '.iwd')
const search = createSearch(iwd ? [iwd] : [])
const paths = { content: join(values.out, 'content'), mod: join(values.out, 'nl-infected'), scriptDir: LIBRARY_SCRIPTS }
const { files, warnings, counts } = convertMap(name, search, paths)
console.log(`${name}: ${files.length} files in ${values.out}; ${Object.entries(counts).map(([kind, count]) => `${count} ${kind}`).join(', ')}`)
for (const warning of warnings) console.warn(`warning: ${warning}`)
