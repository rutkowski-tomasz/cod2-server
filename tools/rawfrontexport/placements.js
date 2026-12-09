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

// Each table's kind of entry, in the order a map's file lists them, with the column naming its map and the entry it
// makes of a row. A mystery box names its map by the rotation's id, its `mapId`.
const KINDS = [
  { table: 'hqs', kind: 'hq', entry: (row) => ({ ...placed(row, 'origin', 'angles'), radius: length(row.radius), height: length(row.height), level: +row.hqLevel }) },
  { table: 'mysterybox', kind: 'mystery_box', entry: (row) => placed(row, 'org', 'ang') },
  { table: 'surprise', kind: 'surprise_box', entry: (row) => placed(row, 'origin', 'angles') },
  { table: 'waypoints_nodes', kind: 'waypoint', entry: (row) => ({ uid: +row.uid, position: position(row, 'origin') }) },
  { table: 'waypoints_edges', kind: 'edge', entry: edge },
  { table: 'waypoints_camp_nodes', kind: 'camp_node', entry: (row) => ({ uid: +row.uid, position: position(row, 'origin'), group: +row.groupUid }) },
  { table: 'waypoints_camp_groups_stages', kind: 'camp_group_stage', entry: (row) => ({ group: +row.campGroup, stage: +row.stage }) },
]

// Writes `<mod>/maps/<map>/placements.server.luau` for each map the CSVs in `folder` name, and
// `<mod>/rotation.server.luau`. A map `hasMap` refuses is skipped, with one warning naming its rows.
export function convertPlacements(folder, { mod }, hasMap) {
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
  for (const [map, counts] of skipped) {
    const rows = [...counts].map(([what, count]) => `${count} ${what}`).join(', ')
    warnings.push(`${map}: not in the library, its rows skipped (${rows})`)
  }

  const files = []
  for (const [map, entries] of byMap) {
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

// An edge between two waypoints, by their uids, and its stance as nL's bitmask of edge types (bit 0 normal, 1 crouch,
// 2 prone, 3 ladder, 4 jump, 5 mantle, 6 high jump), the one column of the four nL reads. Its type (a bit's number),
// weight (the length between its waypoints) and select position are nL's older waypoint editor's: the current one
// writes them 0, and a weight or select position of 0 is left out.
function edge(row) {
  const entry = { from_uid: +row.fromUid, to_uid: +row.toUid, type_mask: +row.typeMask, type: +row.type }
  if (+row.weight) entry.weight = length(row.weight)
  if (+row.selectOrigin0 || +row.selectOrigin1 || +row.selectOrigin2) entry.select_position = position(row, 'selectOrigin')
  return entry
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

// The rows of `<folder>/cod2_zom_<table>.csv`, each an object of its header's columns. nL's export quotes nothing:
// no value holds a comma.
function readTable(folder, table) {
  const [header, ...lines] = readFileSync(join(folder, `cod2_zom_${table}.csv`), 'utf8').split(/\r?\n/).filter(Boolean)
  const columns = header.split(',')
  return lines.map((line) => Object.fromEntries(line.split(',').map((value, index) => [columns[index], value])))
}
