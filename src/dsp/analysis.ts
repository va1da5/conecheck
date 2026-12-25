import { convolve, fft, nextPow2, welch } from './fft.ts'
import { butter } from './filters.ts'
import {
  CHANNEL_SLOT, LEVEL_SLOT, LEVEL_STEPS_DB, POLARITY_SLOT, TONE_SECONDS, TONE_SLOT,
  markerChirp, musicBody, sweepBody,
} from './signals.ts'
import type { Stimulus, SweepSpec } from './signals.ts'
import { db, dbPow, mean, median, rms, toneAmp } from './util.ts'

type Samples = Float32Array

// ---------- alignment ----------

export interface Alignment {
  /** Delay in samples between the played and the recorded sound. */
  delay: number
  /** Correlation peak over its background; below about 9 the chirp was not heard. */
  confidence: number
}

export const HEARD = 9

export function locate(rec: Samples, stim: Stimulus, maxDelay = Infinity): Alignment {
  const chirp = markerChirp(stim.sr)
  const end = Math.min(rec.length, stim.markerAt + chirp.length + maxDelay * stim.sr)
  const c = convolve(rec.subarray(0, end), chirp, true)
  const lags = Math.max(1, Math.floor(end - chirp.length))
  let best = 0
  const mags = new Float64Array(Math.ceil(lags / 7))
  for (let i = 0; i < lags; i++) {
    const v = Math.abs(c[i])
    if (i % 7 === 0) mags[i / 7] = v
    if (v > Math.abs(c[best])) best = i
  }
  return { delay: best - stim.markerAt, confidence: Math.abs(c[best]) / (1.48 * median(mags) + 1e-9) }
}

// ---------- plain level ----------

/** One step of the level meter's rumble filter, shared with the live meter. */
export const rumbleFactor = (sr: number) => 1 - (2 * Math.PI * 150) / sr

/** Level in dBFS with low rumble removed, the same reading the live meter gives. */
export function meterLevel(rec: Samples, sr: number): number {
  const k = rumbleFactor(sr)
  let x = 0
  let y = 0
  let pow = 0
  for (const v of rec) {
    y = k * (y + v - x)
    x = v
    pow += y * y
  }
  return dbPow(pow / Math.max(1, rec.length))
}

// ---------- idle noise ----------

export interface IdleResult {
  /** Mains hum level (harmonics of 50/60 Hz) in dBFS, and how far it stands above nearby noise. */
  humDb: number
  humAboveDb: number
  mains: 50 | 60
  hissDb: number
  rmsDb: number
}

export function analyseIdle(rec: Samples, sr: number): IdleResult {
  // The first moments can hold the tap on the start button.
  const x = rec.subarray(Math.floor(sr * 0.8))
  const size = 32768
  const p = welch(x, size)
  const hz = sr / size
  const near = (f: number, half: number) => {
    let s = 0
    for (let k = Math.round(f / hz) - half; k <= Math.round(f / hz) + half; k++) s += p[k]
    return s
  }
  const score = (mains: 50 | 60) => {
    let tone = 0
    const above: number[] = []
    for (let h = 2; h <= 10; h++) {
      const f = mains * h
      const line = near(f, 2)
      const k = Math.round(f / hz)
      const side = median([...p.subarray(k - 12, k - 4), ...p.subarray(k + 5, k + 13)]) * 5
      above.push(dbPow(line) - dbPow(side))
      if (line > side * 4) tone += line - side
    }
    above.sort((a, b) => b - a)
    return { mains, humDb: dbPow((tone * 2) / size), humAboveDb: mean(above.slice(0, 3)) }
  }
  const [a, b] = [score(50), score(60)]
  const hum = a.humAboveDb >= b.humAboveDb ? a : b
  return { ...hum, hissDb: db(rms(butter(x, 'high', 3000, sr, 4), sr * 0.05)), rmsDb: db(rms(x)) }
}

// ---------- sweep: frequency response and harmonic distortion ----------

export interface CurvePoint {
  f: number
  /** Response in dB, relative to what was played. */
  db: number
  snr: number
}

export interface ThdPoint {
  f: number
  pct: number
  /** False when room noise is too close to the harmonics to trust the number. */
  reliable: boolean
}

export interface SweepResult {
  curve: CurvePoint[]
  thd: ThdPoint[]
}

export function logGrid(lo: number, hi: number, perOctave: number): number[] {
  const out: number[] = []
  for (let k = 0; ; k++) {
    const f = lo * 2 ** (k / perOctave)
    if (f > hi) return out
    out.push(f)
  }
}

