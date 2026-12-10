// A compiled CoD2 map as Raw Front's map files: its source of collision shapes, markers, lamps, triggers and placed
// props; its drawn surfaces as props of its own; its misc_models as library props; its sky and its own file.
import { writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { readBsp } from '../shared/bsp.js'
import { parseMaterial } from '../shared/material.js'
import { readFog } from '../shared/fog.js'
import { parseVec } from '../mapview/math.js'
import { Gltf } from './gltf.js'
import { materials, writeIwiPng } from './materials.js'
import { writeMapSky, isNightSky } from './sky.js'
import { writeStaticModel, propName } from './model.js'
import { brushShapes, clipMeshes, mantleBoxes, patchShapes, newell } from './collision.js'
import { layerFinder, lift } from './layers.js'
import { floorFinder } from './floor.js'
import { triggerOf } from './triggers.js'
import { writeSource, nameCopiesApart } from './source.js'
import { uniqueName } from './names.js'
import { mapPoint, mapDirection, yawOf, modelAngles, METRES_PER_INCH } from './axes.js'
import { round, toMillimetre, toThousandth, hexColour } from './numbers.js'

// The darkest share of a map's drawn area its lightmaps' floor leaves out, as corners lit by nothing.
const DARKEST_SHARE = 0.05
// The least lightmap floor that glows: a lower one is the fringe of lamps that Raw Front's lamps light too, as
// mp_box's 0.07 and mp_vegashi's 0.03, which look as mapview without a glow.
const FLOOR_LEAST = 0.1
// The side of a lightmap's page, in texels.
const LIGHTMAP_SIZE = 512
// The share of a map's drawn area its day sky covers from which Raw Front's sky lights it in its ambient's place.
const OPEN_SKY_SHARE = 0.25
// The most of white the glow brings a colour to, as the tone map reaches 1 only at infinite light.
const MOST_SHOWN = 0.95
const SPAWNS = { mp_ctf_spawn_allied: 'spawn_allies', mp_ctf_spawn_axis: 'spawn_axis', mp_tdm_spawn: 'spawn_tdm' }
// A light's radius where it gives none, as Radiant's.
const DEFAULT_LIGHT_RADIUS = 300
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
  }
  const floor = bsp.lightmaps.length > 0 ? lightmapFloor(bsp.models[0], bsp.vertex, bsp.lightmaps, looks) : undefined
  map.ambient = isOpenToDaySky(bsp.models[0], bsp.vertex, looks) ? [0, 0, 0] : ambientOf(worldspawn, floor)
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
  map.files.push(...files, ownPath)
  return { files: map.files, warnings: map.warnings, counts: count(objects) }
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
    const glow = look.mean && glowOf(look.mean, map.ambient)
    const mesh = gltf.mesh(material, [{ ...(layer === 'lifted' ? lift(geometry, LAYER_LIFT) : geometry), material: gltf.material({ ...look, glow }) }])
    if (mesh === null) continue
    gltf.node({ name: material, mesh, extras: { solid: false } })
    map.drawn.add(material)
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
  return { kind: 'lamp', position: metres(origin), intensity: Math.round(CANDELA_PER_SQUARE_METRE * range * range), color: hexColour(hueOf(keys._color)), range: toMillimetre(range) }
}

// CoD2 takes a `_color` as its hue alone: its lightmaps are as bright under a light's grey of 0.5 as under white. So
// the colour, white without, is scaled until its largest part is 1.
function hueOf(color) {
  const given = color ? parseVec(color) : [1, 1, 1]
  const largest = Math.max(...given)
  return largest > 0 ? given.map((part) => part / largest) : [1, 1, 1]
}

// The light CoD2 gives every surface, which Raw Front 0.17's lamps do not: `worldspawn`'s `ambient` in its `_color`'s
// hue, or the `floor` of its lightmaps where that is more and reaches FLOOR_LEAST, [r, g, b]; all of it on a map
// compiled without lightmaps (no `floor`), which CoD2 draws fullbright.
export function ambientOf(worldspawn, floor) {
  if (!floor) return [1, 1, 1]
  const kept = Math.max(...floor) >= FLOOR_LEAST ? floor : [0, 0, 0]
  return hueOf(worldspawn._color).map((part, c) => toThousandth(Math.max(part * +(worldspawn.ambient ?? 0), kept[c])))
}

