import { useEffect, useRef, useState } from 'react'
import type { Rig } from '../audio/rig.ts'
import { WebRig, micErrorText } from '../audio/webRig.ts'
import type { Reading } from '../engine/calibration.ts'
import { PROFILES } from '../engine/profiles.ts'
import { LevelCheck } from './LevelCheck.tsx'
import { Page } from './Page.tsx'
import type { SetupValues } from './Setup.tsx'

interface Props {
  setup: SetupValues
  onCancel: () => void
  /** Called with null when the current rig must be released before opening another. */
  onRig: (rig: Rig | null) => void
  onDone: (rig: Rig, reading: Reading, ambient: Float32Array) => void
}

type Stage = 'intro' | 'opening' | 'level'

export function Connect({ setup, onCancel, onRig, onDone }: Props) {
  const profile = PROFILES[setup.kind]
  const [stage, setStage] = useState<Stage>('intro')
  const [rig, setRig] = useState<Rig | null>(null)
  const [error, setError] = useState('')
  const [wrongOutput, setWrongOutput] = useState(false)
  const alive = useRef(true)

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  const open = async () => {
    setError('')
    setStage('opening')
    setRig(null)
    onRig(null)
    try {
      const r = await WebRig.create(setup.twoPhones ? 'recorder' : 'device')
      if (!alive.current) {
        r.close()
        return
      }
      onRig(r)
      setRig(r)
      setStage('level')
    } catch (err) {
      setError(micErrorText(err))
      setStage('intro')
    }
  }

  const callQuality = rig !== null && rig.sampleRate < 32000

  if (!rig || stage !== 'level') {
    return (
      <Page title="Connect" onClose={onCancel}
        footer={<button type="button" className="primary wide" disabled={stage === 'opening'} onClick={() => void open()}>
          {stage === 'opening' ? 'Starting microphone…' : 'Start microphone'}
        </button>}>
        {error && <p className="alert" role="alert">{error}</p>}
        <ol className="steps">
          {setup.twoPhones
            ? <li>Connect the <strong>other</strong> phone to the speaker, open this app on it and choose “Use as the player phone”.</li>
            : <li>Connect this phone to the speaker by {setup.connection === 'bluetooth' ? 'Bluetooth' : 'cable'}.</li>}
          <li>Turn the volume low to begin with. You will raise it in the next step.</li>
          <li>Turn off equalizers, bass boost and “spatial” sound on the phone and speaker, and set tone knobs to the middle.</li>
          <li>Turn on Do Not Disturb, take off a thick phone case and ask for quiet.</li>
        </ol>
        <p className="note">Recordings are analysed on this phone and never leave it.</p>
      </Page>
    )
  }

  return (
    <LevelCheck rig={rig} profile={profile} position={profile.stereo ? 'left' : 'front'} target={null}
      title="Set the volume" onCancel={onCancel} onDone={(reading, ambient) => onDone(rig, reading, ambient)}>
      {callQuality && <p className="alert">The phone switched to Bluetooth call quality, which hides the treble. Use a cable or two phones instead.</p>}

      {!setup.twoPhones && (
        <section className="card">
          <h2>Does the noise come from the speaker?</h2>
          <p>Some phones move sound to their own loudspeaker when the microphone starts.</p>
          {wrongOutput && <p>Still wrong? On iPhone, open Control Centre and choose the speaker as the output. If that fails, use a cable or two phones.</p>}
          <button type="button" onClick={() => { setWrongOutput(true); void open() }}>No, it comes from the phone</button>
        </section>
      )}
      <p className="note">Microphone: {rig.micLabel || 'default'}, {Math.round(rig.sampleRate / 100) / 10} kHz</p>
    </LevelCheck>
  )
}
