import type { Position, Rig } from '../audio/rig.ts'
import {
  HEARD, analyseChannels, analyseIdle, analyseLevel, analyseMusic, analysePolarity, analyseSweep, analyseTones, locate,
} from '../dsp/analysis.ts'
import type {
  ChannelResult, IdleResult, LevelResult, MusicBand, PolarityResult, SweepResult, ToneResult,
} from '../dsp/analysis.ts'
import {
  channelStimulus, idleStimulus, levelCheckStimulus, levelStimulus, musicStimulus, polarityStimulus, sweepSpec, sweepStimulus, tonesStimulus,
} from '../dsp/signals.ts'
import { cued } from '../dsp/cues.ts'
import type { CuedStimulus } from '../dsp/cues.ts'
import type { Channel, Stimulus } from '../dsp/signals.ts'
import { peak } from '../dsp/util.ts'
import { USABLE_DB, readLevelCheck } from './calibration.ts'
import type { Calibration, Reading } from './calibration.ts'
import { PROFILES } from './profiles.ts'
import type { Profile, SpeakerKind } from './profiles.ts'

export type TestId = 'check' | 'idle' | 'channels' | 'sweep' | 'tones' | 'level' | 'polarity' | 'music'
export type Side = 'left' | 'right' | 'front'

export interface Step {
  id: string
  test: TestId
  position: Position
  channel: Channel
  title: string
  about: string
}

const ABOUT: Record<TestId, [string, string]> = {
  check: ['Level check', 'Checks the phone position and the loudness before the tests.'],
  idle: ['Idle noise', 'Listens for hum and hiss while nothing plays. Keep quiet.'],
  channels: ['Left and right', 'Checks that each channel comes from the correct speaker.'],
  sweep: ['Frequency sweep', 'Slides from deep bass to high treble to find weak or dead drivers.'],
  tones: ['Crackle hunt', 'Holds single tones and searches for clicks, buzz and cut-outs.'],
  level: ['Loudness steps', 'Checks that louder input really gives louder sound.'],
  polarity: ['Wiring phase', 'Checks that both woofers push in the same direction.'],
  music: ['Music match', 'Plays a short piece and compares the recording with the original.'],
}

const step = (test: TestId, position: Position, channel: Channel): Step => ({
  id: `${position}-${test}`, test, position, channel, title: ABOUT[test][0], about: ABOUT[test][1],
})

export function buildSteps(p: Profile): Step[] {
  if (!p.stereo) return (['idle', 'sweep', 'tones', 'level', 'music'] as const).map((t) => step(t, 'front', 'B'))
  return [
    step('idle', 'left', 'L'), step('channels', 'left', 'B'), step('sweep', 'left', 'L'), step('tones', 'left', 'L'), step('level', 'left', 'L'),
    step('idle', 'right', 'R'), step('sweep', 'right', 'R'), step('tones', 'right', 'R'), step('level', 'right', 'R'),
    step('polarity', 'center', 'B'), step('music', 'center', 'B'),
  ]
}

export const checkStep = (position: Position): Step =>
  step('check', position, position === 'left' ? 'L' : position === 'right' ? 'R' : 'B')

/** The steps grouped by phone position, in the order they are best done. */
export function buildGroups(p: Profile): { position: Position; steps: Step[] }[] {
  const steps = buildSteps(p)
  return [...new Set(steps.map((s) => s.position))].map((position) => ({ position, steps: steps.filter((s) => s.position === position) }))
}

export function makeStimulus(step: Step, p: Profile, sr: number): Stimulus {
  switch (step.test) {
    case 'check': return step.position === 'center' ? channelStimulus(sr) : levelCheckStimulus(sr, step.channel)
    case 'idle': return idleStimulus(sr)
    case 'channels': return channelStimulus(sr)
    case 'sweep': return sweepStimulus(sweepSpec(p.sweepLow, sr), sr, step.channel)
    case 'tones': return tonesStimulus(p.tones, sr, step.channel)
    case 'level': return levelStimulus(p.levelTones, sr, step.channel)
    case 'polarity': return polarityStimulus(sr)
    case 'music': return musicStimulus(sr)
  }
}

// ---------- cues for two-phone mode ----------

const KINDS = Object.keys(PROFILES) as SpeakerKind[]
const PER_KIND = 16
const playlist = (p: Profile): Step[] => buildGroups(p).flatMap((g) => [checkStep(g.position), ...g.steps])

/** The step as the player phone sounds it, with cues that name the step and the speaker type. */
export function cuedStimulus(s: Step, p: Profile, sr: number): CuedStimulus {
  const code = KINDS.indexOf(p.id) * PER_KIND + playlist(p).findIndex((x) => x.id === s.id)
  // One side only at the centre: with reversed wiring a cue from both would cancel there.
  return cued(makeStimulus(s, p, sr), code, s.position === 'center' ? 'L' : s.channel)
}

export function stepForCode(code: number): { profile: Profile; step: Step } | null {
  const profile = PROFILES[KINDS[Math.floor(code / PER_KIND)]]
  const found = profile && playlist(profile)[code % PER_KIND]
  return found ? { profile, step: found } : null
}

