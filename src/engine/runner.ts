import type { Position, Rig } from '../audio/rig.ts'
import {
  HEARD, analyseChannels, analyseIdle, analyseLevel, analyseMusic, analysePolarity, analyseSweep, analyseTones, locate,
} from '../dsp/analysis.ts'
import type {
  ChannelResult, IdleResult, LevelResult, MusicBand, PolarityResult, SweepResult, ToneResult,
} from '../dsp/analysis.ts'
import {
  channelStimulus, idleStimulus, levelStimulus, musicStimulus, polarityStimulus, sweepSpec, sweepStimulus, tonesStimulus,
} from '../dsp/signals.ts'
import type { Channel, Stimulus } from '../dsp/signals.ts'
import { peak } from '../dsp/util.ts'
import type { Profile } from './profiles.ts'

export type TestId = 'idle' | 'channels' | 'sweep' | 'tones' | 'level' | 'polarity' | 'music'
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
  idle: ['Idle noise', 'Listens for hum and hiss while nothing plays. Keep quiet.'],
  channels: ['Left and right', 'Checks that each channel comes from the correct speaker.'],
  sweep: ['Frequency sweep', 'Slides from deep bass to high treble to find weak or dead drivers.'],
  tones: ['Crackle hunt', 'Holds single tones and searches for clicks, buzz and cut-outs.'],
  level: ['Loudness steps', 'Checks that louder input really gives louder sound.'],
  polarity: ['Wiring phase', 'Checks that both woofers push in the same direction.'],
  music: ['Music match', 'Plays a short piece and compares the recording with the original.'],
}

export function buildSteps(p: Profile): Step[] {
  const step = (test: TestId, position: Position, channel: Channel): Step => ({
    id: `${position}-${test}`, test, position, channel, title: ABOUT[test][0], about: ABOUT[test][1],
  })
  if (!p.stereo) return (['idle', 'sweep', 'tones', 'level', 'music'] as const).map((t) => step(t, 'front', 'B'))
  return [
    step('idle', 'left', 'L'), step('channels', 'left', 'B'), step('sweep', 'left', 'L'), step('tones', 'left', 'L'), step('level', 'left', 'L'),
    step('idle', 'right', 'R'), step('sweep', 'right', 'R'), step('tones', 'right', 'R'), step('level', 'right', 'R'),
    step('polarity', 'center', 'B'), step('music', 'center', 'B'),
  ]
}

export function makeStimulus(step: Step, p: Profile, sr: number): Stimulus {
  switch (step.test) {
    case 'idle': return idleStimulus(sr)
    case 'channels': return channelStimulus(sr)
    case 'sweep': return sweepStimulus(sweepSpec(p.sweepLow, sr), sr, step.channel)
    case 'tones': return tonesStimulus(p.tones, sr, step.channel)
    case 'level': return levelStimulus(p.levelTones, sr, step.channel)
    case 'polarity': return polarityStimulus(sr)
    case 'music': return musicStimulus(sr)
  }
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
  /** Steps where the alignment chirp could not be heard. */
  unheard: string[]
  /** Steps where the recording overloaded the microphone. */
  clipped: string[]
  sampleRate: number
}

export const emptyMeasurements = (sampleRate: number): Measurements => ({ sides: {}, unheard: [], clipped: [], sampleRate })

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

/** Holds the results of one test session and the recordings later steps depend on. */
export class Session {
  readonly rig: Rig
  readonly profile: Profile
  data: Measurements
  private ambient: Float32Array | null = null

  constructor(rig: Rig, profile: Profile) {
    this.rig = rig
    this.profile = profile
    this.data = emptyMeasurements(rig.sampleRate)
  }

  async run(step: Step, hooks: StepHooks = {}): Promise<{ heard: boolean; clipped: boolean }> {
    const { rig, profile, data } = this
    const stim = makeStimulus(step, profile, rig.sampleRate)
    data.unheard = data.unheard.filter((id) => id !== step.id)
    data.clipped = data.clipped.filter((id) => id !== step.id)

    const capture = async (phase: 'playing' | 'repeating') => {
      hooks.onPhase?.(phase)
      const rec = await rig.run(stim, { position: step.position, signal: hooks.signal, onProgress: hooks.onProgress })
      hooks.onPhase?.('analysing')
      await breathe()
      return rec
    }

    const rec = await capture('playing')
    const side = (step.position === 'center' ? 'front' : step.position) as Side
    const store = (r: SideResult) => {
      data.sides = { ...data.sides, [side]: { ...data.sides[side], ...r } }
    }
    if (step.test === 'idle') {
      this.ambient = rec
      store({ idle: analyseIdle(rec, rig.sampleRate) })
      return { heard: true, clipped: false }
    }

    const { delay, confidence } = locate(rec, stim, rig.maxDelay)
    const heard = confidence >= HEARD
    const clipped = peak(rec) >= 0.985
    if (!heard) data.unheard = [...data.unheard, step.id]
    if (clipped) data.clipped = [...data.clipped, step.id]
    if (!heard) return { heard, clipped }

    const amb = this.ambient
    switch (step.test) {
      case 'channels':
        data.channels = analyseChannels(rec, stim, delay, amb)
        break
      case 'sweep':
        store({ sweep: analyseSweep(rec, stim, sweepSpec(profile.sweepLow, rig.sampleRate), delay, amb) })
        break
      case 'tones': {
        let tones = analyseTones(rec, stim, profile.tones, delay, amb)
        if (tones.some(hasFault)) {
          const again = await capture('repeating')
          const second = locate(again, stim, rig.maxDelay)
          if (second.confidence >= HEARD) tones = confirmTones(tones, analyseTones(again, stim, profile.tones, second.delay, amb))
        }
        store({ tones })
        break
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
    return { heard, clipped }
  }
}
