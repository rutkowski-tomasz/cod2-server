// CoD's axes and inches to Raw Front's axes and metres. CoD is Z-up with models facing +X; Raw Front is Y-up with
// models facing +Z, and both are right-handed.
import { anglesToMatrix } from '../mapview/math.js'

export const METRES_PER_INCH = 0.0254

// A map's point (x, y, z) in inches as (x, z, -y) in metres.
export const mapPoint = ([x, y, z]) => [x * METRES_PER_INCH, z * METRES_PER_INCH, -y * METRES_PER_INCH]
export const mapDirection = ([x, y, z]) => [x, z, -y]
// A model's point (x, y, z) in inches as (y, z, x) in metres.
export const modelPoint = ([x, y, z]) => [y * METRES_PER_INCH, z * METRES_PER_INCH, x * METRES_PER_INCH]
export const modelDirection = ([x, y, z]) => [y, z, x]

// Raw Front's yaw of a CoD yaw, in degrees, from -180 to 180: CoD's 0 faces +X, Raw Front's +Z.
export const yawOf = (codYaw) => wrap(codYaw + 90)

// The yaw, pitch and roll in degrees a map source turns a model by, for a CoD model placed at CoD `angles`: the turn
// of the model's axes into the map's, as `rotation` in Raw Front's map_source takes them (yaw about +Y, then pitch,
// positive lifting the front, then roll about the front), rounded to a thousandth.
export function modelAngles(angles) {
  const turn = anglesToMatrix(angles)
  // The map's axes of CoD's (x, y, z), applied after CoD's turn, applied after the model's axes back to CoD's.
  const column = (k) => mapDirection([turn[0][k], turn[1][k], turn[2][k]])
  const [codX, codY, codZ] = [column(0), column(1), column(2)]
  // A Raw Front model's +X is CoD's +Y, its +Y CoD's +Z and its +Z CoD's +X.
  const r = [0, 1, 2].map((row) => [codY[row], codZ[row], codX[row]])
  const pitch = Math.asin(Math.max(-1, Math.min(1, -r[1][2])))
  const yaw = Math.atan2(r[0][2], r[2][2])
  const roll = Math.atan2(r[1][0], r[1][1])
  const degrees = (radians) => round(wrap(radians * 180 / Math.PI), 1000)
  return { yaw: degrees(yaw), pitch: degrees(-pitch), roll: degrees(roll) }
}

export const round = (value, per) => Math.round(value * per) / per || 0

function wrap(degrees) {
  const wrapped = ((degrees + 180) % 360 + 360) % 360 - 180
  return wrapped === -180 ? 180 : wrapped
}