export interface SideResult {
  idle?: IdleResult
  sweep?: SweepResult
  tones?: ToneResult[]
  level?: LevelResult[]
}

export interface Measurements {
  sides: Partial<Record<Side, SideResult>>
  channels?: ChannelResult
  polarity?: PolarityResult
  music?: MusicBand[]
  calibration: Partial<Record<Position, Calibration>>
  /** Set when the volume was changed between tests, so loudness cannot be compared across them. */
  volumeChanged: boolean
  /** Steps that were attempted, whatever came of them. */
  ran: string[]
  /** Steps where the alignment chirp could not be heard. */
  unheard: string[]
  /** Steps where the recording overloaded the microphone. */
  clipped: string[]
  sampleRate: number
}

export const emptyMeasurements = (sampleRate: number): Measurements => ({
  sides: {}, calibration: {}, volumeChanged: false, ran: [], unheard: [], clipped: [], sampleRate,
})

const hasFault = (t: ToneResult) => t.clicks >= 1 || t.dropouts > 0

/** Keeps only the faults that show up both times, so a cough or a door is not a crackle. */
export function confirmTones(a: ToneResult[], b: ToneResult[]): ToneResult[] {
  return a.map((x, i) => {
    const y = b[i]
    const quieter = x.buzzDb <= y.buzzDb ? x : y
    return {
      ...x,
      clicks: Math.min(x.clicks, y.clicks),
      periodic: x.periodic && y.periodic,
      dropouts: Math.min(x.dropouts, y.dropouts),
      buzzDb: quieter.buzzDb,
      buzzAboveRoomDb: quieter.buzzAboveRoomDb,
    }
  })
}

export interface StepHooks {
  signal?: AbortSignal
  onProgress?: (fraction: number) => void
  onPhase?: (phase: 'playing' | 'analysing' | 'repeating') => void
}

// Lets the screen repaint before a burst of number crunching.
const breathe = () => new Promise((r) => setTimeout(r, 30))

export interface Outcome {
  heard: boolean
  clipped: boolean
  /** The step found a fault that only counts if a second recording shows it too. */
  confirm: boolean
}

export type StepState = 'done' | 'unheard' | 'clipped' | 'confirm'

/** Holds the results of one test session and the recordings later steps depend on. */
export class Session {
  rig: Rig
  readonly profile: Profile
  data: Measurements
  /** Where the phone was last checked. Null once it has probably moved. */
  at: Position | null = null
  private ambient: Float32Array | null = null
  private reference: { position: Position; levelDb: number } | null = null
  /** First recordings of tone tests that wait for a second one. */
  private unconfirmed = new Map<string, ToneResult[]>()

  constructor(rig: Rig, profile: Profile) {
    this.rig = rig
    this.profile = profile
    this.data = emptyMeasurements(rig.sampleRate)
  }

  /** Continues on a new microphone connection, for example after a call ended the old one. */
  attach(rig: Rig): void {
    this.rig = rig
    this.data.sampleRate = rig.sampleRate
    this.ambient = null
    this.at = null
  }

  // ---------- calibration ----------

  /** The level to match at a position, or null while the level is still free to choose. */
  target(position: Position): number | null {
    const ref = this.reference
    if (!ref || position === 'center') return null
    // Until the second speaker is checked, the first one can still be set to any level.
    const other = position === 'left' ? 'right' : position === 'right' ? 'left' : 'front'
    return ref.position === position && !this.data.calibration[other] ? null : ref.levelDb
  }

  /** How far a position was from its target at the last check. */
  lastGap(position: Position): number | undefined {
    const c = this.data.calibration[position]
    return c && c.targetDb !== null ? c.levelDb - c.targetDb : undefined
  }

  /** How much louder the left speaker is than the right, once both were checked. */
  speakerGap(): number | undefined {
    const { left, right } = this.data.calibration
    return left && right && left.levelDb - right.levelDb
  }

  calibrate(position: Position, reading: Reading, ambient: Float32Array | null): Calibration {
    const c: Calibration = { ...reading, targetDb: this.target(position) }
    if (position !== 'center' && c.targetDb === null) {
      this.reference = c.levelDb - c.roomDb >= USABLE_DB ? { position, levelDb: c.levelDb } : null
    }
    this.data.calibration = { ...this.data.calibration, [position]: c }
    this.at = position
    if (ambient) this.ambient = ambient
    return c
  }

  /** Forgets the levels after a deliberate volume change. Results are kept. */
  resetLevels(): void {
    this.reference = null
    this.at = null
    this.data.calibration = {}
    if (Object.values(this.data.sides).some((s) => s.sweep)) this.data.volumeChanged = true
  }

  // ---------- tests ----------

  state(id: string): StepState | undefined {
    const { ran, unheard, clipped } = this.data
    if (this.unconfirmed.has(id)) return 'confirm'
    if (unheard.includes(id)) return 'unheard'
    if (clipped.includes(id)) return 'clipped'
    return ran.includes(id) ? 'done' : undefined
  }

