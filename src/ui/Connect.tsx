import { useEffect, useRef, useState } from 'react'
import type { Meter, Rig } from '../audio/rig.ts'
import { WebRig, micErrorText } from '../audio/webRig.ts'
import { pinkNoise } from '../dsp/signals.ts'
import { PROFILES } from '../engine/profiles.ts'
import { Page } from './Page.tsx'
import { Placement } from './Placement.tsx'
import type { SetupValues } from './Setup.tsx'

interface Props {
  setup: SetupValues
  onCancel: () => void
  /** Called with null when the current rig must be released before opening another. */
  onRig: (rig: Rig | null) => void
  onDone: (rig: Rig) => void
}

type Stage = 'intro' | 'opening' | 'room' | 'volume'

const NEEDED_DB = 25
const TOO_LOUD = 0.7

export function Connect({ setup, onCancel, onRig, onDone }: Props) {
  const profile = PROFILES[setup.kind]
  const [stage, setStage] = useState<Stage>('intro')
  const [rig, setRig] = useState<Rig | null>(null)
  const [error, setError] = useState('')
  const [wrongOutput, setWrongOutput] = useState(false)
  const [room, setRoom] = useState(-60)
  const [meter, setMeter] = useState<Meter>({ level: -90, peak: 0 })
  const holdPeak = useRef(0)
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
      setStage('room')
    } catch (err) {
      setError(micErrorText(err))
      setStage('intro')
    }
  }

  useEffect(() => {
    if (!rig || stage !== 'room') return
    const seen: number[] = []
    const started = performance.now()
    rig.onMeter((m) => {
      // Skip the first moments: the mic settles and the tap itself makes a sound.
      if (performance.now() - started > 900) seen.push(m.level)
    })
    const t = setTimeout(() => {
      seen.sort((a, b) => a - b)
      setRoom(seen[Math.floor(seen.length / 2)] ?? -60)
      setStage('volume')
    }, 2900)
    return () => {
      clearTimeout(t)
      rig.onMeter(null)
    }
  }, [rig, stage])

  useEffect(() => {
    if (!rig || stage !== 'volume') return
    const noise = pinkNoise(4, rig.sampleRate, 0.5)
    rig.startLoop(noise, profile.stereo ? new Float32Array(noise.length) : noise)
    rig.onMeter((m) => {
      holdPeak.current = Math.max(m.peak, holdPeak.current * 0.97)
      setMeter({ level: m.level, peak: holdPeak.current })
    })
    return () => {
      rig.onMeter(null)
      rig.stopLoop()
    }
  }, [rig, stage, profile])

  const above = meter.level - room
  const tooLoud = meter.peak > TOO_LOUD
  const ready = above >= NEEDED_DB && !tooLoud
  const callQuality = rig !== null && rig.sampleRate < 32000
  const target = profile.stereo ? 'left speaker' : 'speaker'

  if (stage === 'intro' || stage === 'opening') {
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

  if (stage === 'room') {
    return (
      <Page title="Listening to the room" onClose={onCancel}>
        <Placement position={profile.stereo ? 'left' : 'front'} />
        <p className="lead">Keep quiet for three seconds.</p>
      </Page>
    )
  }

  const message = tooLoud ? 'Too loud for the microphone. Turn it down.'
    : ready ? 'Good level. Leave the volume alone from now on.'
      : above > 12 ? 'A bit louder.' : 'Slowly raise the volume.'

  return (
    <Page title="Set the volume" onClose={onCancel}
      footer={<button type="button" className="primary wide" onClick={() => rig && onDone(rig)}>{ready ? 'Continue' : 'Continue anyway'}</button>}>
      <Placement position={profile.stereo ? 'left' : 'front'} />
      <p className="lead">
        {setup.twoPhones ? 'On the other phone, play “Volume noise”. ' : ''}
        Hold the phone about {profile.distance} from the {target}, bottom edge towards it, level with the tweeter.
      </p>
      <div className="meter" role="meter" aria-label="Sound level above room noise" aria-valuemin={0} aria-valuemax={50} aria-valuenow={Math.round(Math.max(0, Math.min(50, above)))}>
        <div className={tooLoud ? 'fill hot' : ready ? 'fill good' : 'fill'} style={{ width: `${Math.max(0, Math.min(100, above * 2))}%` }} />
        <div className="mark" style={{ left: `${NEEDED_DB * 2}%` }} />
      </div>
      <p className="meter-text" role="status">{message}</p>
      <p className="note">
        Aim for a loud conversation, never painful. {above < NEEDED_DB && 'If you cannot reach the mark, move closer or find a quieter room.'}
      </p>

      {callQuality && <p className="alert">The phone switched to Bluetooth call quality, which hides the treble. Use a cable or two phones instead.</p>}

      {!setup.twoPhones && (
        <section className="card">
          <h2>Does the noise come from the speaker?</h2>
          <p>Some phones move sound to their own loudspeaker when the microphone starts.</p>
          {wrongOutput && <p>Still wrong? On iPhone, open Control Centre and choose the speaker as the output. If that fails, use a cable or two phones.</p>}
          <button type="button" onClick={() => { setWrongOutput(true); void open() }}>No, it comes from the phone</button>
        </section>
      )}
      <p className="note">Microphone: {rig?.micLabel || 'default'}, {Math.round((rig?.sampleRate ?? 0) / 100) / 10} kHz</p>
    </Page>
  )
}
