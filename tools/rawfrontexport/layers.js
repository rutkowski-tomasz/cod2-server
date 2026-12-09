// CoD2's blend layers: blend surfaces lying on another surface of their model, as a sign painted on a wall or dirt
// faded over a floor.
import { cross, dot, normalize, sub } from '../mapview/math.js'
import { newell } from './collision.js'

// A blend surface within this many inches of the plane of a surface it lies on is in that plane.
const LAYER_GAP = 0.05

// Gives `layerOf(soups, model)` for blend `soups` of the brush model `model`: 'dropped' when most of their
// triangles lie on a surface of `model` that `hides(material)` says hides what is behind it, and a vertex fades by
// its alpha, which glTF cannot draw; 'lifted' when they lie on one but none fades, to be drawn just off it; else
// 'apart'. `vertex(v)` gives a vertex's position and colour, both CoD's.
export function layerFinder(vertex, hides) {
  const byModel = new Map()
  const trianglesOf = (soups) => soups.flatMap((soup) => soup.triangles.map((triangle) => triangle.map((v) => vertex(v).position)))
  const planesOf = (model) => {
    if (!byModel.has(model)) {
      const hiding = model.soups.filter((soup) => hides(soup.material))
      byModel.set(model, Map.groupBy(trianglesOf(hiding).map(planeOf), (plane) => Math.round(plane.distance)))
    }
    return byModel.get(model)
  }
  return (soups, model) => {
    const byDistance = planesOf(model)
    const liesOnOne = (plane) => {
      const middle = [0, 1, 2].map((k) => (plane.points[0][k] + plane.points[1][k] + plane.points[2][k]) / 3)
      return [-1, 0, 1].some((step) => (byDistance.get(Math.round(plane.distance) + step) ?? []).some((other) =>
        dot(plane.normal, other.normal) > 0.99 && Math.abs(plane.distance - other.distance) < LAYER_GAP && isInside(middle, other)))
    }
    const triangles = trianglesOf(soups)
    if (triangles.filter((triangle) => liesOnOne(planeOf(triangle))).length * 2 <= triangles.length) return 'apart'
    const fades = soups.some((soup) => soup.triangles.flat().some((v) => vertex(v).color[3] < 255))
    return fades ? 'dropped' : 'lifted'
  }
}

// `geometry`'s positions moved `metres` along its normals, as a surface lifted off the one it lies on.
export function lift(geometry, metres) {
  return { ...geometry, positions: geometry.positions.map((c, i) => c + geometry.normals[i] * metres) }
}

function planeOf(points) {
  const normal = normalize(newell(points))
  return { normal, distance: dot(normal, points[0]), points }
}

// Whether `point`, seen along the triangle's normal, is inside the triangle `{ normal, points }`.
function isInside(point, { normal, points: [a, b, c] }) {
  const edge = (from, to) => dot(cross(sub(to, from), sub(point, from)), normal)
  return edge(a, b) >= 0 && edge(b, c) >= 0 && edge(c, a) >= 0
}
