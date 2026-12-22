import assert from 'node:assert/strict'
import test from 'node:test'
import { SimRig } from '../src/audio/simRig.ts'
import { PROFILES } from '../src/engine/profiles.ts'
import { Session, buildSteps } from '../src/engine/runner.ts'
import { evaluate, overall } from '../src/engine/verdict.ts'
import { examine, pair, status } from './helpers.ts'

test('healthy speakers pass in a noisy room and with slow Bluetooth', async () => {
  const { checks } = await examine(pair({}, { roomDb: -48, latency: 0.6 }))
  assert.deepEqual(checks.filter((c) => c.status === 'fail' || c.status === 'warn'), [])
})

test('mains hum', async () => {
  const { checks } = await examine(pair({ humDb: -42 }))
  assert.equal(status(checks, 'idle'), 'warn')
})

test('wiring: reversed phase, swapped sides, mono', async () => {
  assert.equal(status((await examine(pair({}, { reversed: true }))).checks, 'polarity'), 'warn')
  assert.match((await examine(pair({}, { swapped: true }))).checks.find((c) => c.id === 'channels')!.summary, /swapped/)
  assert.match((await examine(pair({}, { mono: true }))).checks.find((c) => c.id === 'channels')!.summary, /mono/)
})

test('a silent speaker is reported as not heard', async () => {
  const rig = new SimRig(pair({}), { speed: Infinity })
  rig.record = (stim) => Float32Array.from(stim.l, () => (Math.random() - 0.5) * 0.002)
  const session = new Session(rig, PROFILES.portable)
  for (const step of buildSteps(PROFILES.portable)) await session.run(step)
  const checks = evaluate(session.data, PROFILES.portable, 'cable')
  assert.equal(status(checks, 'sound'), 'fail')
  assert.equal(overall(checks).status, 'fail')
})

test('one noise during a test is not called crackling', async () => {
  const rig = new SimRig(pair({}), { speed: Infinity })
  const record = rig.record.bind(rig)
  let runs = 0
  rig.record = (stim, pos) => {
    const out = record(stim, pos)
    if (++runs === 3) for (let k = 0; k < 12; k++) for (let i = 0; i < 60; i++) out[200000 + k * 9000 + i] += Math.random() - 0.5
    return out
  }
  const session = new Session(rig, PROFILES.portable)
  for (const step of buildSteps(PROFILES.portable)) await session.run(step)
  assert.equal(runs, 6, 'the tone test should have been repeated')
  assert.equal(status(evaluate(session.data, PROFILES.portable, 'cable'), 'crackle'), 'pass')
})
