import { butter } from './filters.ts'
import { fromDb, peak, rng } from './util.ts'

export type Channel = 'L' | 'R' | 'B'

/** A complete test sound: lead-in, alignment chirp, gap, body, tail. */
export interface Stimulus {
  l: Float32Array
  r: Float32Array
  sr: number
  /** Sample index of the alignment chirp. */
  markerAt: number
  /** Sample index where the body starts. */
  bodyAt: number
  bodyLength: number
}

const LEAD = 0.5
const MARKER = 0.15
const GAP = 0.35
/** Room for Bluetooth latency, which can reach most of a second. */
export const TAIL = 1.2

function fade(x: Float32Array | Float64Array, sr: number, inS: number, outS: number): void {
  const a = Math.floor(inS * sr)
  const b = Math.floor(outS * sr)
  for (let i = 0; i < a && i < x.length; i++) x[i] *= 0.5 - 0.5 * Math.cos((Math.PI * i) / a)
  for (let i = 0; i < b && i < x.length; i++) x[x.length - 1 - i] *= 0.5 - 0.5 * Math.cos((Math.PI * i) / b)
}

export function markerChirp(sr: number): Float32Array {
  const n = Math.floor(MARKER * sr)
  const x = new Float32Array(n)
  const [f1, f2] = [800, 4500]
  for (let i = 0; i < n; i++) {
    const t = i / sr
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n)
    x[i] = 0.4 * w * Math.sin(2 * Math.PI * (f1 * t + ((f2 - f1) * t * t) / (2 * MARKER)))
  }
  return x
}

function assemble(l: Float32Array, r: Float32Array, sr: number, marker: Channel): Stimulus {
  const chirp = markerChirp(sr)
  const markerAt = Math.floor(LEAD * sr)
  const bodyAt = markerAt + chirp.length + Math.floor(GAP * sr)
  const total = bodyAt + l.length + Math.floor(TAIL * sr)
  const outL = new Float32Array(total)
  const outR = new Float32Array(total)
  if (marker !== 'R') outL.set(chirp, markerAt)
  if (marker !== 'L') outR.set(chirp, markerAt)
  outL.set(l, bodyAt)
  outR.set(r, bodyAt)
  return { l: outL, r: outR, sr, markerAt, bodyAt, bodyLength: l.length }
}

function toChannel(x: Float32Array, sr: number, ch: Channel): Stimulus {
  const silent = new Float32Array(x.length)
  return assemble(ch === 'R' ? silent : x, ch === 'L' ? silent : x, sr, ch)
}

// ---------- logarithmic sweep ----------

export interface SweepSpec {
  f1: number
  f2: number
  seconds: number
}

export function sweepSpec(low: number, sr: number): SweepSpec {
  return { f1: low, f2: Math.min(20000, sr * 0.46), seconds: 5 }
}

export const SWEEP_AMP = 0.35

export function sweepBody(spec: SweepSpec, sr: number): Float32Array {
  const n = Math.floor(spec.seconds * sr)
  const L = spec.seconds / Math.log(spec.f2 / spec.f1)
  const x = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    x[i] = SWEEP_AMP * Math.sin(2 * Math.PI * spec.f1 * L * (Math.exp(i / sr / L) - 1))
  }
  fade(x, sr, 0.05, 0.01)
  return x
}

export const sweepStimulus = (spec: SweepSpec, sr: number, ch: Channel) => toChannel(sweepBody(spec, sr), sr, ch)

// ---------- stepped tones ----------

export const TONE_SECONDS = 1.1
export const TONE_SLOT = 1.22

