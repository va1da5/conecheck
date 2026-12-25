import { HEARD } from './analysis.ts'
import { convolve } from './fft.ts'
import { markerChirp } from './signals.ts'
import type { Channel, Stimulus } from './signals.ts'
import { median, toneAmp } from './util.ts'

/**
 * Two-phone mode has no link but the sound itself, so each test is wrapped in cues:
 * a rising chirp for timing, four short tones that name the test, the test, a falling chirp.
 */
export interface CuedStimulus extends Stimulus {
  /** Sample index of the falling chirp that ends the test. */
  endAt: number
}

export const CODES = 64

const SYMBOL = 0.07
/** Kept in the midrange, so a dead tweeter or a small woofer does not hide them. */
const TONES = [900, 1300, 1800, 2500]
const LEAD = 0.5
const BEFORE_CODE = 0.1
const BEFORE_BODY = 0.35
const BEFORE_END = 0.3
const TAIL = 0.5

/** Three symbols of data and one check symbol, so any two codes differ in at least two tones. */
const symbols = (code: number): number[] => {
  const [a, b, c] = [(code >> 4) & 3, (code >> 2) & 3, code & 3]
  return [a, b, c, (a + b + 3 * c + 1) % 4]
}

const endChirp = (sr: number) => markerChirp(sr).reverse()

/** Wraps a test sound in its cues, played on the given channel. */
export function cued(stim: Stimulus, code: number, ch: Channel): CuedStimulus {
  const { sr, bodyLength } = stim
  const s = (seconds: number) => Math.floor(seconds * sr)
  const start = markerChirp(sr)
  const end = endChirp(sr)
  const markerAt = s(LEAD)
  const codeAt = markerAt + start.length + s(BEFORE_CODE)
  const bodyAt = codeAt + 4 * s(SYMBOL) + s(BEFORE_BODY)
  const endAt = bodyAt + bodyLength + s(BEFORE_END)
  const total = endAt + end.length + s(TAIL)

  const cue = new Float32Array(total)
  cue.set(start, markerAt)
  cue.set(end, endAt)
  const n = s(SYMBOL)
  symbols(code).forEach((sym, k) => {
    for (let i = 0; i < n; i++) {
      cue[codeAt + k * n + i] = 0.3 * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n)) * Math.sin((2 * Math.PI * TONES[sym] * i) / sr)
    }
  })
  const wrap = (x: Float32Array, on: boolean) => {
    const out = on ? cue.slice() : new Float32Array(total)
    out.set(x.subarray(stim.bodyAt, stim.bodyAt + bodyLength), bodyAt)
    return out
  }
  return { l: wrap(stim.l, ch !== 'R'), r: wrap(stim.r, ch !== 'L'), sr, markerAt, bodyAt, bodyLength, endAt }
}

/** Reads the code tones; null when no code fits clearly. */
function readCode(x: Float32Array, at: number, sr: number): number | null {
  const n = Math.floor(SYMBOL * sr)
  const share = [0, 1, 2, 3].map((k) => {
    const pow = TONES.map((f) => toneAmp(x, f, sr, at + k * n, at + (k + 1) * n) ** 2)
    const sum = pow.reduce((a, b) => a + b, 1e-20)
    return pow.map((p) => p / sum)
  })
  let best = { code: -1, score: 0 }
  let second = 0
  for (let code = 0; code < CODES; code++) {
    const score = symbols(code).reduce((a, sym, k) => a + share[k][sym], 0)
    if (score > best.score) {
      second = best.score
      best = { code, score }
    } else second = Math.max(second, score)
  }
  return best.score > 2.6 && best.score - second > 0.6 ? best.code : null
}

function find(x: Float32Array, chirp: Float32Array): { at: number; confidence: number } {
  const c = convolve(x, chirp, true)
  const lags = x.length - chirp.length
  const mags: number[] = []
  let at = 0
  for (let i = 0; i < lags; i++) {
    const v = Math.abs(c[i])
    if (i % 7 === 0) mags.push(v)
    if (v > Math.abs(c[at])) at = i
  }
  return { at, confidence: Math.abs(c[at]) / (1.48 * median(mags) + 1e-9) }
}

