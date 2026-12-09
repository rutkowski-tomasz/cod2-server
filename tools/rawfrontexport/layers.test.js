import { test } from 'node:test'
import assert from 'node:assert/strict'
import { layerFinder, lift } from './layers.js'

// A brush model of one wall in the plane x = 0, facing +X, 200 inches across, and the vertices of quads on its plane.
const vertices = []
const quad = (x, [y0, z0], [y1, z1], alpha = 255) => {
  const at = vertices.length
  for (const [y, z] of [[y0, z0], [y1, z0], [y1, z1], [y0, z1]]) vertices.push({ position: [x, y, z], color: [255, 255, 255, alpha] })
  return [[at, at + 1, at + 2], [at, at + 2, at + 3]]
}
const wall = { material: 'wall', triangles: quad(0, [-100, -100], [100, 100]) }
const model = { soups: [wall] }
const layerOf = layerFinder((v) => vertices[v], (material) => material === 'wall')
const blend = (triangles) => [{ material: 'blend', triangles }]

test('a sign painted on a wall is lifted off it, and dropped when it fades by vertex alpha', () => {
  assert.equal(layerOf(blend(quad(0, [-10, -10], [10, 10])), model), 'lifted')
  assert.equal(layerOf(blend(quad(0, [-10, -10], [10, 10], 200)), model), 'dropped')
})

test('glass flush in its frame and a surface off the wall are not layers', () => {
  assert.equal(layerOf(blend(quad(0, [100, -10], [120, 10])), model), 'apart')
  assert.equal(layerOf(blend(quad(1, [-10, -10], [10, 10])), model), 'apart')
})

test('a lifted surface moves along its normals', () => {
  assert.deepEqual(lift({ positions: [1, 2, 3], normals: [0, 1, 0] }, 0.002).positions, [1, 2.002, 3])
})
