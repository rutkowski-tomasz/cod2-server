// nL's tables of places, exported as CSV with a header row, as Luau modules of the server's alone: each map's
// placements.server.luau and the mod's rotation.server.luau. Raw Front 0.17 gives a mod no call to read a data file,
// and sends clients every .jsonc of a layer, so a module is how the gametype reads them: `require("placements")` finds
// the map played's copy, in its layer, and no client is sent a .server.luau. nL keeps its numbers as integers of a
// thousandth (`int(origin * 1000)`), its lengths in inches.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { mapPoint, modelAngles, METRES_PER_INCH } from './axes.js'
import { toMillimetre } from './numbers.js'
import { luau } from './luau.js'

// Each table's kind of entry, in the order a map's module lists them, and the entry it makes of a row. A row names its
// map by `mapName`, but a mystery box by the rotation's id, its `mapId`. An HQ's `hqLevel` may be empty, as nL's
// column is nullable: its level is then left out, for the mod's default, as nL's HQ_defaultCapLevel.
const KINDS = [
  { table: 'hqs', kind: 'hq', entry: (row) => ({ ...placed(row, 'origin', 'angles'), radius: length(row.radius), height: length(row.height), ...(row.hqLevel !== '' && { level: +row.hqLevel }) }) },
  { table: 'mysterybox', kind: 'mystery_box', entry: (row) => placed(row, 'org', 'ang') },
  { table: 'surprise', kind: 'surprise_box', entry: (row) => placed(row, 'origin', 'angles') },
  { table: 'waypoints_nodes', kind: 'waypoint', entry: (row) => ({ uid: +row.uid, position: position(row, 'origin') }) },
  { table: 'waypoints_edges', kind: 'edge', entry: (row) => ({ from_uid: +row.fromUid, to_uid: +row.toUid, type_mask: +row.typeMask }) },
  { table: 'waypoints_camp_nodes', kind: 'camp_node', entry: (row) => ({ uid: +row.uid, position: position(row, 'origin'), group: +row.groupUid }) },
  { table: 'waypoints_camp_groups_stages', kind: 'camp_group_stage', entry: (row) => ({ group: +row.campGroup, stage: +row.stage }) },
]

// Writes `<mod>/maps/<map>/placements.server.luau` for each map of `libraryMaps` that `convertedMaps` names, empty for
// a map with no rows, so `require("placements")` finds one on every map; and `<mod>/rotation.server.luau`. A map not
// among them is skipped, its rotation row too, so the mod never picks a map it lacks: one warning names the maps not
// converted and counts their rows, one for each map not in the library names its rows, and one for each of
// `convertedMaps` not in the library.
export function convertPlacements(folder, { mod }, libraryMaps, convertedMaps = libraryMaps) {
  const library = new Set(libraryMaps)
  const converted = new Set(convertedMaps)
  const hasMap = (map) => library.has(map) && converted.has(map)
  const rotation = readTable(folder, 'rotation')
  const mapOfId = new Map(rotation.map((row) => [row.id, row.map]))
  const byMap = new Map()
  const skipped = new Map()
  const skip = (map, what) => {
    const counts = skipped.get(map) ?? new Map()
    counts.set(what, (counts.get(what) ?? 0) + 1)
    skipped.set(map, counts)
  }
  const warnings = []
  for (const { table, kind, entry } of KINDS) {
    for (const row of readTable(folder, table)) {
      const map = table === 'mysterybox' ? mapOfId.get(row.mapId) : row.mapName
      if (map === undefined) {
        warnings.push(`mystery box ${row.id}: no rotation row has its mapId ${row.mapId}, skipped`)
        continue
      }
      if (!hasMap(map)) {
        skip(map, kind)
        continue
      }
      if (!byMap.has(map)) byMap.set(map, [])
      byMap.get(map).push({ kind, ...entry(row) })
    }
  }
  const maps = []
  for (const row of rotation) {
    if (!hasMap(row.map)) {
      skip(row.map, 'rotation')
      continue
    }
    maps.push({ map: row.map, name: row.name, is_in_turn: row.turn === '1', min_player_count: +row.minPlayers, max_player_count: +row.maxPlayers })
  }
  const rowsOf = (counts) => [...counts].map(([what, count]) => `${count} ${what}`).join(', ')
  const notConverted = [...skipped.keys()].filter((map) => library.has(map)).sort()
  for (const [map, counts] of skipped) if (!library.has(map)) warnings.push(`${map}: not in the library, its rows skipped (${rowsOf(counts)})`)
  if (notConverted.length) {
    const total = new Map()
    for (const map of notConverted) for (const [what, count] of skipped.get(map)) total.set(what, (total.get(what) ?? 0) + count)
    warnings.push(`${notConverted.length} map${notConverted.length === 1 ? '' : 's'} not converted, ${notConverted.length === 1 ? 'its' : 'their'} rows skipped (${rowsOf(total)}): ${notConverted.join(', ')}`)
  }
  for (const map of converted) if (!library.has(map)) warnings.push(`${map}: not in the library, so no placements written`)

  const files = []
  for (const map of [...library].filter(hasMap).sort()) {
    const entries = byMap.get(map) ?? []
    const path = join(mod, 'maps', map, 'placements.server.luau')
    mkdirSync(join(mod, 'maps', map), { recursive: true })
    writeFileSync(path, listModule(`nL's places on ${map}, each naming its kind.`, entries))
    files.push(path)
  }
  const rotationPath = join(mod, 'rotation.server.luau')
  mkdirSync(mod, { recursive: true })
  writeFileSync(rotationPath, listModule('nL\'s rotation, cod2_zom_rotation, in its order.', maps))
  files.push(rotationPath)
  return { files, warnings }
}

// A module returning `entries`, each on a line of its own, so a map of 2,475 edges is a file to open.
function listModule(what, entries) {
  const line = (entry) => `\t{ ${Object.entries(entry).map(([key, value]) => `${key} = ${luau(value)}`).join(', ')} },\n`
  return `-- ${what} Converted from nL's tables by cod2-server's tools/rawfrontexport.\nreturn {\n${entries.map(line).join('')}}\n`
}

// A placed thing's position, from columns `<origin>0` to `2`, and its turn as the map converter turns a placed model,
// from `<angles>0` to `2`: its yaw always, pitch and roll where not 0.
function placed(row, origin, angles) {
  const { yaw, pitch, roll } = modelAngles([0, 1, 2].map((axis) => thousandth(row[`${angles}${axis}`])))
  return { position: position(row, origin), yaw, ...(pitch && { pitch }), ...(roll && { roll }) }
}

const thousandth = (value) => +value / 1000
const position = (row, origin) => mapPoint([0, 1, 2].map((axis) => thousandth(row[`${origin}${axis}`]))).map(toMillimetre)
const length = (value) => toMillimetre(thousandth(value) * METRES_PER_INCH)

// The rows of `<folder>/cod2_zom_<table>.csv`, its lines ending in CRLF as nL's export writes them, each an object of
// its header's columns. nL's export quotes nothing: no value holds a comma, and a line of another column count fails.
function readTable(folder, table) {
  const file = `cod2_zom_${table}.csv`
  const [header, ...lines] = readFileSync(join(folder, file), 'utf8').split(/\r?\n/)
  const columns = header.split(',')
  return lines.flatMap((line, index) => {
    if (line === '') return []
    const values = line.split(',')
    if (values.length !== columns.length) throw new Error(`${file} line ${index + 2}: ${values.length} columns, its header ${columns.length}`)
    return [Object.fromEntries(values.map((value, column) => [columns[column], value]))]
  })
}
