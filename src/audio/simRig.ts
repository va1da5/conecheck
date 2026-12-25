import { butter } from '../dsp/filters.ts'
import type { Stimulus } from '../dsp/signals.ts'
import { fromDb, rng } from '../dsp/util.ts'
import { AbortedError } from './rig.ts'
import type { Meter, Position, Rig, RunOptions } from './rig.ts'

export interface SimSpeaker {
  /** Lowest useful frequency. */
  low: number
  /** Tweeter level in dB relative to healthy; -60 is dead. */
  tweeterDb: number
  /** Third-order distortion amount; 0.05 is clean. */
  distortion: number
  /** Random crackles per second while the woofer moves. */
  crackle: number
  /** Buzz on each bass cycle below this frequency; 0 for none. */
  rubBelow: number
  /** Mains hum level in dBFS at the mic; -120 for none. */
  humDb: number
}

export interface SimSetup {
  left: SimSpeaker
  right: SimSpeaker
  reversed?: boolean
  swapped?: boolean
  mono?: boolean
  /** Brick-wall limit of a Bluetooth call link, in Hz. */
  callMode?: number
  roomDb?: number
  latency?: number
}

export const HEALTHY: SimSpeaker = { low: 55, tweeterDb: 0, distortion: 0.05, crackle: 0, rubBelow: 0, humDb: -120 }

/** Models speakers, room and mic, for the demo and the automated tests. */
export class SimRig implements Rig {
  readonly kind = 'demo'
  readonly sampleRate: number
  readonly micLabel = 'Simulated microphone'
  readonly maxDelay = 1.1
  readonly alive = true
  private setup: SimSetup
  private speed: number
  private rand = rng(99)
  private meter: ((m: Meter) => void) | null = null
  private looping = false
  private timer: ReturnType<typeof setInterval> | undefined

  constructor(setup: SimSetup, { sampleRate = 44100, speed = 5 } = {}) {
    this.setup = setup
    this.sampleRate = sampleRate
    this.speed = speed
  }

  private speaker(x: ArrayLike<number>, s: SimSpeaker): Float64Array {
    const sr = this.sampleRate
    const y = butter(x, 'high', s.low, sr, 2)
    for (let i = 0; i < y.length; i++) y[i] += s.distortion * (0.3 * y[i] ** 2 + y[i] ** 3)
    const woofer = butter(y, 'low', 2800, sr, 4)
    const tweeter = butter(y, 'high', 2800, sr, 4)
    const g = fromDb(s.tweeterDb)
    const cone = butter(x, 'low', 400, sr, 2)
    const rubBand = s.rubBelow ? butter(x, 'low', s.rubBelow, sr, 4) : null
    let burst = 0
    for (let i = 0; i < y.length; i++) {
      y[i] = woofer[i] + g * tweeter[i]
      if (s.crackle && Math.abs(cone[i]) > 0.1 && this.rand() < s.crackle / sr) burst = 0.25
      if (rubBand && rubBand[i] > 0.2 && rubBand[i] > rubBand[i - 1] && rubBand[i] >= (rubBand[i + 1] ?? 0)) burst = 0.12
      if (burst > 0.001) {
        y[i] += burst * (this.rand() * 2 - 1)
        burst *= Math.exp(-1 / (0.0006 * sr))
      }
    }
    return y
  }

  record(stim: Stimulus, position: Position): Float32Array {
    const sr = this.sampleRate
    const { left, right, reversed, swapped, mono, callMode, roomDb = -62, latency = 0.21 } = this.setup
    let inL: ArrayLike<number> = swapped ? stim.r : stim.l
    let inR: ArrayLike<number> = swapped ? stim.l : stim.r
    if (mono) inL = inR = Float32Array.from(stim.l, (v, i) => (v + stim.r[i]) / 2)
    const a = this.speaker(inL, left)
    const b = this.speaker(inR, right)
    if (reversed) b.forEach((v, i) => (b[i] = -v))
    const [ga, gb] = position === 'center' ? [0.25, 0.25] : position === 'right' ? [0.08, 0.5] : position === 'left' ? [0.5, 0.08] : [0.5, 0]
    const mix = new Float64Array(a.length)
    for (let i = 0; i < mix.length; i++) mix[i] = ga * a[i] + gb * b[i]
    const band = callMode ? butter(mix, 'low', callMode, sr, 16) : mix

    const out = new Float32Array(mix.length)
    const late = Math.floor(latency * sr)
    const echoes = [[0, 1], [0.0031, 0.22], [0.0074, -0.15], [0.0133, 0.1], [0.0291, 0.05], [0.047, -0.03]] as const
    for (const [t, g] of echoes) {
      const d = late + Math.floor(t * sr)
      for (let i = d; i < out.length; i++) out[i] += g * band[i - d]
    }
    const room = fromDb(roomDb)
    const hum = fromDb(position === 'right' ? right.humDb : left.humDb)
    let brown = 0
    for (let i = 0; i < out.length; i++) {
      const w = this.rand() * 2 - 1
      brown = 0.98 * brown + 0.1 * w
      out[i] += room * (0.3 * w + brown)
      if (hum > 1e-5) for (const h of [2, 4, 6]) out[i] += (hum / h) * Math.sin((2 * Math.PI * 50 * h * i) / sr)
    }
    return out
  }

  async run(stim: Stimulus, { position, signal, onProgress }: RunOptions): Promise<Float32Array> {
    this.stopLoop()
    const seconds = stim.l.length / this.sampleRate / this.speed
    const begin = Date.now()
    while (Number.isFinite(this.speed) && Date.now() - begin < seconds * 1000) {
      if (signal?.aborted) throw new AbortedError()
      onProgress?.((Date.now() - begin) / seconds / 1000)
      await new Promise((r) => setTimeout(r, 40))
    }
    if (signal?.aborted) throw new AbortedError()
    return this.record(stim, position)
  }

  startLoop(): void {
    this.looping = true
  }

  stopLoop(): void {
    this.looping = false
  }

  onMeter(cb: ((m: Meter) => void) | null): void {
    this.meter = cb
    clearInterval(this.timer)
    if (cb) {
      this.timer = setInterval(() => {
        const j = Math.random() * 2
        this.meter?.(this.looping ? { level: -24 + j, peak: 0.3 } : { level: -62 + j, peak: 0.002 })
      }, 60)
    }
  }

  close(): void {
    this.onMeter(null)
  }
}
