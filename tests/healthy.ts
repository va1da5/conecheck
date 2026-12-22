import assert from 'node:assert/strict'
import test from 'node:test'
import type { SpeakerKind } from '../src/engine/profiles.ts'
import { examine, only, pair } from './helpers.ts'

export function healthy(kind: SpeakerKind) {
  for (const sr of [44100, 48000]) {
    test(`healthy ${kind} passes at ${sr} Hz`, async () => {
      const { checks, verdict } = await examine(pair({}), kind, sr)
      only(checks)
      assert.equal(verdict.status, 'pass')
    })
  }
}