export function analyseSweep(rec: Samples, stim: Stimulus, spec: SweepSpec, delay: number, ambient: Samples | null): SweepResult {
  const sr = stim.sr
  const body = sweepBody(spec, sr)
  const L = spec.seconds / Math.log(spec.f2 / spec.f1)
  const n = body.length

  // Farina's method: the time-reversed sweep with a pink-correcting envelope collapses the
  // linear response to one impulse, and pushes each harmonic to its own earlier impulse.
  const inverse = new Float32Array(n)
  for (let i = 0; i < n; i++) inverse[i] = body[n - 1 - i] * Math.exp(-i / sr / L)

  const pre = Math.floor(0.05 * sr)
  const from = stim.bodyAt + delay - pre
  const seg = new Float32Array(n + pre + Math.floor(0.4 * sr))
  for (let i = 0; i < seg.length; i++) seg[i] = rec[from + i] ?? 0
  const h = convolve(seg, inverse)

  const expected = n - 1 + pre
  const reach = Math.floor(0.02 * sr)
  let at = expected
  for (let i = expected - reach; i <= expected + reach; i++) if (Math.abs(h[i]) > Math.abs(h[at])) at = i

  // |sweep| * |inverse| is flat in band; take its size mid-band as the unit.
  const invN = nextPow2(n)
  const invRe = new Float64Array(invN)
  const invIm = new Float64Array(invN)
  invRe.set(inverse)
  fft(invRe, invIm)
  const fwdRe = new Float64Array(invN)
  const fwdIm = new Float64Array(invN)
  fwdRe.set(body)
  fft(fwdRe, fwdIm)
  const bandPow = (re: Float64Array, im: Float64Array, f: number, octaves: number) => {
    const hz = sr / re.length
    const a = Math.max(1, Math.floor((f * 2 ** -octaves) / hz))
    const b = Math.min(re.length / 2 - 1, Math.ceil((f * 2 ** octaves) / hz))
    let s = 0
    for (let k = a; k <= b; k++) s += re[k] ** 2 + im[k] ** 2
    return s / (b - a + 1)
  }
  const midF = Math.sqrt(spec.f1 * spec.f2)
  const unit = bandPow(invRe, invIm, midF, 0.5) * bandPow(fwdRe, fwdIm, midF, 0.5)

  const window = (centre: number, before: number, after: number) => {
    const a = Math.floor(before * sr)
    const b = Math.floor(after * sr)
    const size = nextPow2(a + b)
    const re = new Float64Array(size)
    const im = new Float64Array(size)
    for (let i = 0; i < a + b; i++) {
      const edge = i < a ? 0.5 - 0.5 * Math.cos((Math.PI * i) / a) : 0.5 + 0.5 * Math.cos((Math.PI * (i - a)) / b)
      re[i] = (h[Math.round(centre) - a + i] ?? 0) * edge
    }
    fft(re, im)
    return { re, im, energy: 0.375 * (a + b) }
  }

  const noisePsd = ambient ? welch(ambient.subarray(Math.floor(0.8 * sr)), 8192) : null
  const noiseAt = (f: number, energy: number) => {
    if (!noisePsd) return 0
    const k = (f * 8192) / sr
    const a = Math.max(1, Math.floor(k * 0.94))
    const b = Math.min(4096, Math.ceil(k * 1.06))
    let s = 0
    for (let i = a; i <= b; i++) s += noisePsd[i]
    return (s / (b - a + 1)) * energy * bandPow(invRe, invIm, f, 1 / 12)
  }

  const main = window(at, 0.01, 0.25)
  const curve = logGrid(spec.f1 * 1.1, spec.f2 * 0.95, 12).map((f) => {
    const p = bandPow(main.re, main.im, f, 1 / 12)
    return { f, db: dbPow(p / unit), snr: dbPow(p) - dbPow(noiseAt(f, main.energy)) }
  })

  const orders = [2, 3, 4, 5].map((order) => ({
    order,
    w: window(at - L * Math.log(order) * sr, 0.02, 0.1),
  }))
  const thd = logGrid(spec.f1 * 1.3, Math.min(6000, spec.f2 / 2.2), 6).map((f) => {
    const fundamental = bandPow(main.re, main.im, f, 1 / 6)
    let harm = 0
    let noise = 0
    for (const { order, w } of orders) {
      if (f * order > spec.f2 * 0.95) continue
      harm += bandPow(w.re, w.im, f * order, 1 / 6)
      noise += noiseAt(f * order, w.energy)
    }
    const clean = Math.max(harm - noise, 0)
    return { f, pct: 100 * Math.sqrt(clean / (fundamental + 1e-30)), reliable: harm > noise * 3 || Math.sqrt(harm / fundamental) < 0.02 }
  })
  return { curve, thd }
}

/** Mean level of a response curve between two frequencies. */
export function bandLevel(curve: CurvePoint[], lo: number, hi: number): number {
  return mean(curve.filter((p) => p.f >= lo && p.f <= hi).map((p) => p.db))
}

