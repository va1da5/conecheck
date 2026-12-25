import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { AbortedError } from '../audio/rig.ts'
import type { Position, Rig } from '../audio/rig.ts'
import { HEARD, locate } from '../dsp/analysis.ts'
import { CHECK_SILENCE, channelStimulus, idleStimulus } from '../dsp/signals.ts'
import { checkLoop, judgeCentre, judgeLevel, readRoom } from '../engine/calibration.ts'
import type { Reading } from '../engine/calibration.ts'
import type { Profile } from '../engine/profiles.ts'
import { readCentre } from '../engine/runner.ts'
import { LevelMeter } from './LevelMeter.tsx'
import { Page } from './Page.tsx'
import { Placement } from './Placement.tsx'
import { placeText } from './places.ts'
import { useLiveLevel } from './useLiveLevel.ts'

interface Props {
  rig: Rig
  profile: Profile
  position: Position
  /** Level to match, or null when any good level will do. */
  target: number | null
  lastGap?: number
  /** Centre only: how much louder the left speaker is anyway. */
  speakerGap?: number
  title: string
  children?: ReactNode
  onCancel: () => void
  onVolumeChanged?: () => void
  onDone: (reading: Reading, ambient: Float32Array) => void
}

/** Calibrates one phone position: room noise first, then level or, at the centre, balance. */
export function LevelCheck(props: Props) {
  const { rig, profile, position, target, lastGap, speakerGap, title, children, onCancel, onVolumeChanged, onDone } = props
  const [room, setRoom] = useState<{ db: number; rec: Float32Array } | null>(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [centre, setCentre] = useState<Reading | null>(null)
  const atCentre = position === 'center'
  const live = useLiveLevel(rig, room !== null && !atCentre)

  useEffect(() => {
    const abort = new AbortController()
    const { signal } = abort
    const measure = async () => {
      const rec = await rig.run(idleStimulus(rig.sampleRate, CHECK_SILENCE), { position, signal })
      if (signal.aborted) return
      setRoom({ db: readRoom(rec, rig.sampleRate), rec })
      if (!atCentre) return
      const stim = channelStimulus(rig.sampleRate)
      const both = await rig.run(stim, { position, signal })
      if (signal.aborted) return
      const { delay, confidence } = locate(both, stim, rig.maxDelay)
      if (confidence < HEARD) setError('The test sound was not heard. Check the volume and the connection.')
      else setCentre(readCentre(both, stim, delay, rec))
    }
    measure().catch((err: unknown) => {
      if (!(err instanceof AbortedError)) setError(err instanceof Error ? err.message : 'The check failed.')
    })
    return () => abort.abort()
  }, [rig, position, atCentre, attempt])

  useEffect(() => {
    if (!room || atCentre) return
    rig.startLoop(...checkLoop(position, rig.sampleRate))
    return () => rig.stopLoop()
  }, [rig, room, position, atCentre])

  const again = () => {
    setError('')
    setRoom(null)
    setCentre(null)
    setAttempt(attempt + 1)
  }

  const now = room && live && { ...live, roomDb: room.db, targetDb: target }
  const reading = atCentre ? centre : now
  const verdict = atCentre ? centre && judgeCentre(centre, speakerGap) : now && judgeLevel(now, position, lastGap)

  const footer = error ? <button type="button" className="primary wide" onClick={again}>Try again</button>
    : verdict && reading && room ? (
      <>
        {atCentre && <button type="button" onClick={again}>Check again</button>}
        <button type="button" className="primary" onClick={() => {
          const { levelDb, roomDb, peak, offCentreDb } = reading as Reading
          onDone({ levelDb, roomDb, peak, offCentreDb }, room.rec)
        }}>{verdict.state === 'good' ? 'Continue' : 'Continue anyway'}</button>
      </>
    ) : undefined

  return (
    <Page title={title} onClose={onCancel} footer={footer}>
      <Placement position={position} />
      <p className="lead">{placeText(position, profile)}</p>
      {error ? <p className="alert" role="alert">{error}</p>
        : !room ? <p className="callout" role="status">{rig.kind === 'recorder' ? 'Do not play anything yet. ' : ''}Keep quiet for three seconds while the room is measured.</p>
          : atCentre ? <p className="meter-text" role="status">{verdict?.text ?? 'Comparing left and right…'}</p>
            : (
              <>
                {rig.kind === 'recorder' && <p className="callout">On the other phone, play “Volume noise”.</p>}
                {now && <LevelMeter now={now} position={position} lastGap={lastGap} />}
                {target === null && <p className="note">Aim for a loud conversation, never painful. If you cannot reach the mark, move closer or find a quieter room.</p>}
              </>
            )}
      {onVolumeChanged && target !== null && verdict?.state === 'off' && (
        <section className="card">
          <h2>Did you change the volume?</h2>
          <p>Then this level becomes the new one to match, and the other speaker needs a new check.</p>
          <button type="button" onClick={onVolumeChanged}>Yes, use the new volume</button>
        </section>
      )}
      {room && children}
    </Page>
  )
}