export function tonesStimulus(freqs: number[], sr: number, ch: Channel): Stimulus {
  const x = new Float32Array(Math.floor(freqs.length * TONE_SLOT * sr))
  freqs.forEach((f, k) => {
    const n = Math.floor(TONE_SECONDS * sr)
    const t = new Float32Array(n)
    // Sustained treble is harder on a tweeter than on a woofer, so keep it lower.
    const amp = f >= 2000 ? 0.14 : 0.4
    for (let i = 0; i < n; i++) t[i] = amp * Math.sin((2 * Math.PI * f * i) / sr)
    fade(t, sr, 0.04, 0.04)
    x.set(t, Math.floor(k * TONE_SLOT * sr))
  })
  return toChannel(x, sr, ch)
}

// ---------- level steps ----------

export const LEVEL_STEPS_DB = [-32, -23, -14, -5]
export const LEVEL_SLOT = 0.45

export function levelStimulus(freqs: number[], sr: number, ch: Channel): Stimulus {
  const x = new Float32Array(Math.floor(freqs.length * LEVEL_STEPS_DB.length * LEVEL_SLOT * sr))
  freqs.forEach((f, k) => {
    LEVEL_STEPS_DB.forEach((d, s) => {
      const n = Math.floor((LEVEL_SLOT - 0.05) * sr)
      const t = new Float32Array(n)
      const amp = fromDb(d - (f >= 2000 ? 6 : 0))
      for (let i = 0; i < n; i++) t[i] = amp * Math.sin((2 * Math.PI * f * i) / sr)
      fade(t, sr, 0.03, 0.03)
      x.set(t, Math.floor((k * LEVEL_STEPS_DB.length + s) * LEVEL_SLOT * sr))
    })
  })
  return toChannel(x, sr, ch)
}

// ---------- noise ----------

export function pinkNoise(seconds: number, sr: number, amp: number, seed = 7): Float32Array {
  const rand = rng(seed)
  const n = Math.floor(seconds * sr)
  const x = new Float32Array(n)
  let [b0, b1, b2] = [0, 0, 0]
  for (let i = 0; i < n; i++) {
    const w = rand() * 2 - 1
    b0 = 0.99765 * b0 + w * 0.099046
    b1 = 0.963 * b1 + w * 0.2965164
    b2 = 0.57 * b2 + w * 1.0526913
    x[i] = b0 + b1 + b2 + w * 0.1848
  }
  const k = amp / peak(x)
  for (let i = 0; i < n; i++) x[i] *= k
  return x
}

function bandNoise(lo: number, hi: number, seconds: number, sr: number, amp: number, seed: number): Float32Array {
  const y = butter(butter(pinkNoise(seconds, sr, 1, seed), 'high', lo, sr, 4), 'low', hi, sr, 4)
  const k = amp / peak(y)
  const out = Float32Array.from(y, (v) => v * k)
  fade(out, sr, 0.03, 0.03)
  return out
}

/** The noise used to set and compare levels. */
export const levelNoise = (sr: number) => pinkNoise(4, sr, 0.5)

/** Silence at the start of a level check, long enough to read the room. */
export const CHECK_SILENCE = 2.2
const CHECK_NOISE = 6

/** Silence, then steady noise. Two-phone mode uses it in place of the endless loop. */
export function levelCheckStimulus(sr: number, ch: Channel): Stimulus {
  const quiet = Math.floor(CHECK_SILENCE * sr)
  const noise = levelNoise(sr)
  const x = new Float32Array(quiet + Math.floor(CHECK_NOISE * sr))
  for (let i = quiet; i < x.length; i++) x[i] = noise[(i - quiet) % noise.length]
  return toChannel(x, sr, ch)
}

export const CHANNEL_SLOT = 0.8

/** Left alone, then right alone. */
export function channelStimulus(sr: number): Stimulus {
  const slot = Math.floor(CHANNEL_SLOT * sr)
  const burst = bandNoise(500, 4000, CHANNEL_SLOT - 0.2, sr, 0.5, 11)
  const l = new Float32Array(slot * 2)
  const r = new Float32Array(slot * 2)
  l.set(burst, 0)
  r.set(burst, slot)
  return assemble(l, r, sr, 'B')
}

