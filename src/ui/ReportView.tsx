import { useState } from 'react'
import { PROFILES } from '../engine/profiles.ts'
import { reportText } from '../engine/verdict.ts'
import type { Report, SideCurves, Status } from '../engine/verdict.ts'
import { Chart } from './Chart.tsx'
import type { Series } from './Chart.tsx'
import { Page } from './Page.tsx'
import { StatusIcon } from './StatusIcon.tsx'

interface Props {
  report: Report
  others: Report[]
  storageFailed: boolean
  onClose: () => void
  /** Set while the session behind this report is still open. */
  onRepeat?: () => void
  onDelete: () => void
}

const ADVICE: Record<Status, string> = {
  fail: 'At least one test points to a real fault. Follow the advice below to rule out a setup mistake. If the fault stays, ask for a lower price or walk away.',
  warn: 'No clear fault, but some results are unusual. Repeat those tests or listen closely before you pay.',
  unknown: 'Some important tests gave no usable result. Repeat them before you decide.',
  pass: 'Everything measured looks normal. Still play a few songs you know well at the volume you would use at home.',
}

const NAME = { left: 'Left', right: 'Right', front: 'This speaker' }

export function ReportView({ report, others, storageFailed, onClose, onRepeat, onDelete }: Props) {
  const [compareId, setCompareId] = useState('')
  const [shared, setShared] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const other = others.find((o) => o.id === compareId)
  const single = !PROFILES[report.kind].stereo

  const lines = (pick: (c: SideCurves) => Series['points']): Series[] => [
    ...report.curves.map((c) => ({ name: NAME[c.side], points: pick(c) })),
    ...(single && other ? other.curves.slice(0, 1).map((c) => ({ name: other.name === NAME.front ? 'Other' : other.name, points: pick(c) })) : []),
  ]
  const response = lines((c) => c.curve)
  const thd = lines((c) => c.thd.filter((p) => p[2]).map(([f, v]) => [f, v]))

  const share = async () => {
    const text = reportText(report)
    try {
      if (navigator.share) await navigator.share({ title: `Speaker test: ${report.name}`, text })
      else {
        await navigator.clipboard.writeText(text)
        setShared('Copied to the clipboard.')
      }
    } catch (err) {
      if (!(err instanceof Error && err.name === 'AbortError')) setShared('Sharing did not work on this device.')
    }
  }

  const groups: [string, Status[]][] = [['Needs attention', ['fail', 'warn']], ['No result', ['unknown']], ['Passed', ['pass']]]

  return (
    <Page title={report.name} onClose={onClose} closeLabel="Close"
      footer={onRepeat && <button type="button" className="wide" onClick={onRepeat}>Run or repeat a test</button>}>
      <section className={`verdict ${report.status}`}>
        <StatusIcon status={report.status} size={36} />
        <div>
          <h2>{report.headline}</h2>
          <p>{ADVICE[report.status]}</p>
        </div>
      </section>
      <p className="note">
        {report.demo && 'Simulated demo. '}{PROFILES[report.kind].name}, {report.connection === 'bluetooth' ? 'Bluetooth' : 'cable'}, {new Date(report.date).toLocaleString()}
      </p>
      {storageFailed && <p className="alert">This result could not be saved on the phone. Share it to keep a copy.</p>}

      {groups.map(([title, statuses]) => {
        const items = report.checks.filter((c) => statuses.includes(c.status))
        return items.length > 0 && (
          <section key={title}>
            <h2>{title}</h2>
            <ul className="results">
              {items.map((c) => (
                <li key={c.id}>
                  <StatusIcon status={c.status} />
                  <div>
                    <strong>{c.title}</strong>
                    <p>{c.summary}</p>
                    {c.advice && <p className="advice">{c.advice}</p>}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )
      })}

      {response.length > 0 && (
        <section>
          <h2>Measurements</h2>
          {single && others.length > 0 && (
            <label className="field">
              <span>Compare with</span>
              <select value={compareId} onChange={(e) => setCompareId(e.target.value)}>
                <option value="">Nothing</option>
                {others.map((o) => <option key={o.id} value={o.id}>{o.name}, {new Date(o.date).toLocaleDateString()}</option>)}
              </select>
            </label>
          )}
          <Chart title="Frequency response" unit="dB" series={response} yMin={-40} yMax={20} yTicks={[-40, -20, 0, 20]}
            note={single ? 'Loudness at each pitch. The phone and room shape this curve, so look for big holes, not small bumps.' : 'Loudness at each pitch. The two lines should follow each other closely.'} />
          {thd.some((s) => s.points.length > 1) && (
            <Chart title="Distortion" unit="%" series={thd} yMin={0} yMax={20} yTicks={[0, 5, 10, 15, 20]} note="Added overtones at each pitch. Lower is better, and some is normal in deep bass." />
          )}
        </section>
      )}

      <p className="note">A phone microphone finds differences and clear faults well, but it is not a calibrated instrument. Limits here are practical estimates, not a guarantee.</p>
      <div className="buttons">
        <button type="button" className="primary" onClick={() => void share()}>Share result</button>
        {confirmDelete
          ? <button type="button" className="danger" onClick={onDelete}>Delete for good</button>
          : <button type="button" onClick={() => setConfirmDelete(true)}>Delete</button>}
      </div>
      <p className="note" role="status">{shared}</p>
    </Page>
  )
}
