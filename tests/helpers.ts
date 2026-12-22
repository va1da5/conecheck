import assert from 'node:assert/strict'
import { HEALTHY, SimRig } from '../src/audio/simRig.ts'
import type { SimSetup, SimSpeaker } from '../src/audio/simRig.ts'
import { PROFILES } from '../src/engine/profiles.ts'
import type { SpeakerKind } from '../src/engine/profiles.ts'
import { Session, buildSteps } from '../src/engine/runner.ts'
import { evaluate, overall } from '../src/engine/verdict.ts'
import type { Check } from '../src/engine/verdict.ts'

export async function examine(setup: SimSetup, kind: SpeakerKind = 'bookshelf', sampleRate = 48000) {
  const rig = new SimRig(setup, { sampleRate, speed: Infinity })
  const session = new Session(rig, PROFILES[kind])
  for (const step of buildSteps(PROFILES[kind])) await session.run(step)
  const checks = evaluate(session.data, PROFILES[kind], 'cable')
  if (process.env.DUMP) {
    console.log(checks.map((c) => `${c.status} ${c.id}: ${c.summary}`).join('\n'))
    for (const [s, r] of Object.entries(session.data.sides)) console.log(s, r.idle, r.tones, r.level)
    console.log(session.data.channels, session.data.polarity, session.data.music)
  }
  return { checks, verdict: overall(checks), data: session.data }
}

export const pair = (right: Partial<SimSpeaker>, extra: Partial<SimSetup> = {}): SimSetup => ({ left: HEALTHY, right: { ...HEALTHY, ...right }, ...extra })
export const status = (checks: Check[], id: string) => checks.find((c) => c.id === id)?.status
export const only = (checks: Check[], ...ids: string[]) =>
  assert.deepEqual(checks.filter((c) => c.status !== 'pass' && !ids.includes(c.id)).map((c) => `${c.id}: ${c.summary}`), [])
