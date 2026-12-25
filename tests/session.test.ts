import assert from 'node:assert/strict'
import test from 'node:test'
import { SimRig } from '../src/audio/simRig.ts'
import { judgeCentre, judgeLevel } from '../src/engine/calibration.ts'
import type { Reading } from '../src/engine/calibration.ts'
import { PROFILES } from '../src/engine/profiles.ts'
import { Session, buildSteps } from '../src/engine/runner.ts'
import { evaluate, overall } from '../src/engine/verdict.ts'
import { examine, pair, status } from './helpers.ts'

const make = (right = {}) => new Session(new SimRig(pair(right), { speed: Infinity }), PROFILES.bookshelf)
const step = (id: string) => buildSteps(PROFILES.bookshelf).find((s) => s.id === id)!
const at = (levelDb: number): Reading => ({ levelDb, roomDb: -70, peak: 0.2 })

const oneSide = async () => {
  const session = make()
  await session.run(step('right-sweep'))
  return session
}

test('one test alone gives a result, and the rest are listed as not run', async () => {
  const session = make({ tweeterDb: -60 })
  await session.run(step('right-sweep'))
  const checks = evaluate(session.data, session.profile, 'cable')
  assert.equal(status(checks, 'tweeter'), 'fail')
  assert.doesNotMatch(evaluate((await oneSide()).data, session.profile, 'cable').find((c) => c.id === 'tweeter')!.summary, /both sides/)
  assert.match(checks.find((c) => c.id === 'not-run-core')!.summary, /Left: .*frequency sweep/)
})

test('a report with one side untested never says no faults found', async () => {
  const session = make()
  for (const s of buildSteps(session.profile)) if (s.position !== 'right') await session.run(s)
  assert.equal(overall(evaluate(session.data, session.profile, 'cable')).status, 'unknown')
})

test('repeating one test replaces only that result', async () => {
  const { data } = await examine(pair({}))
  const session = make()
  session.data = data
  session.markUnheard(step('left-sweep'))
  const tones = session.data.sides.left!.tones
  assert.equal(session.data.sides.left!.sweep, undefined)
  assert.equal(status(evaluate(session.data, session.profile, 'cable'), 'sound'), 'fail')
  await session.run(step('left-sweep'))
  assert.equal(session.data.sides.left!.tones, tones)
  assert.deepEqual(evaluate(session.data, session.profile, 'cable').filter((c) => c.status !== 'pass'), [])
})

test('the second speaker is matched to the first, and a real gap is reported', () => {
  const s = make()
  assert.equal(s.calibrate('left', at(-30), null).targetDb, null)
  assert.equal(s.calibrate('left', at(-26), null).targetDb, null, 'the first speaker can still be set again')
  const right = s.calibrate('right', at(-32), null)
  assert.equal(right.targetDb, -26)
  assert.match(judgeLevel(right, 'right').text, /6 dB quieter/)
  assert.equal(judgeLevel(right, 'right', -6).state, 'good')
  assert.match(evaluate(s.data, s.profile, 'cable').find((c) => c.id === 'balance')!.summary, /right speaker is 6 dB quieter/)
  assert.equal(s.target('left'), -26)
  s.resetLevels()
  assert.equal(s.target('right'), null)
  assert.equal(status(evaluate(s.data, s.profile, 'cable'), 'balance'), undefined)
})

test('a level lost in room noise is not used as the one to match', () => {
  const s = make()
  s.calibrate('left', at(-66), null)
  assert.equal(s.calibrate('right', at(-30), null).targetDb, null)
  assert.equal(s.target('left'), -30)
})

test('centre check allows for a speaker that is quieter anyway', () => {
  const c = { ...at(-30), offCentreDb: 6 }
  assert.match(judgeCentre(c).text, /left speaker .* to the right/)
  assert.equal(judgeCentre(c, 6).state, 'good')
})