export const POLARITY_SLOT = 1.6

/** Bass noise: left, right, both in phase, both with the right side inverted. */
export function polarityStimulus(sr: number): Stimulus {
  const slot = Math.floor(POLARITY_SLOT * sr)
  const burst = bandNoise(60, 250, POLARITY_SLOT - 0.25, sr, 0.5, 13)
  const l = new Float32Array(slot * 4)
  const r = new Float32Array(slot * 4)
  l.set(burst, 0)
  r.set(burst, slot)
  l.set(burst, slot * 2)
  r.set(burst, slot * 2)
  l.set(burst, slot * 3)
  r.set(burst.map((v) => -v), slot * 3)
  // One side only: with reversed wiring a chirp from both would cancel at the centre.
  return assemble(l, r, sr, 'L')
}

/** Silence in the shape of a stimulus, used to record the idle speaker or the room. */
export function idleStimulus(sr: number, seconds = 4): Stimulus {
  const n = Math.floor(seconds * sr)
  return { l: new Float32Array(n), r: new Float32Array(n), sr, markerAt: 0, bodyAt: 0, bodyLength: n }
}

// ---------- synthesised music ----------

/** Eight seconds of drums, bass and chords with activity in every octave. */
export function musicBody(sr: number): Float32Array {
  const seconds = 8
  const n = Math.floor(seconds * sr)
  const x = new Float32Array(n + sr)
  const rand = rng(23)
  const add = (at: number, dur: number, f: (t: number) => number) => {
    const s = Math.floor(at * sr)
    const m = Math.min(Math.floor(dur * sr), x.length - s)
    for (let i = 0; i < m; i++) x[s + i] += f(i / sr) * Math.min(1, i / (0.002 * sr))
  }
  const beat = 0.5
  const roots = [110, 87.31, 130.81, 98]
  for (let b = 0; b < seconds / beat; b++) {
    const at = b * beat
    const root = roots[Math.floor(b / 4) % 4]
    if (b % 2 === 0 || b % 8 === 7) {
      add(at, 0.3, (t) => 0.8 * Math.exp(-t * 14) * Math.sin(2 * Math.PI * (55 * t + (75 * (1 - Math.exp(-t * 30))) / 30)))
    }
    if (b % 2 === 1) {
      let lp = 0
      add(at, 0.22, (t) => {
        lp += 0.35 * (rand() * 2 - 1 - lp)
        return Math.exp(-t * 22) * (0.7 * lp + 0.25 * Math.sin(2 * Math.PI * 190 * t))
      })
    }
    for (const [off, g] of [[0, 0.16], [0.25, b % 3 ? 0.22 : 0.08]]) {
      let prev = 0
      add(at + off, 0.12, (t) => {
        const w = rand() * 2 - 1
        const hp = w - prev
        prev = w
        return g * Math.exp(-t * 45) * hp
      })
    }
    if (b % 4 !== 2) {
      add(at + 0.25, 0.3, (t) => {
        let v = 0
        for (let h = 1; h <= 5; h++) v += Math.sin(2 * Math.PI * root * h * t) / h
        return 0.3 * Math.exp(-t * 7) * v
      })
    }
    if ([0, 3, 6].includes(b % 8)) {
      for (const ratio of [2, 2.52, 3, 4.76]) {
        add(at, 0.6, (t) => {
          let v = 0
          for (let h = 1; h <= 7; h++) v += Math.sin(2 * Math.PI * root * ratio * h * t) / h
          return 0.09 * Math.exp(-t * 6) * v
        })
      }
    }
  }
  const out = x.slice(0, n)
  const k = 0.7 / peak(out)
  for (let i = 0; i < n; i++) out[i] *= k
  fade(out, sr, 0.005, 0.05)
  return out
}

export function musicStimulus(sr: number): Stimulus {
  const x = musicBody(sr)
  return assemble(x, x, sr, 'L')
}
