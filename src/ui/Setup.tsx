import { useState } from 'react'
import { PROFILES } from '../engine/profiles.ts'
import type { Connection, SpeakerKind } from '../engine/profiles.ts'
import { Choice } from './Choice.tsx'
import { Page } from './Page.tsx'

export interface SetupValues {
  name: string
  kind: SpeakerKind
  connection: Connection
  twoPhones: boolean
}

export function Setup({ onCancel, onDone }: { onCancel: () => void; onDone: (v: SetupValues) => void }) {
  const [name, setName] = useState('')
  const [kind, setKind] = useState<SpeakerKind>('bookshelf')
  const [connection, setConnection] = useState<Connection>('cable')
  const [phones, setPhones] = useState<'one' | 'two'>('one')

  return (
    <Page title="About the speaker" onClose={onCancel}
      footer={<button type="button" className="primary wide" onClick={() => onDone({ name, kind, connection, twoPhones: phones === 'two' })}>Continue</button>}>
      <label className="field">
        <span>Name</span>
        <input type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="Model or seller" autoComplete="off" />
      </label>
      <Choice legend="Type" name="kind" value={kind} onChange={setKind}
        options={Object.values(PROFILES).map((p) => ({ value: p.id, title: p.name, hint: p.hint }))} />
      <Choice legend="Connection" name="connection" value={connection} onChange={setConnection} options={[
        { value: 'cable', title: 'Cable', hint: 'Most reliable. Use it if the speaker has an AUX input.' },
        { value: 'bluetooth', title: 'Bluetooth', hint: 'Works, but the link can limit treble or drop out.' },
      ]} />
      <Choice legend="Phones" name="phones" value={phones} onChange={setPhones} options={[
        { value: 'one', title: 'This phone plays and records' },
        { value: 'two', title: 'Another phone plays, this one records', hint: 'Use this if sound will not leave this phone while it records. Open this app on both.' },
      ]} />
    </Page>
  )
}
