import { useState } from 'react'
import type { SpeakerKind } from '../engine/profiles.ts'
import { checklistFor } from '../engine/verdict.ts'
import type { Answer } from '../engine/verdict.ts'
import { Page } from './Page.tsx'

export function Checklist({ kind, onDone }: { kind: SpeakerKind; onDone: (a: Record<string, Answer>) => void }) {
  const [answers, setAnswers] = useState<Record<string, Answer>>({})
  const toggle = (id: string, a: Answer) =>
    setAnswers(({ [id]: old, ...rest }) => (old === a ? rest : { ...rest, [id]: a }))

  return (
    <Page title="Look and touch" footer={<button type="button" className="primary wide" onClick={() => onDone(answers)}>See the result</button>}>
      <p className="lead">A microphone cannot see these. Skip any you cannot check.</p>
      <ul className="checklist">
        {checklistFor(kind).map((c) => (
          <li key={c.id}>
            <strong>{c.title}</strong>
            <p>{c.how}</p>
            <div className="pair" role="group" aria-label={c.title}>
              <button type="button" aria-pressed={answers[c.id] === 'ok'} onClick={() => toggle(c.id, 'ok')}>Fine</button>
              <button type="button" aria-pressed={answers[c.id] === 'bad'} onClick={() => toggle(c.id, 'bad')}>Problem</button>
            </div>
          </li>
        ))}
      </ul>
    </Page>
  )
}
