import { useEffect, useRef, useState } from 'react'
import { Player } from '../audio/webRig.ts'
import { pinkNoise } from '../dsp/signals.ts'
import { PROFILES } from '../engine/profiles.ts'
import type { SpeakerKind } from '../engine/profiles.ts'
import { buildSteps, makeStimulus } from '../engine/runner.ts'
import { Page } from './Page.tsx'

export function PlayerScreen({ onClose }: { onClose: () => void }) {
  const [kind, setKind] = useState<SpeakerKind>('bookshelf')
  const [playing, setPlaying] = useState('')
  const player = useRef<Player | null>(null)
  const profile = PROFILES[kind]
  const steps = buildSteps(profile).filter((s) => s.test !== 'idle')

  useEffect(() => () => {
    player.current?.close()
    player.current = null
  }, [])

  const toggle = (id: string, make: (sr: number) => { l: Float32Array; r: Float32Array }, loop: boolean) => {
    player.current ??= new Player()
    if (playing === id) {
      player.current.stop()
      setPlaying('')
      return
    }
    const { l, r } = make(player.current.ctx.sampleRate)
    player.current.play(l, r, loop, () => setPlaying(''))
    setPlaying(id)
  }

  const row = (id: string, title: string, detail: string, make: Parameters<typeof toggle>[1], loop = false) => (
    <li key={id}>
      <button type="button" aria-pressed={playing === id} onClick={() => toggle(id, make, loop)}>
        <span className="grow"><strong>{title}</strong><small>{detail}</small></span>
        <span className="act">{playing === id ? 'Stop' : 'Play'}</span>
      </button>
    </li>
  )

  return (
    <Page title="Player phone" onClose={onClose} closeLabel="Close">
      <p className="lead">Connect this phone to the speaker. Play each sound when the recording phone asks for it.</p>
      <label className="field">
        <span>Speaker type (same as on the other phone)</span>
        <select value={kind} onChange={(e) => { player.current?.stop(); setPlaying(''); setKind(e.target.value as SpeakerKind) }}>
          {Object.values(PROFILES).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </label>
      <ul className="rows">
        {row('noise', 'Volume noise', 'Repeats until stopped', (sr) => {
          const l = pinkNoise(4, sr, 0.5)
          return { l, r: profile.stereo ? new Float32Array(l.length) : l }
        }, true)}
        {steps.map((s) => row(s.id, `${s.title}${s.channel === 'B' ? '' : `, ${s.position}`}`, s.about, (sr) => makeStimulus(s, profile, sr)))}
      </ul>
    </Page>
  )
}
