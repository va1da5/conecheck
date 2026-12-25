import assert from 'node:assert/strict'
import test from 'node:test'
import { SimRig } from '../src/audio/simRig.ts'
import type { SimSetup } from '../src/audio/simRig.ts'
import type { Position } from '../src/audio/rig.ts'
import { CueListener } from '../src/dsp/cues.ts'
import { PROFILES } from '../src/engine/profiles.ts'
import { Session, buildGroups, buildSteps, checkStep, cuedStimulus, stepForCode } from '../src/engine/runner.ts'
import type { Step } from '../src/engine/runner.ts'
import { evaluate } from '../src/engine/verdict.ts'
import type { Check } from '../src/engine/verdict.ts'
import { examine, pair, status } from './helpers.ts'

const SR = 48000
const profile = PROFILES.bookshelf

/** What the recording phone hears while the player phone sounds these steps. */
function hear(setup: SimSetup, steps: Step[], position: Position): Float32Array {
  const rig = new SimRig(setup, { sampleRate: SR })
  const parts = steps.map((s) => rig.record(cuedStimulus(s, profile, SR), position))
  const out = new Float32Array(parts.reduce((a, p) => a + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

function follow(session: Session, rec: Float32Array) {
  const ended: string[] = []
  const cut: string[] = []
  const listener = new CueListener(SR, (code) => {
    const hit = stepForCode(code)
    return hit && hit.profile === profile ? cuedStimulus(hit.step, profile, SR) : null
  }, {
    onStart() {},
    onProgress() {},
    onEnd(code, part, stim, complete) {
      const { step } = stepForCode(code)!
      if (!complete) cut.push(step.id)
      else {
        ended.push(step.id)
        session.take(step, part, stim, 0.1)
      }
    },
  })
  for (let i = 0; i < rec.length; i += 2048) listener.push(rec.slice(i, i + 2048))
  return { ended, cut }
}

const newSession = () => new Session(new SimRig(pair({}), { sampleRate: SR, speed: Infinity }), profile)

test('every step has its own code', () => {
  for (const p of Object.values(PROFILES)) {
    for (const g of buildGroups(p)) {
      for (const s of [checkStep(g.position), ...g.steps]) assert.ok(cuedStimulus(s, p, 8000).endAt > 0)
    }
  }
  const seen = Array.from({ length: 64 }, (_, i) => stepForCode(i)).filter((x) => x !== null).map((x) => x.profile.id + x.step.id)
  assert.equal(new Set(seen).size, seen.length)
  assert.equal(seen.length, 2 * 14 + 2 * 6)
})

for (const [name, extra] of [['quiet room', {}], ['noisy room, reversed wiring', { roomDb: -48, reversed: true }]] as const) {
  test(`the recorder follows a full playlist: ${name}`, async () => {
    const session = newSession()
    for (const { position, steps } of buildGroups(profile)) {
      const all = [checkStep(position), ...steps]
      const { ended, cut } = follow(session, hear(pair({}, extra), all, position))
      assert.deepEqual(ended, all.map((s) => s.id))
      assert.deepEqual(cut, [])
    }
    const findings = (checks: Check[]) => checks.filter((c) => c.status !== 'pass').map((c) => c.id).sort()
    const onePhone = await examine(pair({}, extra))
    assert.deepEqual(findings(evaluate(session.data, profile, 'cable')), findings(onePhone.checks))
  })
}

test('cues survive a dead tweeter', () => {
  const steps = buildGroups(profile)[1].steps
  assert.equal(follow(newSession(), hear(pair({ tweeterDb: -60 }), steps, 'right')).ended.length, steps.length)
})

test('playback stopped early is reported, and the next sound is still caught', () => {
  const [sweep] = buildSteps(profile).filter((s) => s.id === 'left-sweep')
  const whole = hear(pair({}), [sweep], 'left')
  const rec = new Float32Array(3 * SR + whole.length + SR)
  rec.set(whole.subarray(0, 3 * SR))
  rec.set(whole, 3 * SR)
  assert.deepEqual(follow(newSession(), rec), { ended: ['left-sweep'], cut: ['left-sweep'] })
})

test('ordinary sounds do not trigger a test', () => {
  const rig = new SimRig(pair({}), { sampleRate: SR })
  const steps = buildSteps(profile).filter((s) => ['left-sweep', 'left-tones', 'center-music'].includes(s.id))
  const session = newSession()
  for (const s of steps) {
    const { l, r, bodyAt, bodyLength } = cuedStimulus(s, profile, SR)
    const body = { l: l.slice(bodyAt, bodyAt + bodyLength), r: r.slice(bodyAt, bodyAt + bodyLength), sr: SR, markerAt: 0, bodyAt: 0, bodyLength }
    assert.deepEqual(follow(session, rig.record(body, 'left')), { ended: [], cut: [] })
  }
})

test('a crackle heard once waits for a second recording', () => {
  const session = newSession()
  const [tones] = buildSteps(profile).filter((s) => s.id === 'left-tones')
  const bad = { left: { ...pair({}).left, crackle: 6 }, right: pair({}).right }
  follow(session, hear(bad, [tones], 'left'))
  assert.equal(session.state(tones.id), 'confirm')
  follow(session, hear(pair({}), [tones], 'left'))
  assert.equal(session.state(tones.id), 'done')
  assert.equal(status(evaluate(session.data, profile, 'cable'), 'crackle'), 'pass')
})
