import { useEffect, useRef, useState } from 'react'
import { Player } from '../audio/webRig.ts'
import { levelNoise } from '../dsp/signals.ts'
import { PROFILES } from '../engine/profiles.ts'
import type { SpeakerKind } from '../engine/profiles.ts'
import { buildGroups, checkStep, cuedStimulus } from '../engine/runner.ts'
import type { Step } from '../engine/runner.ts'
import { Page } from './Page.tsx'
import { PLACE, playAllLabel, stepLabel } from './places.ts'

const NOISE = 'noise'

interface RowProps {
  title: string
  detail: string
  /** Started by this row, or sounding as part of a longer run. */
  on: boolean
  sounding: boolean
  onPlay: () => void
  onStop: () => void
}

function Row({ title, detail, on, sounding, onPlay, onStop }: RowProps) {
  return (
    <li>
      <button type="button" aria-pressed={on || sounding} onClick={on ? onStop : onPlay}>
        <span className="grow"><strong>{title}</strong><small>{detail}</small></span>
        <span className="act">{on ? 'Stop' : sounding ? 'Playing' : 'Play'}</span>
      </button>
    </li>
  )
}

export function PlayerScreen({ onClose }: { onClose: () => void }) {
  const [kind, setKind] = useState<SpeakerKind>('bookshelf')
  /** The button that was pressed, and the step that sounds now. */
  const [playing, setPlaying] = useState({ button: '', step: '' })
  const player = useRef<Player | null>(null)
  const profile = PROFILES[kind]

  useEffect(() => () => {
    player.current?.close()
    player.current = null
  }, [])

  const stop = () => {
    player.current?.stop()
    setPlaying({ button: '', step: '' })
  }

  const playSteps = (button: string, steps: Step[]) => {
    const p = (player.current ??= new Player())
    const next = (i: number) => {
      if (i >= steps.length) return stop()
      const { l, r } = cuedStimulus(steps[i], profile, p.ctx.sampleRate)
      setPlaying({ button, step: steps[i].id })
      p.play(l, r, false, () => next(i + 1))
    }
    next(0)
  }

  const playNoise = () => {
    const p = (player.current ??= new Player())
    const l = levelNoise(p.ctx.sampleRate)
    setPlaying({ button: NOISE, step: '' })
    p.play(l, profile.stereo ? new Float32Array(l.length) : l, true, () => {})
  }

  const row = (id: string) => ({ on: playing.button === id, sounding: playing.step === id, onStop: stop })

  return (
    <Page title="Player phone" onClose={onClose} closeLabel="Close">
      <p className="lead">Connect this phone to the speaker. The short beeps around each test tell the recording phone what it hears and when to stop.</p>
      <label className="field">
        <span>Speaker type (same as on the other phone)</span>
        <select value={kind} onChange={(e) => { stop(); setKind(e.target.value as SpeakerKind) }}>
          {Object.values(PROFILES).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </label>
      <ul className="rows">
        <Row {...row(NOISE)} title="Volume noise" detail="Repeats until stopped" onPlay={playNoise} />
      </ul>
      {buildGroups(profile).map(({ position, steps }) => {
        const all = [checkStep(position), ...steps]
        return (
          <section key={position}>
            <h2>{PLACE[position]}</h2>
            <ul className="rows">
              <Row {...row(`all-${position}`)} title={playAllLabel(position)} detail="Level check, then every test below"
                onPlay={() => playSteps(`all-${position}`, all)} />
              {all.map((s) => <Row key={s.id} {...row(s.id)} title={stepLabel(s)} detail={s.about} onPlay={() => playSteps(s.id, [s])} />)}
            </ul>
          </section>
        )
      })}
    </Page>
  )
}
