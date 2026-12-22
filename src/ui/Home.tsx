import type { Report } from '../engine/verdict.ts'
import { DEMOS } from './demos.ts'
import { Page } from './Page.tsx'
import { StatusIcon } from './StatusIcon.tsx'

interface Props {
  reports: Report[]
  onNew: () => void
  onDemo: (id: string) => void
  onOpen: (id: string) => void
  onPlayer: () => void
  onListen: () => void
}

export function Home({ reports, onNew, onDemo, onOpen, onPlayer, onListen }: Props) {
  return (
    <Page title="ConeCheck">
      <p className="lead">Plays test sounds through a speaker, records them with this phone and looks for faults you might miss by ear.</p>
      <button type="button" className="primary wide" onClick={onNew}>Test a speaker</button>
      <p className="note">Takes about five minutes. Works offline once this page has loaded.</p>

      {reports.length > 0 && (
        <section>
          <h2>Saved results</h2>
          <ul className="rows">
            {reports.map((r) => (
              <li key={r.id}>
                <button type="button" onClick={() => onOpen(r.id)}>
                  <StatusIcon status={r.status} />
                  <span className="grow">
                    <strong>{r.name}</strong>
                    <small>{r.headline} · {new Date(r.date).toLocaleDateString()}</small>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section>
        <h2>Tools</h2>
        <ul className="rows">
          <li><button type="button" onClick={onListen}><span className="grow"><strong>Tone generator</strong><small>Play any pitch and judge by ear</small></span></button></li>
          <li><button type="button" onClick={onPlayer}><span className="grow"><strong>Use as the player phone</strong><small>For testing with two phones</small></span></button></li>
        </ul>
      </section>

      <section>
        <h2>Try a demo</h2>
        <p className="note">Simulated speakers, no sound or microphone. Shows what each fault looks like.</p>
        <div className="chips">
          {DEMOS.map((d) => <button type="button" key={d.id} onClick={() => onDemo(d.id)}>{d.title}</button>)}
        </div>
      </section>
    </Page>
  )
}
