// A compiled CoD2 map as Raw Front's map files: its source of collision shapes, markers, lamps, triggers and placed
// props; its drawn surfaces as props of its own; its misc_models as library props; its sky and its own file.
import { writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { readBsp } from '../shared/bsp.js'
import { parseMaterial } from '../shared/material.js'
import { readFog } from '../shared/fog.js'
import { cross, dot, normalize, parseVec, sub } from '../mapview/math.js'
import { Gltf } from './gltf.js'
import { materials, writeIwiPng } from './materials.js'
import { writeMapSky } from './sky.js'
import { writeStaticModel, propName } from './model.js'
import { brushShapes, clipMeshes, mantleBoxes, newell, triangleShape } from './collision.js'
import { floorFinder } from './floor.js'
import { triggerOf } from './triggers.js'
import { writeSource, nameCopiesApart } from './source.js'
import { uniqueName } from './names.js'
import { mapPoint, mapDirection, yawOf, modelAngles, METRES_PER_INCH } from './axes.js'
import { round, toMillimetre, toThousandth, hexColour } from './numbers.js'

const SPAWNS = { mp_ctf_spawn_allied: 'spawn_allies', mp_ctf_spawn_axis: 'spawn_axis', mp_tdm_spawn: 'spawn_tdm' }
// A light's radius where it gives none, as Radiant's.
const DEFAULT_LIGHT_RADIUS = 300
// A lamp's candela per square metre of its range: one rule for every light, tuned against mapview's lightmaps.
const CANDELA_PER_SQUARE_METRE = 18
const PATCH_TRIANGLES_PER_SHAPE = 256
// Raw Front's limits on a fog's half distance, in metres.
const FOG_HALF_DISTANCE = { min: 2, max: 2000 }
// A blend surface within this many inches of the plane of a drawn surface it overlaps lies on it.
const LAYER_GAP = 1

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
// fog read from its script in `search` or `scriptDir`. Gives the files written, warnings and how many objects of each
// kind the source holds.
export function convertMap(name, search, { content, mod, scriptDir }) {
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
    isLayer: layerFinder(bsp, looks),
    floor: floorFinder(bsp.models[0].brushes, bsp.collisionTriangles),
    props: new Map(),
    partFiles: new Set(['world']),
  }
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
  for (let at = 0; at < bsp.collisionTriangles.length; at += PATCH_TRIANGLES_PER_SHAPE) {
    objects.push(triangleShape(bsp.collisionTriangles.slice(at, at + PATCH_TRIANGLES_PER_SHAPE)))
  }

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
  for (const [material, look] of map.skipped) if (look.why) map.warnings.push(`${material}: ${look.why}, not drawn`)
  if (unconverted.size) map.warnings.push(`left out: ${[...unconverted].map(([classname, count]) => `${count} ${classname}`).join(', ')}`)

  nameCopiesApart(objects, new Set(Object.values(SPAWNS)))
  const source = join(content, 'maps', name, `${name}.map.jsonc`)
  writeSource(source, objects)
  map.files.push(source)

  const worldspawn = entities.find((entity) => entity.classname === 'worldspawn')?.keys ?? {}
  const skyMaterial = [...map.skipped].find(([, look]) => look.skip === 'sky')
  const sky = writeMapSky({ name, worldspawn, sky: skyMaterial && { material: skyMaterial[0], image: skyMaterial[1].image }, search, content, mod })
  map.files.push(...sky.files)
  map.warnings.push(...sky.warnings)
  const { own, files } = ownFile({ name, search, scriptDir, content, skyImage: sky.image })
  const ownPath = join(mod, 'maps', name, `${name}.jsonc`)
  mkdirSync(join(mod, 'maps', name), { recursive: true })
  writeFileSync(ownPath, `${JSON.stringify(own, null, 2)}\n`)
  map.files.push(...files, ownPath)
  return { files: map.files, warnings: map.warnings, counts: count(objects) }
}

// The drawn meshes of the brush model `model` into `gltf`, one a material, each stopping nothing; the materials not
// drawn kept in `map.skipped`.
function drawMeshes(model, gltf, map) {
  for (const [material, soups] of Map.groupBy(model.soups, (soup) => soup.material)) {
    const look = map.looks.look(material)
    if (look.skip) {
      map.skipped.set(material, look)
      continue
    }
    if (look.isBlend && map.isLayer(soups)) {
      // glTF cannot draw a surface over another in its plane without the two flickering, as CoD2 does.
      map.skipped.set(material, { skip: 'layer', why: 'a blend layer on another surface' })
      continue
    }
    const mesh = gltf.mesh(material, [{ ...soupGeometry(soups, map.bsp.vertex), material: gltf.material(look) }])
    if (mesh !== null) gltf.node({ name: material, mesh, extras: { solid: false } })
  }
}

function spawn({ classname, keys, origin }, map) {
  return { kind: 'marker', name: SPAWNS[classname], position: metres(map.floor(origin)), yaw: yawOf(yawOfEntity(keys)) }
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

function lamp({ keys, origin }) {
  const range = (keys.radius ? +keys.radius : DEFAULT_LIGHT_RADIUS) * METRES_PER_INCH
  const color = keys._color ? parseVec(keys._color) : [1, 1, 1]
  return { kind: 'lamp', position: metres(origin), intensity: Math.round(CANDELA_PER_SQUARE_METRE * range * range), color: hexColour(color), range: toMillimetre(range) }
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
  const own = { title, gametypes: ['zom'] }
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

// Gives `isLayer(soups)`: whether the middles of most triangles of `soups` lie on a drawn triangle of `bsp` that
// hides what is behind it, facing the same way, as a CoD2 blend layer lies on the floor or wall it blends over.
function layerFinder(bsp, looks) {
  let byDistance = null
  const planeOf = (points) => {
    const normal = normalize(newell(points))
    return { normal, distance: dot(normal, points[0]), points }
  }
  const trianglesOf = (soups) => soups.flatMap((soup) => soup.triangles.map((triangle) => triangle.map((v) => bsp.vertex(v).position)))
  const liesOnOne = (plane) => {
    const middle = [0, 1, 2].map((k) => (plane.points[0][k] + plane.points[1][k] + plane.points[2][k]) / 3)
    return [-1, 0, 1].some((step) => (byDistance.get(Math.round(plane.distance) + step) ?? []).some((other) =>
      dot(plane.normal, other.normal) > 0.99 && Math.abs(plane.distance - other.distance) < LAYER_GAP && isInside(middle, other)))
  }
  return (soups) => {
    if (!byDistance) {
      const hiding = bsp.models.flatMap((model) => model.soups).filter((soup) => ['OPAQUE', 'MASK'].includes(looks.look(soup.material).alpha))
      byDistance = Map.groupBy(trianglesOf(hiding).map(planeOf), (plane) => Math.round(plane.distance))
    }
    const triangles = trianglesOf(soups)
    return triangles.filter((triangle) => liesOnOne(planeOf(triangle))).length * 2 > triangles.length
  }
}

// Whether `point`, seen along the triangle's normal, is inside the triangle `{ normal, points }`.
function isInside(point, { normal, points: [a, b, c] }) {
  const edge = (from, to) => dot(cross(sub(to, from), sub(point, from)), normal)
  return edge(a, b) >= 0 && edge(b, c) >= 0 && edge(c, a) >= 0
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
