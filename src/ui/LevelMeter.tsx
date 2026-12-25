import type { Position } from '../audio/rig.ts'
import { NEEDED_DB, judgeLevel } from '../engine/calibration.ts'
import type { Calibration } from '../engine/calibration.ts'

/** Shows a level against the room, or against the first speaker once there is one to match. */
export function LevelMeter({ now, position, lastGap }: { now: Calibration; position: Position; lastGap?: number }) {
  const { state, text } = judgeLevel(now, position, lastGap)
  const matching = now.targetDb !== null
  const value = matching ? now.levelDb - now.targetDb! : now.levelDb - now.roomDb
  const [min, max, mark] = matching ? [-12, 12, 0] : [0, 50, NEEDED_DB]
  const percent = (v: number) => Math.max(0, Math.min(100, (100 * (v - min)) / (max - min)))
  return (
    <>
      <div className="meter" role="meter" aria-label={matching ? 'Sound level compared with the first check' : 'Sound level above room noise'}
        aria-valuemin={min} aria-valuemax={max} aria-valuenow={Math.round(Math.max(min, Math.min(max, value)))}>
        <div className={state === 'loud' ? 'fill hot' : state === 'good' ? 'fill good' : 'fill'} style={{ width: `${percent(value)}%` }} />
        <div className="mark" style={{ left: `${percent(mark)}%` }} />
      </div>
      <p className="meter-text" role="status">{text}</p>
    </>
  )
}
