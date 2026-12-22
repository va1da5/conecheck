import { useEffect, useRef, useState } from 'react'
import type { Rig } from './audio/rig.ts'
import { SimRig } from './audio/simRig.ts'
import { PROFILES } from './engine/profiles.ts'
import type { Connection, SpeakerKind } from './engine/profiles.ts'
import { Session } from './engine/runner.ts'
import { loadReports, storeReports } from './engine/storage.ts'
import { makeReport } from './engine/verdict.ts'
import type { Answer, Report } from './engine/verdict.ts'
import { DEMOS } from './ui/demos.ts'
import { Checklist } from './ui/Checklist.tsx'
import { Connect } from './ui/Connect.tsx'
import { Home } from './ui/Home.tsx'
import { Listen } from './ui/Listen.tsx'
import { PlayerScreen } from './ui/PlayerScreen.tsx'
import { ReportView } from './ui/ReportView.tsx'
import { Setup } from './ui/Setup.tsx'
import type { SetupValues } from './ui/Setup.tsx'
import { TestRun } from './ui/TestRun.tsx'

type Screen =
  | { name: 'home' | 'setup' | 'player' | 'listen' }
  | { name: 'connect'; setup: SetupValues }
  | { name: 'test' | 'checklist'; setup: SetupValues; session: Session }
  | { name: 'report'; id: string }

export default function App() {
  const [screen, setScreen] = useState<Screen>({ name: 'home' })
  const [reports, setReports] = useState<Report[]>(loadReports)
  const [storageFailed, setStorageFailed] = useState(false)
  const rig = useRef<Rig | null>(null)

  const go = (next: Screen) => {
    setScreen(next)
    window.scrollTo(0, 0)
  }
  const releaseRig = () => {
    rig.current?.close()
    rig.current = null
  }
  const home = () => {
    releaseRig()
    go({ name: 'home' })
  }
  const save = (list: Report[]) => {
    setReports(list)
    setStorageFailed(!storeReports(list))
  }

  useEffect(() => releaseRig, [])

  const startDemo = (id: string) => {
    const demo = DEMOS.find((d) => d.id === id)!
    const kind: SpeakerKind = 'bookshelf'
    const connection: Connection = 'cable'
    rig.current = new SimRig(demo.setup)
    go({
      name: 'test',
      setup: { name: `Demo: ${demo.title.toLowerCase()}`, kind, connection, twoPhones: false },
      session: new Session(rig.current, PROFILES[kind]),
    })
  }

  const finish = (setup: SetupValues, session: Session, answers: Record<string, Answer>) => {
    const report = makeReport(session.data, setup.kind, setup.connection, setup.name, session.rig.kind === 'demo', answers)
    save([report, ...reports])
    go({ name: 'report', id: report.id })
  }

  switch (screen.name) {
    case 'home':
      return <Home reports={reports} onNew={() => go({ name: 'setup' })} onDemo={startDemo} onOpen={(id) => go({ name: 'report', id })}
        onPlayer={() => go({ name: 'player' })} onListen={() => go({ name: 'listen' })} />
    case 'setup':
      return <Setup onCancel={home} onDone={(setup) => go({ name: 'connect', setup })} />
    case 'connect':
      return <Connect setup={screen.setup} onCancel={home}
        onRig={(r) => { releaseRig(); rig.current = r }}
        onDone={(r) => go({ name: 'test', setup: screen.setup, session: new Session(r, PROFILES[screen.setup.kind]) })} />
    case 'test':
      return <TestRun session={screen.session} onCancel={home}
        onDone={() => { releaseRig(); go({ ...screen, name: 'checklist' }) }} />
    case 'checklist':
      return <Checklist kind={screen.setup.kind} onDone={(answers) => finish(screen.setup, screen.session, answers)} />
    case 'report': {
      const report = reports.find((r) => r.id === screen.id)
      if (!report) return null
      return <ReportView report={report} others={reports.filter((r) => r.id !== report.id && r.kind === report.kind && !r.demo)}
        storageFailed={storageFailed} onClose={home}
        onDelete={() => { save(reports.filter((r) => r.id !== report.id)); go({ name: 'home' }) }} />
    }
    case 'player':
      return <PlayerScreen onClose={home} />
    case 'listen':
      return <Listen onClose={home} />
  }
}