// The light, [r, g, b], that all but the darkest twentieth of the drawn area of the brush model `model` gets in its
// `lightmaps`, each channel the mean of its four coefficients, as mapview lights by them. A map's lamps light far in
// CoD2, which compiles them with bounced light: mp_castleofgrass sets no ambient, yet its lightmaps are 0.16 even
// there, where Raw Front's lamps, falling off with the square of the distance, leave it dark.
export function lightmapFloor(model, vertex, lightmaps, looks) {
  const samples = []
  for (const soup of model.soups) {
    if (soup.lightmap < 0 || looks.material(soup.material).skip) continue
    for (const triangle of soup.triangles) {
      const corners = triangle.map(vertex)
      const [u, v] = [0, 1].map((axis) => corners.reduce((sum, corner) => sum + corner.lmuv[axis], 0) / 3)
      samples.push({ light: lightAt(lightmaps[soup.lightmap], u, v), area: Math.hypot(...newell(corners.map((corner) => corner.position))) / 2 })
    }
  }
  const total = samples.reduce((sum, sample) => sum + sample.area, 0)
  return [0, 1, 2].map((c) => {
    let darker = 0
    for (const sample of samples.toSorted((a, b) => a.light[c] - b.light[c])) {
      darker += sample.area
      if (darker >= DARKEST_SHARE * total) return sample.light[c]
    }
    return 0
  })
}

// A lightmap's light at (u, v), each channel the mean of its page's four coefficients, 0 to 1.
function lightAt(pages, u, v) {
  const [x, y] = [u, v].map((at) => Math.min(LIGHTMAP_SIZE - 1, Math.max(0, Math.floor(at * LIGHTMAP_SIZE))))
  const offset = (y * LIGHTMAP_SIZE + x) * 4
  return [0, 1, 2].map((c) => (pages[c].rgba[offset] + pages[c].rgba[offset + 1] + pages[c].rgba[offset + 2] + pages[c].rgba[offset + 3]) / 4 / 255)
}

// Whether the brush model `model` is open to a day sky over a quarter of its drawn area or more, as mp_skyscraper is:
// Raw Front's sky then lights it, baked through its openings, where CoD2 lit it by its ambient.
function isOpenToDaySky(model, vertex, looks) {
  const area = { sky: 0, drawn: 0 }
  for (const soup of model.soups) {
    const described = looks.material(soup.material)
    const kind = described.skip === 'sky' ? (isNightSky(soup.material) ? null : 'sky') : described.skip ? null : 'drawn'
    if (kind) for (const triangle of soup.triangles) area[kind] += Math.hypot(...newell(triangle.map((v) => vertex(v).position))) / 2
  }
  return area.sky >= OPEN_SKY_SHARE * area.drawn && area.sky > 0
}

// How much a lit surface whose image's mean colour is `mean` (sRGB-encoded) glows its image, [r, g, b], to show
// what the `ambient` light, [r, g, b], shows of it in CoD2. CoD2 multiplies the sRGB colour by its light, so a dark
// image under a dim light is dark but readable; Raw Front multiplies the linear colour and tone maps it (Narkowicz's
// ACES fit, at the exposure of 1 a map without `exposure` keeps), whose toe sinks dark colours toward black. So the
// glow is what brings the mean colour, tone mapped, to CoD2's: more on a dark image than on a bright one.
export function glowOf(mean, ambient) {
  return mean.map((colour, c) => {
    const shown = linear(Math.min(colour * ambient[c], MOST_SHOWN))
    return colour > 0 && shown > 0 ? toThousandth(untoneMapped(shown) / linear(colour)) : 0
  })
}

const linear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)

// The light Narkowicz's fit maps to `shown`, the root of (2.43 shown - 2.51) x² + (0.59 shown - 0.03) x + 0.14 shown.
function untoneMapped(shown) {
  const [a, b, c] = [2.43 * shown - 2.51, 0.59 * shown - 0.03, 0.14 * shown]
  return (-b - Math.sqrt(b * b - 4 * a * c)) / (2 * a)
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