export function bandSnr(curve: CurvePoint[], lo: number, hi: number): number {
  return mean(curve.filter((p) => p.f >= lo && p.f <= hi).map((p) => p.snr))
}

// ---------- stepped tones: clicks, buzz, dropouts ----------

export interface ToneResult {
  f: number
  levelDb: number
  clicks: number
  /** Clicks locked to the tone's cycle point to something touching or loose. */
  periodic: boolean
  /** Upper-frequency residue relative to the 1 kHz tone. */
  buzzDb: number
  buzzAboveRoomDb: number
  dropouts: number
}

/** Removes the tone and its low harmonics, leaving what should not be there. */
function residue(x: ArrayLike<number>, f: number, sr: number): Float64Array {
  if (f < 700) return butter(x, 'high', Math.max(1000, f * 12), sr)
  if (f < 2000) return butter(x, 'high', f * 6, sr)
  return butter(butter(x, 'low', f / 2.5, sr), 'high', 300, sr)
}

function envelope(x: Float64Array, from: number, to: number, hop: number): Float64Array {
  const n = Math.max(0, Math.floor((to - from) / hop) - 1)
  const out = new Float64Array(n)
  for (let i = 0; i < n; i++) out[i] = rms(x, from + i * hop, from + (i + 2) * hop)
  return out
}

export function analyseTones(rec: Samples, stim: Stimulus, freqs: number[], delay: number, ambient: Samples | null): ToneResult[] {
  const sr = stim.sr
  const start = (k: number) => stim.bodyAt + delay + Math.floor(k * TONE_SLOT * sr)
  const range = (k: number) => [start(k) + 0.25 * sr, start(k) + (TONE_SECONDS - 0.08) * sr] as const
  const levels = freqs.map((f, k) => toneAmp(rec, f, sr, ...range(k)))
  const ref = levels[freqs.indexOf(1000)] || Math.max(...levels)
  const hop = Math.max(1, Math.round(0.0005 * sr))

  return freqs.map((f, k) => {
    const [a, b] = range(k)
    const lead = Math.floor(0.2 * sr)
    const from = Math.max(0, Math.floor(a) - lead)
    const res = residue(rec.subarray(from, Math.floor(b)), f, sr)
    const env = envelope(res, a - from, res.length, hop)
    const mid = median(env)
    const roomX = ambient ? residue(ambient.subarray(Math.floor(0.6 * sr)), f, sr).subarray(lead) : null
    const room = roomX ? rms(roomX) : 0

    const threshold = Math.max(mid * 5, room * 5, ref * 0.0015)
    const hits: { t: number; size: number }[] = []
    let last = -1e9
    env.forEach((v, i) => {
      if (v < threshold) return
      const t = (i * hop) / sr
      // One event can ring for a few milliseconds.
      if (t - last > 0.004) hits.push({ t, size: v })
      else hits[hits.length - 1].size = Math.max(hits[hits.length - 1].size, v)
      last = t
    })
    // How strongly the clicks favour one moment (or two opposite ones) in the tone's cycle.
    // Weighting by size keeps faint room echoes from blurring the pattern.
    const lock = (freq: number) => {
      let c = 0
      let s = 0
      let sum = 0
      for (const { t, size } of hits) {
        c += size * Math.cos(2 * Math.PI * freq * t)
        s += size * Math.sin(2 * Math.PI * freq * t)
        sum += size
      }
      return sum ? Math.hypot(c, s) / sum : 0
    }
    const locked = Math.max(lock(f), lock(2 * f))

    // Follow the tone's own loudness to find moments where it cuts out.
    const win = Math.floor(Math.max(0.02, 3 / f) * sr)
    const amps: number[] = []
    for (let i = Math.floor(a); i + win < b; i += Math.floor(win / 2)) amps.push(toneAmp(rec, f, sr, i, i + win))
    const typical = median(amps)
    let dropouts = 0
    let low = false
    for (const v of amps) {
      const now = typical > ref * 0.02 && v < typical * 0.6
      if (now && !low) dropouts++
      low = now
    }

    const resRms = rms(res, a - from)
    return {
      f,
      levelDb: db(levels[k]),
      clicks: hits.length,
      periodic: f <= 350 && hits.length >= 8 && locked > 0.6,
      buzzDb: db(resRms) - db(ref / Math.SQRT2),
      buzzAboveRoomDb: db(resRms) - db(room),
      dropouts,
    }
  })
}

// ---------- level steps ----------

export interface LevelResult {
  f: number
  /** How many dB quieter the loudest step was than it should have been. */
  compressionDb: number
  reliable: boolean
}

