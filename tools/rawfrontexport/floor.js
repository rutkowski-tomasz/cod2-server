// Where a CoD2 spawn stands: dropped onto the floor under it, as the game's placeSpawnpoint does.
import { dot } from '../mapview/math.js'
import { contentsOf, stopsOf } from './collision.js'

// A spawn is dropped onto the floor from this many inches above its origin, down to this far below, as
// placeSpawnpoint does.
const DROP_FROM = 16
const DROP_TO = 1024

// Gives `floor(origin)`: the point below `origin` where a player stands, on the first brush of `brushes` that stops
// players or of the patch `triangles` under it, else `origin`; all in CoD's axes and inches.
export function floorFinder(brushes, triangles) {
  const solid = brushes.filter((sides) => stopsOf(contentsOf(sides)).includes('players'))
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
    if (Math.abs(along) < 1e-9) {
      if (gap < 0) return null
      continue
    }
    const t = gap / along
    if (along < 0) enter = Math.max(enter, t)
    else leave = Math.min(leave, t)
  }
  return enter >= 0 && enter <= leave ? enter : null
}

// How far down from `start` a ray meets the triangle a, b, c, or null.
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