export interface CueEvents {
  onStart(code: number): void
  onProgress(code: number, fraction: number): void
  /** `complete` is false when the falling chirp never came, so playback was cut short. */
  onEnd(code: number, rec: Float32Array, stim: CuedStimulus, complete: boolean): void
}

const HOP = 0.25

/** Follows a live recording and cuts out each cued test. */
export class CueListener {
  private sr: number
  private lookup: (code: number) => CuedStimulus | null
  private events: CueEvents
  private up: Float32Array
  private down: Float32Array
  private buf: Float32Array
  /** Position of buf[0] in the whole recording. Every other position counts from the same start. */
  private base = 0
  private end = 0
  private search = 0
  private active: { code: number; stim: CuedStimulus; origin: number } | null = null

  /** `lookup` rebuilds the sound for a code, or returns null for codes that are not in use. */
  constructor(sr: number, lookup: (code: number) => CuedStimulus | null, events: CueEvents) {
    this.sr = sr
    this.lookup = lookup
    this.events = events
    this.up = markerChirp(sr)
    this.down = endChirp(sr)
    this.buf = new Float32Array(sr * 30)
  }

  push(block: Float32Array): void {
    const used = this.end - this.base
    if (used + block.length > this.buf.length) {
      const keep = Math.max(this.base, (this.active?.origin ?? this.search) - this.sr)
      const rest = this.buf.slice(keep - this.base, used)
      if (rest.length + block.length > this.buf.length) this.buf = new Float32Array((rest.length + block.length) * 2)
      this.buf.set(rest)
      this.base = keep
    }
    this.buf.set(block, this.end - this.base)
    this.end += block.length
    while (this.active ? this.follow() : this.seek());
  }

  private view(from: number, to: number): Float32Array {
    return this.buf.subarray(Math.max(0, from - this.base), Math.max(0, to - this.base))
  }

  /** Looks for a start cue. Returns true when there may be more to do with the audio at hand. */
  private seek(): boolean {
    const { sr, up } = this
    const hop = Math.floor(HOP * sr)
    // Always hold enough audio to read the code of a chirp found anywhere in this stretch.
    const codeAt = up.length + Math.floor(BEFORE_CODE * sr)
    const code = 4 * Math.floor(SYMBOL * sr)
    if (this.end < this.search + 2 * hop + codeAt + code) return false

    const from = Math.max(this.base, this.search - hop)
    const { at, confidence } = find(this.view(from, this.search + hop + up.length), up)
    const p = from + at
    if (confidence >= HEARD && p >= this.search) {
      // The true peak can sit just past the end of the stretch that was searched.
      const around = Math.max(this.base, p - hop)
      const peak = around + find(this.view(around, p + hop + up.length), up).at
      const found = readCode(this.view(peak + codeAt, peak + codeAt + code), 0, sr)
      const stim = found === null ? null : this.lookup(found)
      if (found !== null && stim) {
        this.active = { code: found, stim, origin: peak - stim.markerAt }
        this.events.onStart(found)
        return true
      }
    }
    this.search += hop
    return true
  }

  /** Records until the end cue is due, then checks that it came. */
  private follow(): boolean {
    const { sr, down } = this
    const { code, stim, origin } = this.active!
    const due = origin + stim.endAt
    const margin = Math.floor(0.25 * sr)
    const last = due + down.length + margin
    const bodyFrom = origin + stim.bodyAt
    this.events.onProgress(code, Math.min(1, Math.max(0, (this.end - bodyFrom) / (last - bodyFrom))))
    if (this.end < last) return false

    const { at, confidence } = find(this.view(due - margin, last), down)
    const complete = confidence >= HEARD && Math.abs(at - margin) < 0.15 * sr
    const rec = new Float32Array(last - origin)
    const from = Math.max(origin, this.base)
    rec.set(this.view(from, last), from - origin)
    // After a cut the other phone may already have started something else, so look again.
    this.search = complete ? last - margin : origin + stim.markerAt + this.up.length
    this.active = null
    this.events.onEnd(code, rec, stim, complete)
    return true
  }
}
