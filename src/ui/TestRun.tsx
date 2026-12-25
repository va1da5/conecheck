import { useEffect, useMemo, useRef, useState } from 'react'
import { AbortedError } from '../audio/rig.ts'
import type { Position } from '../audio/rig.ts'
import { micErrorText } from '../audio/webRig.ts'
import { CueListener } from '../dsp/cues.ts'
import { judgeCentre, judgeLevel } from '../engine/calibration.ts'
import { buildGroups, checkStep, cuedStimulus, stepForCode } from '../engine/runner.ts'
import type { Session, Step } from '../engine/runner.ts'
import { LevelCheck } from './LevelCheck.tsx'
import { LevelMeter } from './LevelMeter.tsx'
import { Page } from './Page.tsx'
import { Placement } from './Placement.tsx'
import { PLACE, placeText, playAllLabel, stepLabel } from './places.ts'
import { useLiveLevel } from './useLiveLevel.ts'

interface Problem {
  text: string
  /** Steps to run again, and what remains if they are left as they are. */
  again: Step[]
  rest: Step[]
  /** Two phones only: nothing at all was heard, which can mean a dead speaker. */
  silent?: Step[]
}

type View = { name: 'list' } | { name: 'level'; position: Position; then: Step[] } | { name: 'run' | 'listen'; steps: Step[] }
type Phase = 'waiting' | 'playing' | 'analysing' | 'repeating'

/** Two phones: how long to wait for the next sound before giving up. */
const PATIENCE_MS = 25000

/** Part of a level check that is silence, plus time for the meter to fill. */
const CHECK_NOISE_FROM = 0.4

const STATE_TEXT = { done: 'Done', unheard: 'Not heard', clipped: 'Too loud', confirm: 'Play again to confirm' }

interface Props {
  session: Session
  onCancel: () => void
  onDone: () => void
  onReconnect: () => Promise<void>
}

