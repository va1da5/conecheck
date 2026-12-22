import { useEffect, useMemo, useRef, useState } from 'react'
import { AbortedError } from '../audio/rig.ts'
import type { Position } from '../audio/rig.ts'
import { buildSteps } from '../engine/runner.ts'
import type { Session, Step } from '../engine/runner.ts'
import { Page } from './Page.tsx'
import { Placement } from './Placement.tsx'

interface Problem {
  text: string
  canKeep: boolean
}

type Phase = 'playing' | 'analysing' | 'repeating'

const PLACE: Record<Position, string> = {
  left: 'Left speaker', right: 'Right speaker', center: 'Between the speakers', front: 'In front of the speaker',
}

export function TestRun({ session, onCancel, onDone }: { session: Session; onCancel: () => void; onDone: () => void }) {
  const { profile, rig } = session
  const steps = useMemo(() => buildSteps(profile), [profile])
  const [index, setIndex] = useState(0)
  const [running, setRunning] = useState(false)
  const [phase, setPhase] = useState<Phase>('playing')
  const [progress, setProgress] = useState(0)
  const [problem, setProblem] = useState<Problem | null>(null)
  const abort = useRef<AbortController | null>(null)
  const twoPhones = rig.kind === 'recorder'

  useEffect(() => () => abort.current?.abort(), [])

  const step = steps[index]
  const group = steps.filter((s) => s.position === step.position)
  const atGroupStart = steps[index - 1]?.position !== step.position

  const advance = (from: number): boolean => {
    if (from + 1 >= steps.length) {
      onDone()
      return false
    }
    setIndex(from + 1)
    return steps[from + 1].position === steps[from].position
  }

  /** Runs steps until the phone has to move, a problem appears, or the other phone is needed. */
  const runFrom = async (start: number) => {
    const controller = new AbortController()
    abort.current = controller
    setProblem(null)
    setRunning(true)
    let i = start
    try {
      for (;;) {
        setProgress(0)
        const { heard, clipped } = await session.run(steps[i], { signal: controller.signal, onProgress: setProgress, onPhase: setPhase })
        if (controller.signal.aborted) return
        if (!heard) {
          setProblem({
            text: twoPhones ? 'The test sound was not heard. Press play on the other phone within a few seconds of starting.' : 'The test sound was not heard. Check the volume, the connection and the phone position.',
            canKeep: true,
          })
          break
        }
        if (clipped) {
          setProblem({ text: 'The sound overloaded the microphone, which looks like distortion. Move back a little and repeat. Changing the volume would mean restarting for a fair comparison.', canKeep: true })
          break
        }
        const more = advance(i)
        i++
        if (!more || (twoPhones && steps[i].test !== 'idle')) break
      }
    } catch (err) {
      if (err instanceof AbortedError) return
      setProblem({ text: err instanceof Error ? err.message : 'This test failed.', canKeep: false })
    }
    setRunning(false)
  }

  const skip = () => {
    setProblem(null)
    const more = advance(index)
    if (more && !twoPhones) void runFrom(index + 1)
  }

  const status = phase === 'analysing' ? 'Analysing…' : phase === 'repeating' ? 'Something was found. Playing again to confirm.' : step.about

  return (
    <Page title={PLACE[step.position]} onClose={onCancel} closeLabel="Stop"
      footer={problem ? (
        <>
          <button type="button" className="primary" onClick={() => void runFrom(index)}>Repeat</button>
          <button type="button" onClick={skip}>{problem.canKeep ? 'Continue anyway' : 'Skip this test'}</button>
        </>
      ) : !running ? (
        <button type="button" className="primary wide" onClick={() => void runFrom(index)}>
          {twoPhones && step.test !== 'idle' ? `Record “${step.title}”` : 'Start'}
        </button>
      ) : undefined}>
      {rig.kind === 'demo' && <p className="tag">Demo with a simulated speaker</p>}
      <Placement position={step.position} />

      {problem ? <p className="alert" role="alert">{problem.text}</p>
        : running ? (
          <div role="status">
            <p className="lead">{status}</p>
            {twoPhones && phase !== 'analysing' && step.test !== 'idle' && (
              <p className="callout">Now play “{step.title}{profile.stereo && step.position !== 'center' && step.test !== 'channels' ? `, ${step.position}` : ''}” on the other phone.</p>
            )}
          </div>
        ) : (
          <p className="lead">
            {atGroupStart ? (step.position === 'center'
              ? 'Hold the phone exactly midway between the speakers. Move them close together if you can.'
              : `Hold the phone about ${profile.distance} from the ${step.position === 'front' ? 'speaker' : `${step.position} speaker`}, bottom edge towards it, level with the tweeter.${step.position === 'right' ? ' Use the same distance as before and leave the volume alone.' : ''} Rest it on something solid if possible.`)
              : `Next: ${step.title}. ${step.about}`}
          </p>
        )}

      <ol className="tests">
        {group.map((s: Step) => {
          const at = steps.indexOf(s)
          const state = at < index ? 'done' : at === index && running ? 'now' : 'next'
          return (
            <li key={s.id} className={state} aria-current={state === 'now' ? 'step' : undefined}>
              <span>{s.title}</span>
              <small>{state === 'done' ? (session.data.unheard.includes(s.id) ? 'Not heard' : 'Done') : ''}</small>
              {state === 'now' && <i style={{ transform: `scaleX(${phase === 'analysing' ? 1 : progress})` }} />}
            </li>
          )
        })}
      </ol>
      <p className="note">Test {index + 1} of {steps.length}. Keep quiet and still while it runs.</p>
    </Page>
  )
}
