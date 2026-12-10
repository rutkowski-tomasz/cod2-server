// A CoD2 map's collision as map-source shapes and clip meshes: brushes by their contents and surfaces, patch
// triangles as they are.
import { planePolygons } from '../shared/planes.js'
import { dot } from '../mapview/math.js'
import { mapPoint, mapDirection } from './axes.js'
import { toMillimetre } from './numbers.js'

const CONTENTS = { solid: 0x1, glass: 0x10, missileClip: 0x80, clipShot: 0x2000, playerClip: 0x10000, mantle: 0x1000000 }
const STOPS = {
  players: CONTENTS.solid | CONTENTS.glass | CONTENTS.playerClip,
  shots: CONTENTS.solid | CONTENTS.glass | CONTENTS.clipShot,
  projectiles: CONTENTS.solid | CONTENTS.glass | CONTENTS.missileClip,
}
const SURFACE_LADDER = 0x8
// CoD2's surface types, in the order of the five bits at (flags >> 20), by Raw Front's names.
const SURFACES = ['default', 'bark', 'brick', 'carpet', 'cloth', 'concrete', 'dirt', 'flesh', 'foliage', 'glass', 'grass', 'gravel', 'ice', 'metal', 'mud', 'paper', 'plaster', 'rock', 'sand', 'snow', 'water', 'wood', 'asphalt']
// A brush that stops players is mantled over only within this many inches of a mantle_on or mantle_over brush.
const MANTLE_REACH = 2
const PATCH_TRIANGLES_PER_SHAPE = 256
// The fewest faces Raw Front takes in a shape.
const LEAST_FACES = 4

export const contentsOf = (sides) => sides.reduce((all, side) => all | side.contents, 0)
// What `contents` stops, of players, shots and projectiles, in that order.
export const stopsOf = (contents) => Object.keys(STOPS).filter((kind) => contents & STOPS[kind])

// The boxes of `brushes` with mantle contents, grown by the reach a brush near them is mantled over within.
export const mantleBoxes = (brushes) => brushes.filter((sides) => contentsOf(sides) & CONTENTS.mantle).map((sides) => grow(boxOf(sides), MANTLE_REACH))

// The shapes of a brush, `sides`, as its contents and surfaces say: what stops players, of tools/no_mantle but near
// one of `mantled` (from `mantleBoxes`) and of tools/ladder on a ladder's faces; and what stops shots or projectiles,
// of each face's surface. One shape of both where every face is of the surface default.
export function brushShapes(sides, mantled) {
  const stops = stopsOf(contentsOf(sides))
  const stopsPlayers = stops.includes('players')
  const stopping = stops.filter((kind) => kind !== 'players')
  if (!stops.length) return []
  const polygons = brushPolygons(sides)
  if (polygons.length < 4) return []
  const box = boxOf(sides)
  const isMantled = mantled.some((other) => overlaps(box, other))
  const surfaceOf = (side) => SURFACES[(side.surface >> 20) & 0x1f] ?? 'default'
  const clipOf = (side) => (surfaceOf(side) === 'default' ? 'tools/clip' : `tools/clip_${surfaceOf(side)}`)
  const shapes = []
  const plain = polygons.every((p) => surfaceOf(p.side) === 'default')
  if (stopsPlayers) {
    const playerMaterial = (side) => (side.surface & SURFACE_LADDER ? 'tools/ladder' : isMantled ? clipOf(side) : 'tools/no_mantle')
    const both = plain && stopping.length === 2
    shapes.push(shape(polygons, playerMaterial, both ? { solid: 'all' } : {}))
    if (both) return shapes
  }
  if (stopping.length) shapes.push(shape(polygons, clipOf, { solid: stopping }))
  return shapes
}

// The polygons of a brush's faces, each with its side, in CoD's axes.
export function brushPolygons(sides) {
  return planePolygons(sides.map((side) => ({ n: side.normal, d: side.dist, side }))).filter((p) => p.points.length >= 3)
}

