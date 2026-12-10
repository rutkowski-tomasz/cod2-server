import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bodySkeleton } from './skeletons.js'

test('a hand with no wrist joint is its twist joint', () => {
  const joints = bodySkeleton(['j_elbow_le', 'j_wristtwist_le', 'j_elbow_ri', 'j_wrist_ri', 'j_wristtwist_ri'])
  assert.equal(joints.hand_l, 'j_wristtwist_le')
  assert.equal(joints.hand_r, 'j_wrist_ri')
})
