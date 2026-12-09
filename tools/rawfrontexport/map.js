// A compiled CoD2 map as Raw Front's map files: its source of collision shapes, markers, lamps, triggers and placed
// props; its drawn surfaces as props of its own; its misc_models as library props; its sky and its own file.
import { writeFileSync, mkdirSync, copyFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { readBsp } from '../shared/bsp.js'
import { planePolygons } from '../shared/planes.js'
import { parseMaterial } from '../shared/material.js'
import { decodeIwi } from '../shared/iwi.js'
import { encodePng } from '../shared/png.js'
import { readFog } from '../mapview/bundle.js'
import { anglesToForward, parseVec } from '../mapview/math.js'
import { Gltf } from './gltf.js'
import { materials } from './images.js'
import { writeSky } from './sky.js'
import { writeStaticModel, propName } from './model.js'
import { mapPoint, mapDirection, yawOf, modelAngles, round, METRES_PER_INCH } from './axes.js'

const CONTENTS = { solid: 0x1, glass: 0x10, missileClip: 0x80, clipShot: 0x2000, playerClip: 0x10000, mantle: 0x1000000 }
const STOPS_PLAYERS = CONTENTS.solid | CONTENTS.glass | CONTENTS.playerClip
const STOPS_SHOTS = CONTENTS.solid | CONTENTS.glass | CONTENTS.clipShot
const STOPS_PROJECTILES = CONTENTS.solid | CONTENTS.glass | CONTENTS.missileClip
const SURFACE_LADDER = 0x8
// CoD2's surface types, in the order of the five bits at (flags >> 20), by Raw Front's names.
const SURFACES = ['default', 'bark', 'brick', 'carpet', 'cloth', 'concrete', 'dirt', 'flesh', 'foliage', 'glass', 'grass', 'gravel', 'ice', 'metal', 'mud', 'paper', 'plaster', 'rock', 'sand', 'snow', 'water', 'wood', 'asphalt']
// A brush that stops players is mantled over only within this many inches of a mantle_on or mantle_over brush.
const MANTLE_REACH = 2
const SPAWNS = { mp_ctf_spawn_allied: 'spawn_allies', mp_ctf_spawn_axis: 'spawn_axis', mp_tdm_spawn: 'spawn_tdm' }
// A spawn is dropped onto the floor from this far above its origin, down to this far below, as placeSpawnpoint does.
const DROP_FROM = 16
const DROP_TO = 1024
// A light's radius where it gives none, as Radiant's.
const DEFAULT_LIGHT_RADIUS = 300
// A lamp's candela per square metre of its range: one rule for every light, tuned against mapview's lightmaps.
const CANDELA_PER_SQUARE_METRE = 18
// The sun's light a CoD2 sunlight of 1 is, so mapview's default sunlight of 1.2 is Raw Front's default sun of 2.1.
const SUN_LIGHT_SCALE = 2.1 / 1.2
const DEFAULT_SUN = { direction: [-50, 40, 0], light: 1.2, color: [1, 1, 1] }
// CoD2's night skies, dimmed; every other sky is a day's.
const NIGHT_SKIES = /^(sky_black|creep_nightsky|sky_spooky_lf|sky_space)$/
const NIGHT_BRIGHTNESS = 0.25
const TRIGGERS = { trigger_use: 'use', trigger_use_touch: 'use', trigger_damage: 'damage', trigger_lookat: 'look' }
// A trigger's game keys, which a CoD2 key of the same name is kept beside as cod2_<key>.
const TRIGGER_KEYS = ['name', 'trigger', 'detect', 'activation_seconds', 'is_look_required', 'causes', 'items', 'is_heard_by_client', 'exists', 'label', 'shapes', 'keys']
const RADIUS_SIDES = 16
const PATCH_TRIANGLES_PER_SHAPE = 256

// Converts the map `name`, found by `search`, into `repo`: sources under content/, the mod's files under
// nl-infected/. Gives the files written and warnings.
export function convertMap(name, search, repo, { scriptDir } = {}) {
  const buffer = search.read(`maps/mp/${name}.d3dbsp`)
  if (!buffer) throw new Error(`map not found: maps/mp/${name}.d3dbsp`)
  const bsp = readBsp(buffer)
  const entities = bsp.entities.map(({ classname, keys }, index) => ({ index, classname, keys, origin: keys.origin ? parseVec(keys.origin) : [0, 0, 0] }))
  const modelOf = new Map(entities.flatMap((e) => (/^\*\d+$/.test(e.keys.model ?? '') ? [[e.index, bsp.models[+e.keys.model.slice(1)]]] : [])))
  const content = join(repo, 'content')
  const mod = join(repo, 'nl-infected')
  const mapFolder = join(content, 'maps', name)
  const geometryFolder = join(mapFolder, 'props', 'geometry')
  const files = []
  const warnings = []
  const objects = []
  const add = (object) => objects.push(object)

  const looks = materials(search, geometryFolder)
  const skipped = new Map()
  const drawMeshes = (model, gltf) => {
    for (const [material, soups] of Map.groupBy(model.soups, (soup) => soup.material)) {
      const look = looks.drawn(material)
      if (look.skip) { skipped.set(material, look.skip); continue }
      const primitive = { ...soupGeometry(soups, bsp.vertex), material: gltf.material(look) }
      gltf.node({ name: material, mesh: gltf.mesh(material, [primitive]), extras: { solid: false } })
    }
  }

  const world = new Gltf('rawfrontexport')
  drawMeshes(bsp.models[0], world)
  files.push(...world.write(join(geometryFolder, 'world.gltf')))
  add({ kind: 'prop', prop: `maps/${name}/props/geometry/world`, position: [0, 0, 0] })

  const mantleBoxes = bsp.models[0].brushes.filter((sides) => sides.some((s) => s.contents & CONTENTS.mantle)).map((sides) => grow(boxOf(sides), MANTLE_REACH))
  for (const sides of bsp.models[0].brushes) for (const shape of brushShapes(sides, mantleBoxes)) add(shape)
  for (let at = 0; at < bsp.collisionTriangles.length; at += PATCH_TRIANGLES_PER_SHAPE) {
    add(triangleShape(bsp.collisionTriangles.slice(at, at + PATCH_TRIANGLES_PER_SHAPE)))
  }

  const floor = floorFinder(bsp.models[0].brushes, bsp.collisionTriangles)
  const props = new Map()
  const unconverted = new Map()
  for (const entity of entities) {
    const { classname, keys } = entity
    const model = modelOf.get(entity.index)
    if (SPAWNS[classname]) {
      add({ kind: 'marker', name: SPAWNS[classname], position: metres(floor(entity.origin)), yaw: yawOf(yawOfEntity(keys)) })
    } else if (classname === 'mp_global_intermission') {
      const [pitch, yaw] = keys.angles ? parseVec(keys.angles) : [0, yawOfEntity(keys)]
      add({ kind: 'marker', name: 'intermission', position: metres(entity.origin), yaw: yawOf(yaw), pitch: round(-pitch, 1000) })
    } else if (classname === 'script_origin' && keys.targetname) {
      add({ kind: 'marker', name: keys.targetname, position: metres(entity.origin), yaw: yawOf(yawOfEntity(keys)) })
    } else if (classname === 'light') {
      add(lamp(keys, entity.origin))
    } else if ((classname === 'misc_model' || classname === 'script_model') && keys.model) {
      const prop = props.get(keys.model) ?? convertProp(keys.model)
      props.set(keys.model, prop)
      if (!prop) continue
      const angles = keys.angles ? parseVec(keys.angles) : [0, yawOfEntity(keys), 0]
      const placed = { kind: 'prop', prop, position: metres(entity.origin), ...modelAngles(angles) }
      if (keys.modelscale && +keys.modelscale !== 1) placed.scale = +keys.modelscale
      if (classname === 'script_model') Object.assign(placed, { is_part: true, name: keys.targetname ?? `part_${entity.index}` })
      add(placed)
    } else if (classname.startsWith('trigger_')) {
      const trigger = triggerOf(entity, model)
      if (trigger) add(trigger)
    } else if (model) {
      const partName = keys.targetname ?? `part_${entity.index}`
      const fileName = partName.toLowerCase().replace(/[^a-z0-9_]/g, '_')
      const gltf = new Gltf('rawfrontexport')
      drawMeshes(model, gltf)
      clipMeshes(model.brushes, gltf)
      files.push(...gltf.write(join(geometryFolder, `${fileName}.gltf`)))
      add({ kind: 'prop', name: partName, prop: `maps/${name}/props/geometry/${fileName}`, position: metres(entity.origin), is_part: true })
    } else if (classname !== 'worldspawn') {
      unconverted.set(classname, (unconverted.get(classname) ?? 0) + 1)
    }
  }
  files.push(...looks.files)
  for (const [material, why] of skipped) if (why === 'decal' || why === 'blend') warnings.push(`${material}: a ${why === 'blend' ? 'multiply or add blend' : 'decal'}, not drawn`)
  if (unconverted.size) warnings.push(`left out: ${[...unconverted].map(([classname, count]) => `${count} ${classname}`).join(', ')}`)

  function convertProp(xmodel) {
    const prop = propName(xmodel)
    const written = writeStaticModel(xmodel, join(content, 'props', 'cod2', prop), search)
    if (!written) { warnings.push(`${xmodel}: no such xmodel, its misc_models left out`); return null }
    files.push(...written.files)
    for (const material of written.skipped) warnings.push(`${xmodel}: ${material} not drawn`)
    return `props/cod2/${prop}`
  }

  nameCopiesApart(objects)
  const source = join(mapFolder, `${name}.map.jsonc`)
  writeSource(source, objects)
  files.push(source)

  const own = ownFile(name, bsp, entities[0].keys, search, scriptDir, content, mod, files)
  const ownPath = join(mod, 'maps', name, `${name}.jsonc`)
  mkdirSync(join(mod, 'maps', name), { recursive: true })
  writeFileSync(ownPath, `${JSON.stringify(own, null, 2)}\n`)
  files.push(ownPath)
  return { files, warnings, counts: count(objects) }
}

// The map's own file, writing its sky and loading screen on the way.
function ownFile(name, bsp, worldspawn, search, scriptDir, content, mod, files) {
  const arena = search.read(`mp/${name}.arena`)?.toString('latin1') ?? ''
  const title = (/longname\s+"([^"]*)"/.exec(arena)?.[1] ?? name).replace(/\^\d/g, '').slice(0, 32)
  const own = { title, gametypes: ['zom'] }
  const loadscreen = search.read(`materials/loadscreen_${name}`)
  const image = loadscreen && search.read(`images/${parseMaterial(loadscreen).image}.iwi`)
  if (image) {
    const decoded = decodeIwi(image)
    const path = join(content, 'maps', name, `${name}_load.png`)
    writeFileSync(path, encodePng(decoded.width, decoded.height, decoded.rgba))
    files.push(path)
    own.loading_screen = `maps/${name}/${name}_load`
  }
  const skyMaterial = [...new Set(bsp.models.flatMap((m) => m.soups.map((s) => s.material)))].find((m) => {
    const buf = search.read(`materials/${m}`)
    return buf && parseMaterial(buf).techset === 'sky'
  })
  const cube = skyMaterial && decodeIwi(search.read(`images/${parseMaterial(search.read(`materials/${skyMaterial}`)).image}.iwi`))
  const faces = cube?.faces?.map((rgba) => ({ width: cube.width, height: cube.height, rgba }))
  const sunAngles = worldspawn.sundirection ? parseVec(worldspawn.sundirection) : DEFAULT_SUN.direction
  const sun = mapDirection(anglesToForward(sunAngles))
  const length = Math.hypot(...sun)
  const light = worldspawn.sunlight ? +worldspawn.sunlight : DEFAULT_SUN.light
  const color = worldspawn.suncolor ? parseVec(worldspawn.suncolor) : DEFAULT_SUN.color
  const night = NIGHT_SKIES.test(skyMaterial ?? '')
  const skyFile = { time_of_day: night ? 'night' : 'day', sun_light: color.map((c) => round(c * light * SUN_LIGHT_SCALE, 1000)) }
  if (night) skyFile.brightness = NIGHT_BRIGHTNESS
  // The sky is built twice: in the mod's skies/, where the import's check of the map's file looks for it, and in the
  // map's own skies/, where Raw Front 0.17's tools look for it when they draw the map, through the map's folder and
  // stock alone. The game finds the map's copy first.
  const hdr = join(content, 'skies', `${name}.hdr`)
  const mapCopy = join(content, 'maps', name, 'skies', `${name}.hdr`)
  files.push(...writeSky(hdr, faces, sun.map((c) => c / length)), mapCopy)
  mkdirSync(dirname(mapCopy), { recursive: true })
  copyFileSync(hdr, mapCopy)
  for (const built of [join(mod, 'skies'), join(mod, 'maps', name, 'skies')]) {
    mkdirSync(built, { recursive: true })
    writeFileSync(join(built, `${name}.jsonc`), `${JSON.stringify(skyFile, null, 2)}\n`)
    files.push(join(built, `${name}.jsonc`))
  }
  own.sky = { image: `skies/${name}` }
  const fog = readFog(name, search, scriptDir)
  if (fog) {
    const halfDistance = fog.kind === 'exp' ? Math.LN2 / fog.density * METRES_PER_INCH : (fog.near + fog.far) / 2 * METRES_PER_INCH
    own.fog = { color: hex(fog.color), half_distance: round(Math.min(2000, Math.max(2, halfDistance)), 10) }
  }
  return own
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

// The shapes of a brush, `sides`, as its contents and surfaces say: what stops players, of tools/no_mantle but near
// a mantle brush and of tools/ladder on a ladder's faces; and what stops shots or projectiles, of each face's
// surface. One shape of both where every face is of the surface default.
function brushShapes(sides, mantleBoxes) {
  const contents = sides.reduce((all, side) => all | side.contents, 0)
  const stopsPlayers = (contents & STOPS_PLAYERS) !== 0
  const stopping = [(contents & STOPS_SHOTS) && 'shots', (contents & STOPS_PROJECTILES) && 'projectiles'].filter(Boolean)
  if (!stopsPlayers && !stopping.length) return []
  const polygons = brushPolygons(sides)
  if (polygons.length < 4) return []
  const box = boxOf(sides)
  const mantled = mantleBoxes.some((other) => overlaps(box, other))
  const surfaceOf = (side) => SURFACES[(side.surface >> 20) & 0x1f] ?? 'default'
  const clipOf = (side) => (surfaceOf(side) === 'default' ? 'tools/clip' : `tools/clip_${surfaceOf(side)}`)
  const shapes = []
  const plain = polygons.every((p) => surfaceOf(p.side) === 'default')
  if (stopsPlayers) {
    const playerMaterial = (side) => (side.surface & SURFACE_LADDER ? 'tools/ladder' : mantled ? clipOf(side) : 'tools/no_mantle')
    const both = plain && stopping.length === 2
    shapes.push(shape(polygons, playerMaterial, both ? { solid: 'all' } : {}))
    if (both) return shapes
  }
  if (stopping.length) shapes.push(shape(polygons, clipOf, { solid: stopping }))
  return shapes
}

// The polygons of a brush's faces, each with its side, in CoD's axes.
function brushPolygons(sides) {
  return planePolygons(sides.map((side) => ({ n: side.normal, d: side.dist, side }))).filter((p) => p.points.length >= 3)
}

// A shape of `polygons`, each a face of the material `materialOf(side)`, counterclockwise from outside; its
// position the middle of its corners, all to the millimetre.
function shape(polygons, materialOf, extra) {
  const corners = []
  const cornerIndex = new Map()
  const faces = []
  const points = polygons.flatMap((p) => p.points.map(mapPoint))
  const middle = [0, 1, 2].map((k) => round((Math.min(...points.map((p) => p[k])) + Math.max(...points.map((p) => p[k]))) / 2, 1000))
  for (const polygon of polygons) {
    const outward = mapDirection(polygon.normal ?? polygon.side.normal)
    let face = []
    for (const point of polygon.points) {
      const corner = mapPoint(point).map((c, k) => round(c - middle[k], 1000))
      const key = corner.join()
      if (!cornerIndex.has(key)) cornerIndex.set(key, corners.push(corner) - 1)
      const at = cornerIndex.get(key)
      if (face.at(-1) !== at && face[0] !== at) face.push(at)
    }
    if (face.length < 3) continue
    if (dot(newell(face.map((i) => corners[i])), outward) < 0) face = face.reverse()
    const material = materialOf?.(polygon.side)
    faces.push(material ? { corners: face, material } : { corners: face })
  }
  const used = new Set(faces.map((f) => f.material))
  const material = used.size === 1 ? [...used][0] : undefined
  if (material) for (const face of faces) delete face.material
  return { kind: 'shape', position: middle, corners, ...(material && { material }), ...extra, faces }
}

// Patch triangles as one shape of tools/no_mantle stopping everything, as CoD2's patches stop all and are never
// mantled.
function triangleShape(triangles) {
  return shape(triangles.map((points) => ({ points, normal: newell(points) })), () => 'tools/no_mantle', { solid: 'all' })
}

// Clip meshes of a brush model's brushes, one a kind of `solid`, in its own axes.
function clipMeshes(brushes, gltf) {
  const byStop = new Map()
  for (const sides of brushes) {
    const contents = sides.reduce((all, side) => all | side.contents, 0)
    const stops = [(contents & STOPS_PLAYERS) && 'players', (contents & STOPS_SHOTS) && 'shots', (contents & STOPS_PROJECTILES) && 'projectiles'].filter(Boolean)
    if (!stops.length) continue
    const key = stops.join()
    if (!byStop.has(key)) byStop.set(key, { positions: [], indices: [] })
    const mesh = byStop.get(key)
    for (const polygon of brushPolygons(sides)) {
      const base = mesh.positions.length / 3
      for (const point of polygon.points) mesh.positions.push(...mapPoint(point))
      for (let k = 1; k + 1 < polygon.points.length; k++) mesh.indices.push(base, base + k, base + k + 1)
    }
  }
  for (const [key, mesh] of byStop) {
    const stops = key.split(',')
    gltf.node({ name: `clip_${stops.join('_')}`, mesh: gltf.mesh('clip', [mesh]), extras: stops.length === 3 ? undefined : { solid: stops } })
  }
}

// A trigger of the entity: its brush model's brushes, or trigger_radius's cylinder, as shapes; its keys its own.
function triggerOf(entity, model) {
  const { classname, keys, origin } = entity
  let shapes
  if (classname === 'trigger_radius') {
    const radius = +(keys.radius ?? 0)
    const height = +(keys.height ?? 0)
    if (!radius || !height) return null
    shapes = [cylinder(origin, radius, height)]
  } else if (model?.brushes.length) {
    shapes = model.brushes.map((sides) => {
      const polygons = brushPolygons(sides).map((p) => ({ ...p, points: p.points.map((q) => q.map((c, k) => c + origin[k])) }))
      return shape(polygons, null, {})
    })
  } else if (model) {
    // A trigger compiled with no brush of its own keeps its bounds.
    const { min, max } = model.bounds
    const sides = [0, 1, 2].flatMap((k) => [-1, 1].map((sign) => {
      const normal = [0, 0, 0]
      normal[k] = sign
      return { normal, dist: sign * (sign > 0 ? max[k] + origin[k] : min[k] + origin[k]) }
    }))
    shapes = [shape(brushPolygons(sides), null, {})]
  } else {
    return null
  }
  const own = {}
  for (const [key, value] of Object.entries(keys)) {
    if (key === 'model' || key === 'origin') continue
    const named = TRIGGER_KEYS.includes(key) ? `cod2_${key}` : key
    own[named] = value !== '' && Number.isFinite(+value) ? +value : value
  }
  return { kind: 'trigger', name: keys.targetname ?? `trigger_${entity.index}`, trigger: TRIGGERS[classname] ?? 'touch', keys: own, shapes }
}

// trigger_radius's cylinder: `radius` about its origin, rising `height`.
function cylinder(origin, radius, height) {
  const ring = (z) => Array.from({ length: RADIUS_SIDES }, (_, k) => {
    const turn = (k / RADIUS_SIDES) * 2 * Math.PI
    return [origin[0] + radius * Math.cos(turn), origin[1] + radius * Math.sin(turn), origin[2] + z]
  })
  const [bottom, top] = [ring(0), ring(height)]
  const polygons = [
    { points: [...bottom].reverse(), normal: [0, 0, -1] },
    { points: top, normal: [0, 0, 1] },
    ...bottom.map((_, k) => {
      const next = (k + 1) % RADIUS_SIDES
      const turn = ((k + 0.5) / RADIUS_SIDES) * 2 * Math.PI
      return { points: [bottom[k], bottom[next], top[next], top[k]], normal: [Math.cos(turn), Math.sin(turn), 0] }
    }),
  ]
  return shape(polygons, null, {})
}

function lamp(keys, origin) {
  const range = (keys.radius ? +keys.radius : DEFAULT_LIGHT_RADIUS) * METRES_PER_INCH
  const color = keys._color ? parseVec(keys._color) : [1, 1, 1]
  return { kind: 'lamp', position: metres(origin), intensity: Math.round(CANDELA_PER_SQUARE_METRE * range * range), color: hex(color), range: round(range, 1000) }
}

// Gives `floor(origin)`: the point below `origin` where a player stands, on the first brush that stops players or
// patch triangle under it, else `origin`.
function floorFinder(brushes, triangles) {
  const solid = brushes.filter((sides) => sides.reduce((all, s) => all | s.contents, 0) & STOPS_PLAYERS)
  return (origin) => {
    const start = [origin[0], origin[1], origin[2] + DROP_FROM]
    let nearest = DROP_FROM + DROP_TO
    for (const sides of solid) {
      const t = rayIntoBrush(start, sides)
      if (t !== null && t < nearest) nearest = t
    }
    for (const triangle of triangles) {
      const t = rayDownIntoTriangle(start, triangle)
      if (t !== null && t < nearest) nearest = t
    }
    return nearest < DROP_FROM + DROP_TO ? [origin[0], origin[1], start[2] - nearest] : origin
  }
}

// How far down from `start` a ray enters the brush `sides`, or null; null too when it starts inside it.
function rayIntoBrush(start, sides) {
  let enter = -Infinity
  let leave = Infinity
  for (const { normal, dist } of sides) {
    const along = -normal[2]
    const gap = dist - dot(normal, start)
    if (Math.abs(along) < 1e-9) { if (gap < 0) return null; continue }
    const t = gap / along
    if (along < 0) enter = Math.max(enter, t)
    else leave = Math.min(leave, t)
  }
  return enter >= 0 && enter <= leave ? enter : null
}

function rayDownIntoTriangle(start, [a, b, c]) {
  const ab = [b[0] - a[0], b[1] - a[1]]
  const ac = [c[0] - a[0], c[1] - a[1]]
  const ap = [start[0] - a[0], start[1] - a[1]]
  const area = ab[0] * ac[1] - ab[1] * ac[0]
  if (Math.abs(area) < 1e-9) return null
  const u = (ap[0] * ac[1] - ap[1] * ac[0]) / area
  const v = (ab[0] * ap[1] - ab[1] * ap[0]) / area
  if (u < 0 || v < 0 || u + v > 1) return null
  const t = start[2] - (a[2] + u * (b[2] - a[2]) + v * (c[2] - a[2]))
  return t >= 0 ? t : null
}

// A map's point in metres, to the millimetre.
const metres = (point) => mapPoint(point).map((c) => round(c, 1000))
const yawOfEntity = (keys) => (keys.angles ? parseVec(keys.angles)[1] : +(keys.angle ?? 0))

function boxOf(sides) {
  const points = brushPolygons(sides).flatMap((p) => p.points)
  return { min: [0, 1, 2].map((k) => Math.min(...points.map((p) => p[k]))), max: [0, 1, 2].map((k) => Math.max(...points.map((p) => p[k]))) }
}

const grow = (box, by) => ({ min: box.min.map((c) => c - by), max: box.max.map((c) => c + by) })
const overlaps = (a, b) => [0, 1, 2].every((k) => a.min[k] <= b.max[k] && b.min[k] <= a.max[k])
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]