export function TestRun({ session, onCancel, onDone, onReconnect }: Props) {
  const { profile, rig } = session
  const groups = useMemo(() => buildGroups(profile), [profile])
  const [view, setView] = useState<View>({ name: 'list' })
  const [current, setCurrent] = useState<Step | null>(null)
  const [phase, setPhase] = useState<Phase>('waiting')
  const [progress, setProgress] = useState(0)
  const [problem, setProblem] = useState<Problem | null>(null)
  const [notice, setNotice] = useState('')
  /** Steps finished since the current run began. */
  const [fresh, setFresh] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [, refresh] = useState(0)
  const stopRef = useRef<(() => void) | null>(null)
  const alive = useRef(true)
  const twoPhones = rig.kind === 'recorder'
  const live = useLiveLevel(rig, view.name === 'listen' && current?.test === 'check' && current.position !== 'center')

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      stopRef.current?.()
    }
  }, [])

  const show = (next: View) => {
    setView(next)
    window.scrollTo(0, 0)
  }
  const toList = () => {
    stopRef.current?.()
    stopRef.current = null
    setProblem(null)
    setCurrent(null)
    show({ name: 'list' })
  }

  // ---------- one phone ----------

  /** Runs steps in a row until all are done or one needs attention. */
  const runSteps = async (steps: Step[]) => {
    const controller = new AbortController()
    stopRef.current = () => controller.abort()
    setProblem(null)
    setFresh([])
    show({ name: 'run', steps })
    for (let i = 0; i < steps.length; i++) {
      const again = steps.slice(i)
      const rest = steps.slice(i + 1)
      setCurrent(steps[i])
      setProgress(0)
      try {
        const { heard, clipped } = await session.run(steps[i], { signal: controller.signal, onProgress: setProgress, onPhase: setPhase })
        if (controller.signal.aborted) return
        setFresh((ids) => [...ids, steps[i].id])
        if (!heard) return setProblem({ text: 'The test sound was not heard. Check the volume, the connection and the phone position.', again, rest })
        if (clipped) return setProblem({ text: 'The sound overloaded the microphone, which looks like distortion. Stop here, lower the volume and do the level check again.', again, rest })
      } catch (err) {
        if (err instanceof AbortedError || controller.signal.aborted) return
        return setProblem({ text: err instanceof Error ? err.message : 'This test failed.', again, rest })
      }
    }
    toList()
  }

  // ---------- two phones ----------

  /** Follows the cues from the other phone until every wanted step was heard. */
  const listenFor = (steps: Step[]) => {
    if (!rig.listen) return
    setProblem(null)
    setNotice('')
    setCurrent(null)
    setPhase('waiting')
    setFresh([])
    show({ name: 'listen', steps })
    const taken = new Set<string>()
    let sounding = false
    let lastHeard = performance.now()
    let stopped = false

    const missing = () => steps.filter((s) => !taken.has(s.id))
    const end = (p?: Problem) => {
      stop()
      if (p) setProblem(p)
      else toList()
    }
    const giveUp = () => {
      const left = missing()
      end(left.length === steps.length
        ? { text: 'Nothing was heard. Check that the other phone plays through this speaker, that the volume is up and that this phone is in place.', again: steps, rest: [], silent: steps.filter((s) => s.test !== 'check') }
        : { text: `Not heard: ${left.map(stepLabel).join('; ')}. Play each one alone on the other phone.`, again: left, rest: [] })
    }

    const listener = new CueListener(rig.sampleRate, (code) => {
      const hit = stepForCode(code)
      if (!hit) return null
      if (hit.profile.id !== profile.id) {
        setNotice(`The other phone is set to “${hit.profile.name}”. Choose “${profile.name}” there and play again.`)
        return null
      }
      return cuedStimulus(hit.step, profile, rig.sampleRate)
    }, {
      onStart(code) {
        sounding = true
        setCurrent(stepForCode(code)!.step)
        setPhase('playing')
        setProgress(0)
      },
      onProgress: (_, fraction) => setProgress(fraction),
      onEnd(code, rec, stim, complete) {
        const { step } = stepForCode(code)!
        sounding = false
        lastHeard = performance.now()
        setPhase('waiting')
        if (!complete) {
          setNotice(`“${stepLabel(step)}” stopped before its end. Play it again.`)
          return
        }
        setPhase('analysing')
        // Give the screen a moment to update. Audio keeps queueing meanwhile.
        setTimeout(() => {
          if (stopped) return
          session.take(step, rec, stim, 0.1)
          taken.add(step.id)
          lastHeard = performance.now()
          if (!sounding) setPhase('waiting')
          const c = session.data.calibration[step.position]
          if (step.test === 'check' && c) {
            const v = step.position === 'center' ? judgeCentre(c, session.speakerGap()) : judgeLevel(c, step.position)
            setNotice(v.state === 'good' ? '' : v.text)
          }
          setFresh((ids) => [...ids, step.id])
          if (!missing().length) end()
          // The last wanted sound has played, so anything still missing was missed.
          else if (step.id === steps.at(-1)!.id && !sounding) giveUp()
        }, 30)
      },
    })
    const unlisten = rig.listen((block) => {
      if (!stopped) listener.push(block)
    }, (err) => end({ text: err.message, again: missing(), rest: [] }))
    const timer = setInterval(() => {
      if (!sounding && performance.now() - lastHeard > PATIENCE_MS) giveUp()
    }, 1000)
    const stop = () => {
      stopped = true
      clearInterval(timer)
      unlisten()
    }
    stopRef.current = stop
  }

  // ---------- both ----------

  /** Starts steps that share one phone position, after a level check if the phone has moved. */
  const start = async (steps: Step[]) => {
    const { position } = steps[0]
    if (!rig.alive) {
      setBusy(true)
      try {
        await onReconnect()
      } catch (err) {
        if (alive.current) setProblem({ text: micErrorText(err), again: steps, rest: [] })
        return
      } finally {
        if (alive.current) setBusy(false)
      }
      if (!alive.current) return
      // The new microphone arrives with the next render. The next tap starts the test.
      toList()
      setNotice('The microphone was reconnected. Start the test again.')
      return
    }
    setNotice('')
    const ready = session.at === position
    if (twoPhones) return listenFor(ready || steps[0].test === 'check' ? steps : [checkStep(position), ...steps])
    const tests = steps.filter((s) => s.test !== 'check')
    if (ready && tests.length === steps.length) return runSteps(tests)
    setProblem(null)
    show({ name: 'level', position, then: tests })
  }

  if (view.name === 'level') {
    const { position, then } = view
    return (
      <LevelCheck key={position} rig={rig} profile={profile} position={position} title={`Level check: ${PLACE[position].toLowerCase()}`}
        target={session.target(position)} lastGap={session.lastGap(position)} speakerGap={session.speakerGap()} onCancel={toList}
        onVolumeChanged={() => { session.resetLevels(); refresh((n) => n + 1) }}
        onDone={(reading, ambient) => {
          session.calibrate(position, reading, ambient)
          if (then.length) void runSteps(then)
          else toList()
        }} />
    )
  }

  if (view.name === 'run' || view.name === 'listen') {
    const { steps } = view
    const listening = view.name === 'listen'
    const position = current?.position ?? steps[0].position
    const group = groups.find((g) => g.position === steps[0].position)!
    const wholeGroup = steps.length === group.steps.length + 1
    const status = phase === 'waiting' ? 'Listening for the other phone…'
      : phase === 'analysing' ? 'Analysing…'
        : phase === 'repeating' ? 'Something was found. Playing again to confirm.' : current?.about
    const c = session.data.calibration[position]
    return (
      <Page title={PLACE[position]} onClose={toList} closeLabel="Stop"
        footer={problem ? (
          <>
            <button type="button" className="primary" disabled={busy} onClick={() => void start(problem.again)}>{listening ? 'Listen again' : 'Repeat'}</button>
            {problem.silent?.length ? (
              <button type="button" onClick={() => { problem.silent!.forEach((s) => session.markUnheard(s)); toList() }}>Speaker is silent</button>
            ) : <button type="button" onClick={() => (problem.rest.length ? void runSteps(problem.rest) : toList())}>{problem.rest.length ? 'Continue anyway' : 'Back to tests'}</button>}
          </>
        ) : undefined}>
        {rig.kind === 'demo' && <p className="tag">Demo with a simulated speaker</p>}
        <Placement position={position} />
        {problem ? <p className="alert" role="alert">{problem.text}</p> : (
          <>
            {listening && phase === 'waiting' && !steps.some((s) => s.id === current?.id) && (
              <>
                <p className="lead">{placeText(position, profile)}</p>
                <p className="callout">On the other phone, play {wholeGroup
                  ? `“${playAllLabel(group.position)}”`
                  : steps.map((s) => `“${stepLabel(s)}”`).join(', then ')}.</p>
              </>
            )}
            <p className="lead" role="status">{status}</p>
            {live && current && progress > CHECK_NOISE_FROM && (
              <LevelMeter position={current.position} lastGap={session.lastGap(current.position)}
                now={{ ...live, roomDb: c?.roomDb ?? -70, targetDb: session.target(current.position) }} />
            )}
          </>
        )}
        {notice && <p className="callout" role="status">{notice}</p>}
        <ol className="tests">
          {steps.map((s) => {
            const now = s.id === current?.id && !problem && phase !== 'waiting'
            const state = !fresh.includes(s.id) ? undefined : s.test === 'check' ? 'done' : session.state(s.id)
            return (
              <li key={s.id} className={now ? 'now' : state ? 'done' : 'next'} aria-current={now ? 'step' : undefined}>
                <span>{s.title}</span>
                <small>{!now && state ? STATE_TEXT[state] : ''}</small>
                {now && <i style={{ transform: `scaleX(${phase === 'analysing' ? 1 : progress})` }} />}
              </li>
            )
          })}
        </ol>
        <p className="note">Keep quiet and still while a test runs.</p>
      </Page>
    )
  }

  const open = (steps: Step[]) => steps.filter((s) => { const st = session.state(s.id); return !st || st === 'confirm' })
  const next = groups.find((g) => open(g.steps).length > 0)
  const anyDone = session.data.ran.length > 0
  // The player phone sounds a whole group in one go, so the recorder listens for all of it.
  const batch = (g: { position: Position; steps: Step[] }) => {
    const left = open(g.steps)
    if (twoPhones && left.length === g.steps.length) return [checkStep(g.position), ...g.steps]
    return left.length ? left : twoPhones ? [checkStep(g.position), ...g.steps] : g.steps
  }

  const checkState = (position: Position) => {
    const c = session.data.calibration[position]
    if (!c) return 'Runs before the first test here'
    const v = position === 'center' ? judgeCentre(c, session.speakerGap()) : judgeLevel(c, position)
    const result = v.state === 'good' ? 'Level is fine' : v.text
    return session.at === position ? result : `${result.replace(/\.$/, '')}. Runs again, since the phone moved`
  }

  return (
    <Page title="Tests" onClose={onCancel} closeLabel="Quit"
      footer={(
        <>
          {anyDone && <button type="button" className={next ? undefined : 'primary'} onClick={onDone}>See the result</button>}
          {next && (
            <button type="button" className="primary" disabled={busy} onClick={() => void start(batch(next))}>
              {open(next.steps).length === next.steps.length ? 'Start' : 'Continue'}: {PLACE[next.position].toLowerCase()}
            </button>
          )}
        </>
      )}>
      {rig.kind === 'demo' && <p className="tag">Demo with a simulated speaker</p>}
      <p className="lead">Run everything at one position in a row, or tap a single test to run or repeat it.</p>
      {notice && <p className="callout" role="status">{notice}</p>}
      {problem && <p className="alert" role="alert">{problem.text}</p>}
      {groups.map((g) => {
        const left = open(g.steps).length
        return (
          <section key={g.position}>
            <div className="group">
              <h2>{PLACE[g.position]}</h2>
              <button type="button" className="quiet" disabled={busy} onClick={() => void start(batch(g))}>
                {left === 0 ? 'Repeat all' : left === g.steps.length ? 'Run all' : `Run remaining ${left}`}
              </button>
            </div>
            <ul className="rows">
              {[checkStep(g.position), ...g.steps].map((s) => {
                const state = s.test === 'check' ? undefined : session.state(s.id)
                const tried = s.test === 'check' ? session.data.calibration[g.position] : state
                return (
                  <li key={s.id}>
                    <button type="button" disabled={busy} onClick={() => void start([s])}>
                      <span className="grow">
                        <strong>{s.title}</strong>
                        <small>{s.test === 'check' ? checkState(g.position) : state ? STATE_TEXT[state] : s.about}</small>
                      </span>
                      <span className="act">{tried ? 'Repeat' : 'Run'}</span>
                    </button>
                  </li>
                )
              })}
            </ul>
          </section>
        )
      })}
      {Object.keys(session.data.calibration).length > 0 && (
        <section className="card">
          <h2>Changed the volume?</h2>
          <p>Loudness can only be compared at one volume. Results are kept, but every position gets a new level check.</p>
          <button type="button" onClick={() => { session.resetLevels(); setNotice('Levels cleared. The next check sets the new level.') }}>I changed the volume</button>
        </section>
      )}
    </Page>
  )
}
