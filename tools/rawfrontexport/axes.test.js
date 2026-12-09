import { test } from 'node:test'
import assert from 'node:assert/strict'
import { modelAngles } from './axes.js'

test('a model turned by CoD2 angles keeps its turn in Raw Front', () => {
  assert.deepEqual(modelAngles([0, 0, 0]), { yaw: 90, pitch: 0, roll: 0 })
  assert.deepEqual(modelAngles([0, 90, 0]), { yaw: 180, pitch: 0, roll: 0 })
  // CoD2's pitch 30 tips a model's front down; Raw Front's positive pitch lifts it.
  assert.deepEqual(modelAngles([30, 0, 0]), { yaw: 90, pitch: -30, roll: 0 })
  assert.deepEqual(modelAngles([0, 0, 20]), { yaw: 90, pitch: 0, roll: 20 })
})