function newell(points) {
  const n = [0, 0, 0]
  points.forEach((p, i) => {
    const q = points[(i + 1) % points.length]
    n[0] += (p[1] - q[1]) * (p[2] + q[2])
    n[1] += (p[2] - q[2]) * (p[0] + q[0])
    n[2] += (p[0] - q[0]) * (p[1] + q[1])
  })
  return n
}

const hex = (color) => `#${color.map((c) => Math.round(Math.min(1, Math.max(0, c)) * 255).toString(16).padStart(2, '0')).join('')}`

// Writes the map source: one object a line, each shape of a trigger on a line of its own, numbered in file order.
function writeSource(path, objects) {
  let number = 0
  const numbered = ({ kind, ...rest }) => ({ number: ++number, kind, ...rest })
  const entries = objects.map((object) => {
    if (!object.shapes) return `    ${JSON.stringify(numbered(object))}`
    const { shapes, ...head } = numbered(object)
    const inner = shapes.map((s) => `      ${JSON.stringify(numbered(s))}`).join(',\n')
    return `    ${JSON.stringify(head).slice(0, -1)},"shapes":[\n${inner}\n    ]}`
  })
  const header = '// Converted from CoD2 by cod2-server\'s tools/rawfrontexport.\n'
  const text = `${header}{\n  "$schema": "https://docs.rawfront.com/schemas/map-source.schema.json",\n  "next_number": ${number + 1},\n  "objects": [\n${entries.join(',\n')}\n  ]\n}\n`
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}

// Names each copy of a CoD2 name used more than once <name>_<n>, from 0 in file order. Raw Front would number them
// <name><n> itself, which clashes with CoD2's own names such as the teleports' tp and their targets tp1 and tp2. The
// spawns keep Raw Front's numbering.
function nameCopiesApart(objects) {
  const spawns = new Set(Object.values(SPAWNS))
  const all = objects.flatMap((object) => [object, ...(object.shapes ?? [])]).filter((o) => o.name && !spawns.has(o.name))
  const counts = Map.groupBy(all, (o) => o.name)
  for (const [name, copies] of counts) if (copies.length > 1) copies.forEach((o, n) => { o.name = `${name}_${n}` })
}

function count(objects) {
  const counts = {}
  for (const object of objects) {
    const key = object.kind === 'marker' ? object.name.replace(/\d+$/, '') : object.kind
    counts[key] = (counts[key] ?? 0) + 1
  }
  return counts
}
