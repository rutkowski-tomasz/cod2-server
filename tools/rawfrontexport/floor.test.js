import { test } from 'node:test'
import assert from 'node:assert/strict'
import { floorFinder } from './floor.js'

const SOLID = 0x1

test('a spawn drops onto the first floor under it, and stays where nothing is', () => {
  // A floor brush whose top is at z 8, from -100 to 100 inches across.
  const floor = [0, 1, 2].flatMap((k) => [-1, 1].map((sign) => {
    const normal = [0, 0, 0]
    normal[k] = sign
    return { normal, dist: k === 2 ? (sign > 0 ? 8 : 0) : 100, contents: SOLID }
  }))
  const find = floorFinder([floor], [[[200, 0, 30], [300, 0, 30], [200, 100, 30]]])
  assert.deepEqual(find([0, 0, 20]), [0, 0, 8])
  // Just inside the floor's top, as CoD2 places spawns, it still stands on it.
  assert.deepEqual(find([0, 0, 4]), [0, 0, 8])
  assert.deepEqual(find([210, 10, 40]), [210, 10, 30])
  assert.deepEqual(find([500, 0, 20]), [500, 0, 20])
})
