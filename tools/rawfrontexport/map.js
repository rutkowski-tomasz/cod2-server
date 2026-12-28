// A compiled CoD2 map as Raw Front's map files: its source of collision shapes, markers, lamps, triggers and placed
// props; its drawn surfaces as props of its own; its misc_models as library props; its sky and its own file.
import { writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { readBsp } from '../shared/bsp.js'
import { parseMaterial } from '../shared/material.js'
import { readFog, readMapScript } from '../shared/fog.js'
import { parseVec } from '../mapview/math.js'
import { Gltf } from './gltf.js'
import { materials, writeIwiPng } from './materials.js'
import { writeMapSky } from './sky.js'
import { writeStaticModel, propName } from './model.js'
import { brushShapes, clipMeshes, mantleBoxes, patchShapes } from './collision.js'
import { FULLBRIGHT, hueOf, mapAmbient, lightmapLight, glowOf } from './light.js'
import { layerFinder, lift } from './layers.js'
import { floorFinder } from './floor.js'
import { triggerOf } from './triggers.js'
import { writeSource, nameCopiesApart } from './source.js'
import { uniqueName, assetName } from './names.js'
import { luauModule } from './luau.js'
import { ambientAlias, convertAmbient } from './ambient.js'
import { mapPoint, mapDirection, yawOf, modelAngles, METRES_PER_INCH } from './axes.js'
import { round, toMillimetre, toThousandth, hexColour } from './numbers.js'

const SPAWNS = { mp_ctf_spawn_allied: 'spawn_allies', mp_ctf_spawn_axis: 'spawn_axis', mp_tdm_spawn: 'spawn_tdm' }
// A lamp's candela per square metre of its range: one rule for every light, tuned against mapview's lightmaps.
const CANDELA_PER_SQUARE_METRE = 18
// Raw Front's limits on a fog's half distance, in metres.
const FOG_HALF_DISTANCE = { min: 2, max: 2000 }
// How far a blend layer is drawn off the surface it lies on, in metres, so the two do not flicker.
const LAYER_LIFT = 0.002

// Each kind of entity's converter, giving its object in the map source or null.
const CONVERTERS = {
  mp_ctf_spawn_allied: spawn,
  mp_ctf_spawn_axis: spawn,
  mp_tdm_spawn: spawn,
  mp_global_intermission: intermission,
  script_origin: scriptOrigin,
  light: lamp,
  misc_model: placedModel,
  script_model: placedModel,
  worldspawn: () => null,
}

// Converts the map `name`, found by `search`, into its sources under `content` and the mod's files under `mod`, its
// fog and ambient loop read from its script in `search` or `scriptDir`, the loop's sound converted once a run as
// `sounds` keeps them. Gives the files written, warnings and how many objects of each kind the source holds.
export function convertMap(name, search, { content, mod, scriptDir, sounds = new Map() }) {
  const buffer = search.read(`maps/mp/${name}.d3dbsp`)
  if (!buffer) throw new Error(`map not found: maps/mp/${name}.d3dbsp`)
  const bsp = readBsp(buffer)
  const entities = bsp.entities.map(({ classname, keys }, index) => ({
    index,
    classname,
    keys,
    origin: keys.origin ? parseVec(keys.origin) : [0, 0, 0],
    brushModel: /^\*\d+$/.test(keys.model ?? '') ? bsp.models[+keys.model.slice(1)] : undefined,
  }))
  const geometry = join(content, 'maps', name, 'props', 'geometry')
  const looks = materials(search, geometry)
  const worldspawn = entities.find((entity) => entity.classname === 'worldspawn')?.keys ?? {}
  const map = {
    name,
    search,
    content,
    bsp,
    geometry,
    looks,
    files: [],
    warnings: [],
    skipped: new Map(),
    drawn: new Set(),
    layerOf: layerFinder(bsp.vertex, (material) => {
      const described = looks.material(material)
      return !described.skip && !described.isBlend && !described.isWater
    }),
    floor: floorFinder(bsp.models[0].brushes, bsp.collisionTriangles),
    props: new Map(),
    partFiles: new Set(['world']),
    targetedSpawns: [],
  }
  map.ambient = mapAmbient(worldspawn, bsp.lightmaps.length > 0 ? lightmapLight(bsp.models[0], bsp.vertex, bsp.lightmaps, looks) : undefined)
  const objects = []

  const world = new Gltf()
  drawMeshes(bsp.models[0], world, map)
  const worldFiles = world.write(join(geometry, 'world.gltf'))
  if (worldFiles) {
    map.files.push(...worldFiles)
    objects.push({ kind: 'prop', prop: `maps/${name}/props/geometry/world`, position: [0, 0, 0] })
  }
  const mantled = mantleBoxes(bsp.models[0].brushes)
  for (const sides of bsp.models[0].brushes) objects.push(...brushShapes(sides, mantled))
  objects.push(...patchShapes(bsp.collisionTriangles))

  const unconverted = new Map()
  for (const entity of entities) {
    const convert = CONVERTERS[entity.classname] ?? (entity.classname.startsWith('trigger_') ? triggerOf : entity.brushModel ? part : null)
    if (!convert) {
      unconverted.set(entity.classname, (unconverted.get(entity.classname) ?? 0) + 1)
      continue
    }
    const object = convert(entity, map)
    if (object) objects.push(object)
  }
  map.files.push(...looks.files)
  for (const [material, look] of map.skipped) if (look.why && !map.drawn.has(material)) map.warnings.push(`${material}: ${look.why}, not drawn`)
  if (unconverted.size) map.warnings.push(`left out: ${[...unconverted].map(([classname, count]) => `${count} ${classname}`).join(', ')}`)

  numberTargetedSpawns(map.targetedSpawns)
  nameCopiesApart(objects, new Set(Object.values(SPAWNS)))
  const source = join(content, 'maps', name, `${name}.map.jsonc`)
  writeSource(source, objects)
  map.files.push(source)

  const skyMaterial = [...map.skipped].find(([, look]) => look.skip === 'sky')
  const sky = writeMapSky({ name, worldspawn, sky: skyMaterial && { material: skyMaterial[0], image: skyMaterial[1].image }, search, content, mod })
  map.files.push(...sky.files)
  map.warnings.push(...sky.warnings)
  const { own, files } = ownFile({ name, search, scriptDir, content, skyImage: sky.image })
  const ownPath = join(mod, 'maps', name, `${name}.jsonc`)
  mkdirSync(join(mod, 'maps', name), { recursive: true })
  writeFileSync(ownPath, `${JSON.stringify(own, null, 2)}\n`)
  const northPath = join(mod, 'maps', name, 'north.shared.luau')
  writeFileSync(northPath, northModule(name, worldspawn))
  const ambient = convertAmbient(name, ambientAlias(readMapScript(name, search, scriptDir)), search, content, sounds)
  const ambientPath = join(mod, 'maps', name, 'ambient.server.luau')
  writeFileSync(ambientPath, ambient.module)
  map.files.push(...files, ownPath, northPath, ...ambient.files, ambientPath)
  map.warnings.push(...ambient.warnings)
  return { files: map.files, warnings: map.warnings, counts: count(objects) }
}

// The map's north as a module for a mod's compass, `maps/<map>/north.shared.luau`, which a script requires as
// `north.shared`, found in the map's folder: `north_yaw`, the yaw in radians a player faces looking north, from the
// worldspawn's northyaw, CoD2's yaw of north, 0 when it has none (g_spawn_mp.c:728).
export function northModule(name, worldspawn) {
  const northYaw = (yawOf(Number(worldspawn.northyaw) || 0) * Math.PI) / 180
  return luauModule(`${name}'s north, converted from its worldspawn's northyaw by cod2-server's rawfrontexport.`, { north_yaw: round(northYaw, 100000) })
}

// The drawn meshes of the brush model `model` into `gltf`, one a material, each stopping nothing; a blend layer drawn
// just off the surface it lies on, or not at all when it fades by vertex alpha. The materials not drawn are kept in
// `map.skipped`, those drawn in `map.drawn`.
function drawMeshes(model, gltf, map) {
  for (const [material, soups] of Map.groupBy(model.soups, (soup) => soup.material)) {
    const described = map.looks.material(material)
    const layer = !described.skip && described.isBlend ? map.layerOf(soups, model) : 'apart'
    const look = layer === 'dropped' ? { skip: 'layer', why: 'a blend layer fading by vertex alpha' } : map.looks.look(material)
    if (look.skip) {
      map.skipped.set(material, look)
      continue
    }
    const geometry = soupGeometry(soups, map.bsp.vertex)
    // An unlit surface, or any on a map without lightmaps, shows its image as it is, as CoD2 draws it fullbright.
    const unlit = look.unlit || map.ambient === FULLBRIGHT
    // A map's surfaces stay one-sided, see-through and two-sided ones too: `look`'s rule is a model's, not checked on maps.
    const glow = glowOf(look.reference, unlit ? FULLBRIGHT : map.ambient)
    const mesh = gltf.mesh(material, [{ ...(layer === 'lifted' ? lift(geometry, LAYER_LIFT) : geometry), material: gltf.material({ ...look, unlit, glow, doubleSided: false }) }])
    if (mesh === null) continue
    gltf.node({ name: material, mesh, extras: { solid: false } })
    map.drawn.add(material)
  }
}

// A spawn as a marker; one with a targetname, as a stage's on nL's stage maps, named after it too
// (numberTargetedSpawns).
function spawn({ classname, keys, origin }, map) {
  const marker = { kind: 'marker', name: SPAWNS[classname], position: metres(map.floor(origin)), yaw: yawOf(yawOfEntity(keys)) }
  if (!keys.targetname) return marker
  marker.name = `${marker.name}_${assetName(keys.targetname)}`
  map.targetedSpawns.push(marker)
  return marker
}

// Names each spawn of `spawns` <spawn>_<targetname>_<n>, from 0 in file order, a lone one too, so a mod takes one
// targetname's with markers("spawn_allies_<targetname>_*") and every one with markers("spawn_allies*").
export function numberTargetedSpawns(spawns) {
  for (const [name, copies] of Map.groupBy(spawns, (spawn) => spawn.name)) copies.forEach((spawn, n) => { spawn.name = `${name}_${n}` })
}

function intermission({ keys, origin }) {
  const [pitch, yaw] = keys.angles ? parseVec(keys.angles) : [0, yawOfEntity(keys)]
  return { kind: 'marker', name: 'intermission', position: metres(origin), yaw: yawOf(yaw), pitch: toThousandth(-pitch) }
}

// A named script_origin as a marker, so the map's code finds it, as a teleport's target.
function scriptOrigin({ keys, origin }) {
  if (!keys.targetname) return null
  return { kind: 'marker', name: keys.targetname, position: metres(origin), yaw: yawOf(yawOfEntity(keys)) }
}

// A light as a point lamp; none without a `radius`, as cod2rad compiles no light from one, warned of in `map`.
export function lamp({ keys, origin }, map) {
  if (!(+keys.radius > 0)) {
    map.warnings.push(`light at ${origin.join(' ')}: no radius, left out, as cod2rad compiles none`)
    return null
  }
  const range = +keys.radius * METRES_PER_INCH
  return { kind: 'lamp', position: metres(origin), intensity: Math.round(CANDELA_PER_SQUARE_METRE * range * range), color: hexColour(hueOf(keys._color, [1, 1, 1])), range: toMillimetre(range) }
}

// A misc_model as a prop of its xmodel; a script_model as a part of it, named by its targetname.
function placedModel({ index, classname, keys, origin }, map) {
  if (!keys.model) return null
  const prop = propOf(keys.model, map)
  if (!prop) return null
  const angles = keys.angles ? parseVec(keys.angles) : [0, yawOfEntity(keys), 0]
  const placed = { kind: 'prop', prop, position: metres(origin), ...modelAngles(angles) }
  if (keys.modelscale && +keys.modelscale !== 1) placed.scale = +keys.modelscale
  if (classname === 'script_model') Object.assign(placed, { is_part: true, name: keys.targetname ?? `part_${index}` })
  return placed
}

// The prop of the xmodel `xmodel`, written the first time the map places it; null when it is missing or draws nothing.
function propOf(xmodel, map) {
  if (map.props.has(xmodel)) return map.props.get(xmodel)
  const name = propName(xmodel)
  const written = writeStaticModel(xmodel, join(map.content, 'props', 'cod2', name), map.search)
  const prop = written?.isDrawn ? `props/cod2/${name}` : null
  map.props.set(xmodel, prop)
  if (!written) {
    map.warnings.push(`${xmodel}: no such xmodel, its misc_models left out`)
    return null
  }
  map.files.push(...written.files)
  for (const skipped of written.skipped) map.warnings.push(`${xmodel}: ${skipped}, not drawn`)
  if (!written.isDrawn) map.warnings.push(`${xmodel}: draws nothing, its misc_models left out`)
  return prop
}

// Any other brush model, as a door, as a part of its own: its drawn meshes and clip meshes from its brushes.
function part({ index, keys, origin, brushModel }, map) {
  const name = keys.targetname ?? `part_${index}`
  const file = uniqueName(name, map.partFiles)
  const gltf = new Gltf()
  drawMeshes(brushModel, gltf, map)
  clipMeshes(brushModel.brushes, gltf)
  const written = gltf.write(join(map.geometry, `${file}.gltf`))
  if (!written) return null
  map.files.push(...written)
  return { kind: 'prop', name, prop: `maps/${map.name}/props/geometry/${file}`, position: metres(origin), is_part: true }
}

// The map's own file, `own`: its title, the gametype, its loading screen, written on the way, `skyImage` and its fog.
// Also the files written.
function ownFile({ name, search, scriptDir, content, skyImage }) {
  const arena = search.read(`mp/${name}.arena`)?.toString('latin1') ?? ''
  const title = (/longname\s+"([^"]*)"/.exec(arena)?.[1] ?? name).replace(/\^\d/g, '').slice(0, 32)
  const own = { title, gametypes: ['infected'] }
  const files = []
  const loadscreen = search.read(`materials/loadscreen_${name}`)
  const image = loadscreen && parseMaterial(loadscreen)?.image
  const path = join(content, 'maps', name, `${name}_load.png`)
  if (image && writeIwiPng(search, image, path)) {
    files.push(path)
    own.loading_screen = `maps/${name}/${name}_load`
  }
  own.sky = { image: skyImage }
  const fog = readFog(name, search, scriptDir)
  if (fog) {
    const halfDistance = (fog.kind === 'exp' ? Math.LN2 / fog.density : (fog.near + fog.far) / 2) * METRES_PER_INCH
    own.fog = { color: hexColour(fog.color), half_distance: round(Math.min(FOG_HALF_DISTANCE.max, Math.max(FOG_HALF_DISTANCE.min, halfDistance)), 10) }
  }
  return { own, files }
}

// The drawn mesh of `soups`, in Raw Front's axes.
function soupGeometry(soups, vertex) {
  const out = { positions: [], normals: [], uvs: [], indices: [] }
  const index = new Map()
  for (const soup of soups) {
    for (const v of soup.triangles.flat()) {
      if (!index.has(v)) {
        index.set(v, index.size)
        const { position, normal, uv } = vertex(v)
        out.positions.push(...mapPoint(position))
        out.normals.push(...mapDirection(normal))
        out.uvs.push(...uv)
      }
      out.indices.push(index.get(v))
    }
  }
  return out
}

// A map's point in metres, to the millimetre.
const metres = (point) => mapPoint(point).map(toMillimetre)
const yawOfEntity = (keys) => (keys.angles ? parseVec(keys.angles)[1] : +(keys.angle ?? 0))

function count(objects) {
  const counts = {}
  for (const object of objects) {
    const key = object.kind === 'marker' ? object.name.replace(/\d+$/, '') : object.kind
    counts[key] = (counts[key] ?? 0) + 1
  }
  return counts
}
