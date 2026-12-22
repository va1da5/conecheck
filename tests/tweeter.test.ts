import assert from 'node:assert/strict'
import test from 'node:test'
import { HEALTHY } from '../src/audio/simRig.ts'
import { examine, pair, status } from './helpers.ts'

test('dead tweeter', async () => {
  const { checks } = await examine(pair({ tweeterDb: -60 }))
  assert.equal(status(checks, 'tweeter'), 'fail')
  assert.match(checks.find((c) => c.id === 'tweeter')!.summary, /^Right/)
  assert.equal(status(checks, 'crackle'), 'pass')
  assert.equal(status(checks, 'link'), undefined)
})

test('worn tweeter is found by comparing sides', async () => {
  assert.equal(status((await examine(pair({ tweeterDb: -8 }))).checks, 'tweeter'), 'fail')
  assert.equal(status((await examine(pair({ tweeterDb: -5 }))).checks, 'tweeter'), 'warn')
})

test('dead tweeter on a single speaker', async () => {
  const { checks } = await examine({ left: { ...HEALTHY, tweeterDb: -40 }, right: HEALTHY }, 'portable')
  assert.equal(status(checks, 'tweeter'), 'fail')
})

test('Bluetooth call mode is not blamed on the tweeter', async () => {
  const { checks, verdict } = await examine(pair({}, { callMode: 7600 }), 'portable')
  assert.equal(status(checks, 'link'), 'unknown')
  assert.equal(status(checks, 'tweeter'), undefined)
  assert.notEqual(verdict.status, 'pass')
})