  /** Plays and records a step, twice when a fault has to be confirmed. */
  async run(step: Step, hooks: StepHooks = {}): Promise<Outcome> {
    const { rig } = this
    const stim = makeStimulus(step, this.profile, rig.sampleRate)
    const capture = async (phase: 'playing' | 'repeating') => {
      hooks.onPhase?.(phase)
      const rec = await rig.run(stim, { position: step.position, signal: hooks.signal, onProgress: hooks.onProgress })
      hooks.onPhase?.('analysing')
      await breathe()
      return rec
    }
    this.unconfirmed.delete(step.id)
    const first = this.take(step, await capture('playing'), stim, rig.maxDelay)
    if (!first.confirm) return first
    try {
      this.take(step, await capture('repeating'), stim, rig.maxDelay)
    } finally {
      this.unconfirmed.delete(step.id)
    }
    return { ...first, confirm: false }
  }

  /** Records that a step was tried and made no sound at all. */
  markUnheard(step: Step): void {
    this.begin(step)
    this.data.unheard = [...this.data.unheard, step.id]
  }

  /** Drops what an earlier attempt left behind, so old and new results never mix. */
  private begin(step: Step): void {
    const { data } = this
    this.unconfirmed.delete(step.id)
    data.unheard = data.unheard.filter((id) => id !== step.id)
    data.clipped = data.clipped.filter((id) => id !== step.id)
    if (!data.ran.includes(step.id)) data.ran = [...data.ran, step.id]
    if (step.test === 'channels' || step.test === 'polarity' || step.test === 'music') data[step.test] = undefined
    else if (step.test !== 'check' && step.position !== 'center') {
      data.sides = { ...data.sides, [step.position]: { ...data.sides[step.position], [step.test]: undefined } }
    }
  }

  /** Analyses one recording of a step and stores the result. */
  take(step: Step, rec: Float32Array, stim: Stimulus, maxDelay: number): Outcome {
    const { profile, data } = this
    const sr = stim.sr
    const store = (r: SideResult) => {
      const side = step.position as Side
      data.sides = { ...data.sides, [side]: { ...data.sides[side], ...r } }
    }
    const marked = stim.markerAt > 0
    const { delay, confidence } = marked ? locate(rec, stim, maxDelay) : { delay: 0, confidence: Infinity }
    const heard = confidence >= HEARD
    const clipped = peak(rec) >= 0.985
    const amb = this.ambient

    if (step.test === 'check') {
      if (!heard) return { heard, clipped, confirm: false }
      if (step.position === 'center') this.calibrate('center', readCentre(rec, stim, delay, amb), null)
      else {
        const { reading, ambient } = readLevelCheck(rec, stim, delay)
        this.calibrate(step.position, reading, ambient)
      }
      return { heard, clipped, confirm: false }
    }

    const first = this.unconfirmed.get(step.id)
    if (first && heard) {
      this.unconfirmed.delete(step.id)
      store({ tones: confirmTones(first, analyseTones(rec, stim, profile.tones, delay, amb)) })
      return { heard, clipped, confirm: false }
    }
    if (first) return { heard, clipped, confirm: true }

    this.begin(step)
    if (step.test === 'idle') {
      const from = Math.max(0, stim.bodyAt + delay)
      this.ambient = rec.slice(from, from + stim.bodyLength)
      store({ idle: analyseIdle(this.ambient, sr) })
      return { heard: true, clipped: false, confirm: false }
    }
    if (!heard) data.unheard = [...data.unheard, step.id]
    if (clipped) data.clipped = [...data.clipped, step.id]
    if (!heard) return { heard, clipped, confirm: false }

    switch (step.test) {
      case 'channels':
        data.channels = analyseChannels(rec, stim, delay, amb)
        break
      case 'sweep':
        store({ sweep: analyseSweep(rec, stim, sweepSpec(profile.sweepLow, sr), delay, amb) })
        break
      case 'tones': {
        const tones = analyseTones(rec, stim, profile.tones, delay, amb)
        store({ tones })
        if (!tones.some(hasFault)) break
        this.unconfirmed.set(step.id, tones)
        return { heard, clipped, confirm: true }
      }
      case 'level':
        store({ level: analyseLevel(rec, stim, profile.levelTones, delay, amb) })
        break
      case 'polarity':
        data.polarity = analysePolarity(rec, stim, delay, amb)
        break
      case 'music':
        data.music = analyseMusic(rec, stim, delay)
        break
    }
    return { heard, clipped, confirm: false }
  }
}

/** Compares the two speakers from between them. */
export function readCentre(rec: Float32Array, stim: Stimulus, delay: number, ambient: Float32Array | null): Reading {
  const { leftDb, rightDb, roomDb } = analyseChannels(rec, stim, delay, ambient)
  return { levelDb: Math.max(leftDb, rightDb), roomDb, peak: peak(rec), offCentreDb: leftDb - rightDb }
}
