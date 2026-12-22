import assert from 'node:assert/strict'
import test from 'node:test'
import { examine, only, pair, status } from './helpers.ts'

test('random crackling', async () => {
  const { checks } = await examine(pair({ crackle: 6 }))
  assert.equal(status(checks, 'crackle'), 'fail')
  only(checks, 'crackle', 'music')
})

test('rubbing voice coil is told apart from crackling', async () => {
  const { checks } = await examine(pair({ rubBelow: 110 }))
  assert.equal(status(checks, 'buzz'), 'fail')
  assert.equal(status(checks, 'crackle'), 'pass')
})

test('distorting driver', async () => {
  const { checks } = await examine(pair({ distortion: 6 }))
  assert.equal(status(checks, 'distortion'), 'fail')
})