export function analyseLevel(rec: Samples, stim: Stimulus, freqs: number[], delay: number, ambient: Samples | null): LevelResult[] {
  const sr = stim.sr
  return freqs.map((f, k) => {
    const amp = LEVEL_STEPS_DB.map((_, s) => {
      const a = stim.bodyAt + delay + (k * LEVEL_STEPS_DB.length + s) * LEVEL_SLOT * sr
      return db(toneAmp(rec, f, sr, a + 0.1 * sr, a + (LEVEL_SLOT - 0.09) * sr))
    })
    const floor = ambient ? db(toneAmp(ambient, f, sr, sr, 1.26 * sr)) : -120
    const quiet = 1
    const top = LEVEL_STEPS_DB.length - 1
    return {
      f,
      compressionDb: LEVEL_STEPS_DB[top] - LEVEL_STEPS_DB[quiet] - (amp[top] - amp[quiet]),
      reliable: amp[quiet] > floor + 12,
    }
  })
}

// ---------- stereo wiring ----------

export interface ChannelResult {
  leftDb: number
  rightDb: number
  roomDb: number
}

export function analyseChannels(rec: Samples, stim: Stimulus, delay: number, ambient: Samples | null): ChannelResult {
  const sr = stim.sr
  const clean = (x: Samples) => butter(butter(x, 'high', 500, sr, 4), 'low', 4000, sr, 4)
  const y = clean(rec)
  const at = (k: number) => stim.bodyAt + delay + k * CHANNEL_SLOT * sr
  const level = (k: number) => db(rms(y, at(k) + 0.1 * sr, at(k) + (CHANNEL_SLOT - 0.25) * sr))
  return { leftDb: level(0), rightDb: level(1), roomDb: ambient ? db(rms(clean(ambient), 0.8 * sr)) : -120 }
}

export interface PolarityResult {
  leftDb: number
  rightDb: number
  /** Bass level in phase minus level inverted: positive means wired correctly. */
  differenceDb: number
  roomDb: number
}

export function analysePolarity(rec: Samples, stim: Stimulus, delay: number, ambient: Samples | null): PolarityResult {
  const sr = stim.sr
  const clean = (x: Samples) => butter(butter(x, 'high', 60, sr, 4), 'low', 250, sr, 4)
  const y = clean(rec)
  const level = (k: number) => {
    const a = stim.bodyAt + delay + k * POLARITY_SLOT * sr
    return db(rms(y, a + 0.2 * sr, a + (POLARITY_SLOT - 0.3) * sr))
  }
  return {
    leftDb: level(0),
    rightDb: level(1),
    differenceDb: level(2) - level(3),
    roomDb: ambient ? db(rms(clean(ambient), 0.8 * sr)) : -120,
  }
}

// ---------- music match ----------

export interface MusicBand {
  lo: number
  hi: number
  /** 0 to 1: how closely the recorded loudness follows the played loudness over time. */
  match: number
}

function bandEnvelopes(x: ArrayLike<number>, sr: number, edges: number[], frames: number): Float64Array[] {
  const size = 2048
  const hop = 1024
  const out = edges.slice(1).map(() => new Float64Array(frames))
  for (let t = 0; t < frames; t++) {
    const re = new Float64Array(size)
    const im = new Float64Array(size)
    for (let i = 0; i < size; i++) re[i] = (x[t * hop + i] ?? 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size))
    fft(re, im)
    for (let b = 0; b + 1 < edges.length; b++) {
      const k1 = Math.max(1, Math.round((edges[b] * size) / sr))
      const k2 = Math.max(k1 + 1, Math.round((edges[b + 1] * size) / sr))
      let s = 0
      for (let k = k1; k < k2; k++) s += re[k] ** 2 + im[k] ** 2
      // Roughly loudness, so quiet detail counts without letting silence dominate.
      out[b][t] = s ** 0.25
    }
  }
  return out
}

export function analyseMusic(rec: Samples, stim: Stimulus, delay: number): MusicBand[] {
  const sr = stim.sr
  const edges = [70, 140, 280, 560, 1120, 2250, 4500, 9000, Math.min(15000, sr * 0.45)]
  const ref = musicBody(sr)
  const at = stim.bodyAt + delay
  const seg = new Float32Array(ref.length)
  for (let i = 0; i < seg.length; i++) seg[i] = rec[at + i] ?? 0
  const frames = Math.floor((ref.length - 2048) / 1024)
  const A = bandEnvelopes(ref, sr, edges, frames)
  const B = bandEnvelopes(seg, sr, edges, frames)
  return A.map((a, b) => {
    const y = B[b]
    const ma = mean([...a])
    const my = mean([...y])
    let ay = 0
    let aa = 0
    let yy = 0
    for (let t = 0; t < frames; t++) {
      ay += (a[t] - ma) * (y[t] - my)
      aa += (a[t] - ma) ** 2
      yy += (y[t] - my) ** 2
    }
    return { lo: edges[b], hi: edges[b + 1], match: Math.max(0, ay / Math.sqrt(aa * yy + 1e-30)) }
  })
}
