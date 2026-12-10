import { test } from 'node:test'
import assert from 'node:assert/strict'
import { brushShapes, mantleBoxes, patchShapes } from './collision.js'

const SOLID = 0x1
const PLAYER_CLIP = 0x10000
const MANTLE = 0x1000000
const METAL = 13 << 20

// A box brush from `min` to `max` in inches, each side of `contents` and `surface`.
const box = (min, max, contents, surface = 0) => [0, 1, 2].flatMap((k) => [-1, 1].map((sign) => {
  const normal = [0, 0, 0]
  normal[k] = sign
  return { normal, dist: sign > 0 ? max[k] : -min[k], contents, surface }
}))

test('a solid brush of the default surface is one shape stopping all, never mantled', () => {
  const shapes = brushShapes(box([0, 0, 0], [40, 40, 40], SOLID), [])
  assert.equal(shapes.length, 1)
  assert.equal(shapes[0].material, 'tools/no_mantle')
  assert.equal(shapes[0].solid, 'all')
  assert.equal(shapes[0].faces.length, 6)
  // 40 inches across, about its middle, Y up.
  assert.deepEqual(shapes[0].position, [0.508, 0.508, -0.508])
  assert.ok(shapes[0].corners.every((corner) => corner.every((c) => Math.abs(c) === 0.508)))
})

test('a metal brush near a mantle brush is mantled over, and stops shots as metal', () => {
  const mantled = mantleBoxes([box([0, 0, 40], [40, 40, 41], MANTLE)])
  const shapes = brushShapes(box([0, 0, 0], [40, 40, 40], SOLID, METAL), mantled)
  assert.deepEqual(shapes.map((s) => [s.material, s.solid]), [['tools/clip_metal', undefined], ['tools/clip_metal', ['shots', 'projectiles']]])
})

test('a player clip stops players alone', () => {
  const shapes = brushShapes(box([0, 0, 0], [40, 40, 40], PLAYER_CLIP), [])
  assert.deepEqual(shapes.map((s) => [s.material, s.solid]), [['tools/no_mantle', undefined]])
})

// A patch of `count` triangles in inches, each its own, side by side.
const patch = (count) => Array.from({ length: count }, (_, i) => [[i * 10, 0, 0], [i * 10 + 10, 0, 0], [i * 10, 10, 0]])

test('a patch of two triangles is one shape of four faces, each triangle both ways', () => {
  const shapes = patchShapes(patch(2))
  assert.equal(shapes.length, 1)
  assert.equal(shapes[0].faces.length, 4)
  assert.deepEqual(shapes[0].faces[1].corners, [...shapes[0].faces[0].corners].reverse())
  assert.equal(shapes[0].material, 'tools/no_mantle')
  assert.equal(shapes[0].solid, 'all')
})

test('a patch of one triangle is cut in two at its longest edge, each half both ways: four faces, four corners', () => {
  const [shape] = patchShapes(patch(1))
  assert.equal(shape.faces.length, 4)
  assert.equal(shape.corners.length, 4)
})

test('patch triangles split evenly, 256 at most a shape, none under four', () => {
  assert.deepEqual(patchShapes(patch(258)).map((shape) => shape.faces.length), [129, 129])
  assert.deepEqual(patchShapes(patch(256)).map((shape) => shape.faces.length), [256])
  assert.deepEqual(patchShapes([]), [])
})
