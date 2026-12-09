// CoD2's triggers as Raw Front's: their shapes from their brushes, bounds or radius, their keys their own.
import { brushPolygons, shape } from './collision.js'

const TRIGGERS = { trigger_use: 'use', trigger_use_touch: 'use', trigger_damage: 'damage', trigger_lookat: 'look' }
// A trigger's game keys, which a CoD2 key of the same name is kept beside as cod2_<key>.
const TRIGGER_KEYS = ['name', 'trigger', 'detect', 'activation_seconds', 'is_look_required', 'causes', 'items', 'is_heard_by_client', 'exists', 'label', 'shapes', 'keys']
const RADIUS_SIDES = 16

// The trigger of `entity`: its brush model's brushes, its bounds for one compiled with none, or trigger_radius's
// cylinder, as shapes; null for one with no shape.
export function triggerOf(entity) {
  const { classname, keys, origin, brushModel } = entity
  const shapes = classname === 'trigger_radius' ? radiusShapes(keys, origin) : brushModel ? modelShapes(brushModel, origin) : []
  if (!shapes.length) return null
  const own = {}
  for (const [key, value] of Object.entries(keys)) {
    if (key === 'model' || key === 'origin') continue
    const named = TRIGGER_KEYS.includes(key) ? `cod2_${key}` : key
    own[named] = value !== '' && Number.isFinite(+value) ? +value : value
  }
  return { kind: 'trigger', name: keys.targetname ?? `trigger_${entity.index}`, trigger: TRIGGERS[classname] ?? 'touch', keys: own, shapes }
}

function modelShapes(model, origin) {
  const moved = (polygons) => polygons.map((p) => ({ ...p, points: p.points.map((q) => q.map((c, k) => c + origin[k])) }))
  if (model.brushes.length) return model.brushes.map((sides) => shape(moved(brushPolygons(sides)), null, {}))
  // A trigger compiled with no brush of its own keeps its bounds.
  const { min, max } = model.bounds
  const sides = [0, 1, 2].flatMap((k) => [-1, 1].map((sign) => {
    const normal = [0, 0, 0]
    normal[k] = sign
    return { normal, dist: sign > 0 ? max[k] : -min[k] }
  }))
  return [shape(moved(brushPolygons(sides)), null, {})]
}

// trigger_radius's cylinder: its radius about its origin, rising its height.
function radiusShapes(keys, origin) {
  const radius = +(keys.radius ?? 0)
  const height = +(keys.height ?? 0)
  if (!radius || !height) return []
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
  return [shape(polygons, null, {})]
}