// A shape of `polygons`, each a face of the material `materialOf(side)`, counterclockwise from outside; its
// position the middle of its corners, all to the millimetre.
export function shape(polygons, materialOf, extra) {
  const corners = []
  const cornerIndex = new Map()
  const faces = []
  const points = polygons.flatMap((p) => p.points.map(mapPoint))
  const middle = [0, 1, 2].map((k) => toMillimetre((Math.min(...points.map((p) => p[k])) + Math.max(...points.map((p) => p[k]))) / 2))
  for (const polygon of polygons) {
    const outward = mapDirection(polygon.normal ?? polygon.side.normal)
    let face = []
    for (const point of polygon.points) {
      const corner = mapPoint(point).map((c, k) => toMillimetre(c - middle[k]))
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

// Patch triangles as shapes of at most 256 triangles, split evenly, so none has fewer than the four faces and four
// corners Raw Front takes but where the map has fewer in all: two or three triangles then take their back faces too,
// which stop nothing more, as Raw Front's collision meets both sides of a face; one is first cut in two at the middle
// of its longest edge, for a fourth corner.
export function patchShapes(triangles) {
  const count = Math.ceil(triangles.length / PATCH_TRIANGLES_PER_SHAPE)
  const shapes = []
  for (let k = 0; k < count; k++) {
    const piece = triangles.slice(Math.floor((k * triangles.length) / count), Math.floor(((k + 1) * triangles.length) / count))
    const few = piece.length === 1 ? halves(piece[0]) : piece
    shapes.push(triangleShape(few.length < LEAST_FACES ? few.flatMap((points) => [points, [...points].reverse()]) : few))
  }
  return shapes
}

// A triangle cut in two at the middle of its longest edge.
function halves(points) {
  const edge = [0, 1, 2].reduce((longest, k) => (length(points, k) > length(points, longest) ? k : longest), 0)
  const [a, b, c] = [points[edge], points[(edge + 1) % 3], points[(edge + 2) % 3]]
  const middle = a.map((part, axis) => (part + b[axis]) / 2)
  return [[a, middle, c], [middle, b, c]]
}

const length = (points, k) => Math.hypot(...points[k].map((part, axis) => part - points[(k + 1) % 3][axis]))

// Patch triangles as one shape of tools/no_mantle stopping everything, as CoD2's patches stop all and are never
// mantled.
function triangleShape(triangles) {
  return shape(triangles.map((points) => ({ points, normal: newell(points) })), () => 'tools/no_mantle', { solid: 'all' })
}

// Clip meshes of a brush model's brushes into `gltf`, one a kind of `solid`, in its own axes.
export function clipMeshes(brushes, gltf) {
  const byStop = new Map()
  for (const sides of brushes) {
    const stops = stopsOf(contentsOf(sides))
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
  for (const [key, clip] of byStop) {
    const stops = key.split(',')
    const mesh = gltf.mesh('clip', [clip])
    if (mesh !== null) gltf.node({ name: `clip_${stops.join('_')}`, mesh, extras: stops.length === 3 ? undefined : { solid: stops } })
  }
}

function boxOf(sides) {
  const points = brushPolygons(sides).flatMap((p) => p.points)
  return { min: [0, 1, 2].map((k) => Math.min(...points.map((p) => p[k]))), max: [0, 1, 2].map((k) => Math.max(...points.map((p) => p[k]))) }
}

const grow = (box, by) => ({ min: box.min.map((c) => c - by), max: box.max.map((c) => c + by) })
const overlaps = (a, b) => [0, 1, 2].every((k) => a.min[k] <= b.max[k] && b.min[k] <= a.max[k])

// A polygon's normal by Newell's method, its length twice its area.
export function newell(points) {
  const n = [0, 0, 0]
  points.forEach((p, i) => {
    const q = points[(i + 1) % points.length]
    n[0] += (p[1] - q[1]) * (p[2] + q[2])
    n[1] += (p[2] - q[2]) * (p[0] + q[0])
    n[2] += (p[0] - q[0]) * (p[1] + q[1])
  })
  return n
}
