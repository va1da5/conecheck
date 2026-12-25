import { useEffect, useRef, useState } from 'react'
import type { Rig } from './audio/rig.ts'
import { SimRig } from './audio/simRig.ts'
import { WebRig } from './audio/webRig.ts'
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

/** A session stays open behind its report, so single tests can be repeated. */
interface Live {
  setup: SetupValues
  session: Session
  answers?: Record<string, Answer>
  reportId?: string
}

type Screen =
  | { name: 'home' | 'setup' | 'player' | 'listen' }
  | { name: 'connect'; setup: SetupValues }
  | { name: 'test' | 'checklist'; live: Live }
  | { name: 'report'; id: string; live?: Live }

export default function App() {
  const [screen, setScreen] = useState<Screen>({ name: 'home' })
  const [reports, setReports] = useState<Report[]>(loadReports)
  const [storageFailed, setStorageFailed] = useState(false)
  const rig = useRef<Rig | null>(null)
  const closed = useRef(new WeakSet<Session>())

  const go = (next: Screen) => {
    setScreen(next)
    window.scrollTo(0, 0)
  }
  const releaseRig = () => {
    rig.current?.close()
    rig.current = null
  }
  const home = () => {
    if ('live' in screen && screen.live) closed.current.add(screen.live.session)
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
      live: {
        setup: { name: `Demo: ${demo.title.toLowerCase()}`, kind, connection, twoPhones: false },
        session: new Session(rig.current, PROFILES[kind]),
      },
    })
  }

  const finish = (live: Live, answers: Record<string, Answer>) => {
    const { setup, session, reportId } = live
    const report = makeReport(session.data, setup.kind, setup.connection, setup.name, session.rig.kind === 'demo', answers, reportId)
    save([report, ...reports.filter((r) => r.id !== report.id)])
    // Reading the result usually means the phone was picked up.
    session.at = null
    go({ name: 'report', id: report.id, live: { ...live, answers, reportId: report.id } })
  }

  const reconnect = async ({ setup, session }: Live) => {
    releaseRig()
    const fresh = await WebRig.create(setup.twoPhones ? 'recorder' : 'device')
    // The session may have been closed while the microphone was starting.
    if (closed.current.has(session)) return fresh.close()
    rig.current = fresh
    session.attach(fresh)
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
        onDone={(r, reading, ambient) => {
          const session = new Session(r, PROFILES[screen.setup.kind])
          session.calibrate(session.profile.stereo ? 'left' : 'front', reading, ambient)
          go({ name: 'test', live: { setup: screen.setup, session } })
        }} />
    case 'test':
      return <TestRun session={screen.live.session} onCancel={home} onReconnect={() => reconnect(screen.live)}
        onDone={() => (screen.live.answers ? finish(screen.live, screen.live.answers) : go({ name: 'checklist', live: screen.live }))} />
    case 'checklist':
      return <Checklist kind={screen.live.setup.kind} onDone={(answers) => finish(screen.live, answers)} />
    case 'report': {
      const report = reports.find((r) => r.id === screen.id)
      if (!report) return null
      const { live } = screen
      return <ReportView report={report} others={reports.filter((r) => r.id !== report.id && r.kind === report.kind && !r.demo)}
        storageFailed={storageFailed} onClose={home}
        onRepeat={live && (() => go({ name: 'test', live }))}
        onDelete={() => { save(reports.filter((r) => r.id !== report.id)); home() }} />
    }
    case 'player':
      return <PlayerScreen onClose={home} />
    case 'listen':
      return <Listen onClose={home} />
  }
}
