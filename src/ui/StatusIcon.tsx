import type { Status } from '../engine/verdict.ts'

const LABEL: Record<Status, string> = { fail: 'Fault', warn: 'Check', unknown: 'No result', pass: 'OK' }
const PATH: Record<Status, string> = {
  fail: 'M7 7l6 6M13 7l-6 6',
  warn: 'M10 5.5v5.5M10 14v.2',
  unknown: 'M6.5 10h7',
  pass: 'M6 10.5l2.8 2.8L14 7.5',
}

export function StatusIcon({ status, size = 20 }: { status: Status; size?: number }) {
  return (
    <svg className={`status ${status}`} width={size} height={size} viewBox="0 0 20 20" role="img" aria-label={LABEL[status]}>
      <circle cx="10" cy="10" r="10" />
      <path d={PATH[status]} />
    </svg>
  )
}
