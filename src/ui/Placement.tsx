import type { Position } from '../audio/rig.ts'

function Speaker({ x, active }: { x: number; active: boolean }) {
  return (
    <g className={active ? 'on' : undefined} transform={`translate(${x} 8)`}>
      <rect width="46" height="78" rx="4" />
      <circle cx="23" cy="20" r="7" />
      <circle cx="23" cy="51" r="16" />
      <circle cx="23" cy="51" r="6" />
    </g>
  )
}

/** Where to hold the phone. */
export function Placement({ position }: { position: Position }) {
  const phone = { left: 53, right: 187, center: 120, front: 120 }[position]
  const label = {
    left: 'Phone in front of the left speaker', right: 'Phone in front of the right speaker',
    center: 'Phone midway between the speakers', front: 'Phone in front of the speaker',
  }[position]
  return (
    <svg className="placement" viewBox="0 0 240 140" role="img" aria-label={label}>
      {position === 'front' ? <Speaker x={97} active /> : (
        <>
          <Speaker x={30} active={position !== 'right'} />
          <Speaker x={164} active={position !== 'left'} />
        </>
      )}
      <rect className="phone" x={phone - 9} y="100" width="18" height="34" rx="3.5" />
    </svg>
  )
}
