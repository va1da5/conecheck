import type { Position } from '../audio/rig.ts'
import { meterLevel } from '../dsp/analysis.ts'
import { CHECK_SILENCE, levelNoise } from '../dsp/signals.ts'
import type { Stimulus } from '../dsp/signals.ts'
import { peak } from '../dsp/util.ts'

/** What the microphone hears at one position before the tests run there. */
export interface Calibration {
  /** Level of the check noise in dBFS, or of the louder side at the centre. */
  levelDb: number
  roomDb: number
  peak: number
  /** Level to match: the first speaker checked, at the same volume. */
  targetDb: number | null
  /** Centre only: how much louder left is than right. */
  offCentreDb?: number
}

export type Reading = Omit<Calibration, 'targetDb'>

/** The test sounds should stand this far above the room. */
export const NEEDED_DB = 25
/** Below this the reading is mostly room noise, so nothing should be matched to it. */
export const USABLE_DB = 12
export const TOO_LOUD = 0.7
export const LEVEL_TOLERANCE = 2
const CENTRE_TOLERANCE = 3

export interface Verdict {
  state: 'loud' | 'quiet' | 'off' | 'good'
  text: string
}

const dbs = (v: number) => `${Math.max(1, Math.round(Math.abs(v)))} dB`

/** `lastGap` is how far this position was from the target the last time it was checked. */
export function judgeLevel(c: Calibration, position: Position, lastGap?: number): Verdict {
  if (c.peak > TOO_LOUD) return { state: 'loud', text: 'Too loud for the microphone. Turn it down.' }
  const above = c.levelDb - c.roomDb
  if (c.targetDb === null) {
    if (above >= NEEDED_DB) return { state: 'good', text: 'Good level. Leave the volume alone from now on.' }
    return { state: 'quiet', text: above > USABLE_DB ? 'A bit louder.' : 'Slowly raise the volume.' }
  }
  const gap = c.levelDb - c.targetDb
  if (Math.abs(gap) > LEVEL_TOLERANCE) {
    const amount = `${dbs(gap)} ${gap < 0 ? 'quieter' : 'louder'} than the first check`
    if (lastGap !== undefined && Math.abs(gap - lastGap) <= LEVEL_TOLERANCE) return { state: 'good', text: `Matches the last check here, ${amount}.` }
    const move = gap < 0 ? 'Move a little closer' : 'Move a little back'
    return {
      state: 'off',
      text: position === 'front'
        ? `${amount}. ${move} until it matches.`
        : `${amount}. Check the distance and aim. If both are right, continue: the difference goes in the report.`,
    }
  }
  if (above < NEEDED_DB) return { state: 'quiet', text: 'The level matches, but the room is noisier now. Ask for quiet.' }
  return { state: 'good', text: 'Matches the first check.' }
}

/** `speakerGap` is how much louder the left speaker is than the right at equal distance. */
export function judgeCentre(c: Reading, speakerGap = 0): Verdict {
  if (c.peak > 0.985) return { state: 'loud', text: 'Too loud for the microphone. Move back, still midway.' }
  if (c.levelDb < c.roomDb + 8) return { state: 'quiet', text: 'Too quiet here. Move closer, still midway.' }
  const off = (c.offCentreDb ?? 0) - speakerGap
  if (Math.abs(off) <= CENTRE_TOLERANCE) return { state: 'good', text: 'You are midway between the speakers.' }
  return { state: 'off', text: `The ${off > 0 ? 'left' : 'right'} speaker is ${dbs(off)} too strong here. Move a little to the ${off > 0 ? 'right' : 'left'}.` }
}

const ROOM_SKIP = 0.8

/** Reads the room from a recording of silence. The first moments can hold the tap on the button. */
export const readRoom = (rec: Float32Array, sr: number) => meterLevel(rec.subarray(Math.floor(ROOM_SKIP * sr)), sr)

/** Reads a recorded level check. Also returns its silent part, which later tests use as room noise. */
export function readLevelCheck(rec: Float32Array, stim: Stimulus, delay: number): { reading: Reading; ambient: Float32Array } {
  const { sr } = stim
  const from = Math.max(0, stim.bodyAt + delay)
  const ambient = rec.slice(from, from + Math.floor(CHECK_SILENCE * sr))
  // The phone may still be moving at first, so only the last seconds count.
  const end = from + stim.bodyLength - Math.floor(0.2 * sr)
  const noise = rec.subarray(end - Math.floor(2.5 * sr), end)
  return { reading: { levelDb: meterLevel(noise, sr), roomDb: readRoom(ambient, sr), peak: peak(noise) }, ambient }
}

/** The looping noise for a live check of one speaker. */
export function checkLoop(position: Position, sr: number): [Float32Array, Float32Array] {
  const noise = levelNoise(sr)
  const silent = new Float32Array(noise.length)
  return [position === 'right' ? silent : noise, position === 'left' ? silent : noise]
}
