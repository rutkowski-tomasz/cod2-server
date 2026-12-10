import { test } from 'node:test'
import assert from 'node:assert/strict'
import { merge } from './surfaces.js'

test('a triangle faces as CoD2 culls it, by its winding, whichever way its normals point', () => {
  // Clockwise seen from -X in CoD's axes, so CoD2 draws its front toward -X, Raw Front's -Z; its normals point to +X.
  const surface = { positions: [0, 0, 0, 0, 1, 0, 0, 0, 1], normals: [1, 0, 0, 1, 0, 0, 1, 0, 0], uvs: [0, 0, 1, 0, 0, 1], indices: [0, 1, 2] }
  const { positions, normals, indices } = merge([surface])
  const [a, b, c] = indices.map((i) => positions.slice(i * 3, i * 3 + 3))
  const front = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
  assert.ok(front < 0, 'glTF\'s counterclockwise front faces -Z')
  assert.deepEqual(normals.slice(0, 3), [0, 0, 1])
})
