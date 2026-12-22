import { useEffect, useRef, useState } from 'react'
import { Choice } from './Choice.tsx'
import { Page } from './Page.tsx'

interface Tone {
  ctx: AudioContext
  osc: OscillatorNode
  gain: GainNode
  pan: StereoPannerNode
}

type Side = 'both' | 'left' | 'right'
const PAN: Record<Side, number> = { both: 0, left: -1, right: 1 }

const PRESETS = [
  { f: 50, text: 'Deep bass: listen for flapping and rattles' },
  { f: 200, text: 'Upper bass: listen for buzz' },
  { f: 1000, text: 'Midrange: should be a pure whistle' },
  { f: 5000, text: 'Tweeter: put an ear near it, it should be steady' },
  { f: 12000, text: 'High treble: many adults hear this faintly' },
]

export function Listen({ onClose }: { onClose: () => void }) {
  const [freq, setFreq] = useState(200)
  const [side, setSide] = useState<Side>('both')
  const [on, setOn] = useState(false)
  const tone = useRef<Tone | null>(null)

  const stop = () => {
    const t = tone.current
    tone.current = null
    setOn(false)
    if (!t) return
    t.gain.gain.setTargetAtTime(0, t.ctx.currentTime, 0.02)
    setTimeout(() => void t.ctx.close(), 150)
  }
  useEffect(() => () => void tone.current?.ctx.close(), [])

  const level = (f: number) => (f > 2000 ? 0.1 : 0.3)
  const start = () => {
    const ctx = new AudioContext()
    const osc = new OscillatorNode(ctx, { frequency: freq })
    const gain = new GainNode(ctx, { gain: 0 })
    const pan = new StereoPannerNode(ctx, { pan: PAN[side] })
    osc.connect(gain).connect(pan).connect(ctx.destination)
    osc.start()
    gain.gain.setTargetAtTime(level(freq), ctx.currentTime, 0.03)
    tone.current = { ctx, osc, gain, pan }
    setOn(true)
  }
  const change = (f: number) => {
    setFreq(f)
    const t = tone.current
    if (!t) return
    t.osc.frequency.setTargetAtTime(f, t.ctx.currentTime, 0.02)
    t.gain.gain.setTargetAtTime(level(f), t.ctx.currentTime, 0.02)
  }
  const changeSide = (s: Side) => {
    setSide(s)
    if (tone.current) tone.current.pan.pan.value = PAN[s]
  }

  return (
    <Page title="Tone generator" onClose={onClose} closeLabel="Close"
      footer={<button type="button" className="primary wide" onClick={on ? stop : start}>{on ? 'Stop' : 'Play tone'}</button>}>
      <p className="readout">{freq >= 1000 ? `${(freq / 1000).toFixed(1)} kHz` : `${freq} Hz`}</p>
      <label className="field">
        <span>Pitch</span>
        <input type="range" min={0} max={1000} value={Math.round((Math.log(freq / 25) / Math.log(18000 / 25)) * 1000)}
          aria-valuetext={`${freq} hertz`} onChange={(e) => change(Math.round(25 * (18000 / 25) ** (Number(e.target.value) / 1000)))} />
      </label>
      <Choice legend="Side" name="side" value={side} onChange={changeSide} options={[
        { value: 'both', title: 'Both' }, { value: 'left', title: 'Left' }, { value: 'right', title: 'Right' },
      ]} />
      <ul className="rows">
        {PRESETS.map((p) => (
          <li key={p.f}><button type="button" onClick={() => change(p.f)}>
            <span className="grow"><strong>{p.f >= 1000 ? `${p.f / 1000} kHz` : `${p.f} Hz`}</strong><small>{p.text}</small></span>
          </button></li>
        ))}
      </ul>
      <p className="note">Start quietly. Loud steady tones, treble above all, can damage a tweeter and your hearing.</p>
    </Page>
  )
}
