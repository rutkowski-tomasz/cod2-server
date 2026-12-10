// node --test tools/rawfrontexport/*.test.js: a hand-made CSV of each of nL's eight tables, converted.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { convertPlacements } from './placements.js'

// nL's numbers are thousandths: 100000 is 100 inches, 2.54 m. mp_gone is not in the library; mp_empty is, with no rows.
// The second HQ's level is empty, as nL's nullable hqLevel; the third mystery box's mapId is no rotation row's.
const TABLES = {
  rotation: ['id,map,name,turn,minPlayers,maxPlayers,lastPlayedTimestamp', '7,mp_gone,Gone,0,16,64,2024-07-16 02:19:12', '3,mp_one,One,1,8,64,2026-11-26 07:23:59'],
  hqs: ['id,mapName,origin0,origin1,origin2,angles0,angles1,angles2,radius,height,hqLevel', '1,mp_one,100000,200000,8125,0,90000,0,150000,80000,4', '2,mp_one,0,0,0,0,0,0,100000,80000,'],
  mysterybox: ['id,mapId,org0,org1,org2,ang0,ang1,ang2', '1,3,0,0,0,0,-90000,0', '2,7,0,0,0,0,0,0', '3,99,0,0,0,0,0,0'],
  surprise: ['id,mapName,origin0,origin1,origin2,angles0,angles1,angles2', '1,mp_one,-100000,0,0,0,180000,0'],
  waypoints_nodes: ['id,mapName,uid,origin0,origin1,origin2', '1,mp_one,1,0,100000,0', '2,mp_one,2,100000,0,0', '3,mp_gone,1,0,0,0'],
  waypoints_edges: ['id,mapName,fromUid,toUid,weight,type,selectOrigin0,selectOrigin1,selectOrigin2,typeMask', '1,mp_one,1,2,141421,0,50000,50000,0,1', '2,mp_one,2,1,0,0,0,0,0,8'],
  waypoints_camp_nodes: ['id,mapName,uid,origin0,origin1,origin2,groupUid', '1,mp_one,5,0,0,40000,2'],
  waypoints_camp_groups_stages: ['id,mapName,campGroup,stage', '1,mp_one,2,3'],
}

const writeTables = (folder, tables) => {
  for (const [table, lines] of Object.entries(tables)) writeFileSync(join(folder, `cod2_zom_${table}.csv`), `${lines.join('\r\n')}\r\n`)
}

// A module's entries, its lines between `return {` and `}`.
const entries = (path) => readFileSync(path, 'utf8').split('\n').slice(2, -2)

test('nL\'s eight tables convert into metres and Raw Front\'s axes, a server module a map and the rotation', (context) => {
  const folder = mkdtempSync(join(tmpdir(), 'rawfrontexport-placements-'))
  context.after(() => rmSync(folder, { recursive: true, force: true }))
  writeTables(folder, TABLES)
  const mod = join(folder, 'nl-infected')

  const { files, warnings } = convertPlacements(folder, { mod }, ['mp_one', 'mp_empty'])
  assert.deepEqual(warnings, [
    'mystery box 3: no rotation row has its mapId 99, skipped',
    'mp_gone: not in the library, its rows skipped (1 mystery_box, 1 waypoint, 1 rotation)',
  ])
  const empty = join(mod, 'maps/mp_empty/placements.server.luau')
  assert.deepEqual(files, [empty, join(mod, 'maps/mp_one/placements.server.luau'), join(mod, 'rotation.server.luau')])
  assert.match(readFileSync(empty, 'utf8'), /\nreturn \{\n\}\n$/)
  assert.ok(!existsSync(join(mod, 'maps/mp_gone')))

  // CoD's (x, y, z) inches are (x, z, -y) metres; a yaw is CoD's + 90°.
  const placements = join(mod, 'maps/mp_one/placements.server.luau')
  assert.match(readFileSync(placements, 'utf8'), /^-- .*\nreturn \{\n/)
  assert.deepEqual(entries(placements), [
    '\t{ kind = "hq", position = { 2.54, 0.206, -5.08 }, yaw = 180, radius = 3.81, height = 2.032, level = 4 },',
    '\t{ kind = "hq", position = { 0, 0, 0 }, yaw = 90, radius = 2.54, height = 2.032 },',
    '\t{ kind = "mystery_box", position = { 0, 0, 0 }, yaw = 0 },',
    '\t{ kind = "surprise_box", position = { -2.54, 0, 0 }, yaw = -90 },',
    '\t{ kind = "waypoint", uid = 1, position = { 0, 0, -2.54 } },',
    '\t{ kind = "waypoint", uid = 2, position = { 2.54, 0, 0 } },',
    '\t{ kind = "edge", from_uid = 1, to_uid = 2, type_mask = 1 },',
    '\t{ kind = "edge", from_uid = 2, to_uid = 1, type_mask = 8 },',
    '\t{ kind = "camp_node", uid = 5, position = { 0, 1.016, 0 }, group = 2 },',
    '\t{ kind = "camp_group_stage", group = 2, stage = 3 },',
  ])
  assert.deepEqual(entries(join(mod, 'rotation.server.luau')), [
    '\t{ map = "mp_one", name = "One", is_in_turn = true, min_player_count = 8, max_player_count = 64 },',
  ])
})

test('a line of another column count than its header fails, naming its table and line', (context) => {
  const folder = mkdtempSync(join(tmpdir(), 'rawfrontexport-placements-'))
  context.after(() => rmSync(folder, { recursive: true, force: true }))
  writeTables(folder, { ...TABLES, surprise: [TABLES.surprise[0], '1,mp_one,0,0,0,0,0'] })
  assert.throws(() => convertPlacements(folder, { mod: join(folder, 'nl-infected') }, ['mp_one']), { message: 'cod2_zom_surprise.csv line 2: 7 columns, its header 8' })
})

test('maps not converted get no module and no rotation row, so the mod never picks one it lacks', (context) => {
  const folder = mkdtempSync(join(tmpdir(), 'rawfrontexport-placements-'))
  context.after(() => rmSync(folder, { recursive: true, force: true }))
  writeTables(folder, TABLES)
  const mod = join(folder, 'nl-infected')

  const { files, warnings } = convertPlacements(folder, { mod }, ['mp_one', 'mp_empty'], ['mp_empty', 'mp_typo'])
  assert.deepEqual(files, [join(mod, 'maps/mp_empty/placements.server.luau'), join(mod, 'rotation.server.luau')])
  assert.ok(warnings.includes('1 map not converted, its rows skipped (2 hq, 1 mystery_box, 1 surprise_box, 2 waypoint, 2 edge, 1 camp_node, 1 camp_group_stage, 1 rotation): mp_one'))
  assert.ok(warnings.includes('mp_typo: not in the library, so no placements written'))
  assert.deepEqual(entries(join(mod, 'rotation.server.luau')), [])
  assert.ok(!existsSync(join(mod, 'maps/mp_one')))
})
