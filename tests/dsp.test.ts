import assert from 'node:assert/strict'
import test from 'node:test'
import { analyseSweep, bandLevel, locate } from '../src/dsp/analysis.ts'
import { convolve, fft } from '../src/dsp/fft.ts'
import { sweepSpec, sweepStimulus } from '../src/dsp/signals.ts'

test('fft round trip', () => {
  const re = Float64Array.from({ length: 64 }, (_, i) => Math.sin(i) + i / 10)
  const im = new Float64Array(64)
  const copy = re.slice()
  fft(re, im)
  fft(re, im, true)
  copy.forEach((v, i) => assert.ok(Math.abs(v - re[i]) < 1e-9))
})

test('convolution and correlation', () => {
  assert.deepEqual([...convolve([1, 2, 3], [1, 1])].slice(0, 4).map(Math.round), [1, 3, 5, 3])
  const c = convolve([0, 0, 1, 2, 0], [1, 2], true)
  assert.equal(c.indexOf(Math.max(...c)), 2)
})

test('finds the delay exactly', () => {
  const stim = sweepStimulus(sweepSpec(40, 48000), 48000, 'L')
  const rec = new Float32Array(stim.l.length)
  rec.set(stim.l.subarray(0, rec.length - 12345), 12345)
  assert.equal(locate(rec, stim).delay, 12345)
})

test('sweep reads a known gain and known distortion', () => {
  const sr = 48000
  const spec = sweepSpec(40, sr)
  const stim = sweepStimulus(spec, sr, 'L')
  // y = x/2 + k x^2 gives second harmonic k A^2 / 2 against a fundamental of A / 2.
  const k = 0.1 / 0.35
  const rec = stim.l.map((v) => 0.5 * v + k * v * v)
  const { curve, thd } = analyseSweep(rec, stim, spec, 0, null)
  assert.ok(Math.abs(bandLevel(curve, 100, 10000) + 6.02) < 0.3, `gain ${bandLevel(curve, 100, 10000)}`)
  const at1k = thd.find((p) => p.f > 900)!
  assert.ok(Math.abs(at1k.pct - 10) < 1, `thd ${at1k.pct}`)
})
