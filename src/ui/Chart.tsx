import { useState } from 'react'
import type { PointerEvent } from 'react'

export interface Series {
  name: string
  points: [f: number, value: number][]
}

interface Props {
  title: string
  note: string
  unit: string
  series: Series[]
  yMin: number
  yMax: number
  yTicks: number[]
}

const W = 350
const H = 220
const M = { left: 32, right: 10, top: 10, bottom: 26 }
const F_TICKS = [50, 100, 200, 500, 1000, 2000, 5000, 10000]
const F_MIN = 30
const F_MAX = 20000

const hz = (f: number) => (f >= 1000 ? `${Number((f / 1000).toFixed(1))} kHz` : `${Math.round(f)} Hz`)
const short = (f: number) => (f >= 1000 ? `${f / 1000}k` : `${f}`)
const xOf = (f: number) => M.left + (Math.log(f / F_MIN) / Math.log(F_MAX / F_MIN)) * (W - M.left - M.right)

function nearest(points: Series['points'], f: number): [number, number] | undefined {
  let best: [number, number] | undefined
  for (const p of points) if (!best || Math.abs(Math.log(p[0] / f)) < Math.abs(Math.log(best[0] / f))) best = p
  return best && Math.abs(Math.log2(best[0] / f)) < 0.3 ? best : undefined
}

/** Line chart over frequency, with a crosshair readout and a table of the same numbers. */
export function Chart({ title, note, unit, series, yMin, yMax, yTicks }: Props) {
  const [at, setAt] = useState<number | null>(null)
  const yOf = (v: number) => M.top + ((yMax - Math.max(yMin, Math.min(yMax, v))) / (yMax - yMin)) * (H - M.top - M.bottom)

  const move = (e: PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect()
    const x = ((e.clientX - box.left) / box.width) * W
    const t = Math.max(0, Math.min(1, (x - M.left) / (W - M.left - M.right)))
    setAt(F_MIN * (F_MAX / F_MIN) ** t)
  }
  const readout = at === null ? null : series.map((s) => nearest(s.points, at))
  const tableF = F_TICKS.filter((f) => series.some((s) => nearest(s.points, f)))

  return (
    <figure className="chart">
      <figcaption><strong>{title}</strong><small>{note}</small></figcaption>
      <div className="legend">
        {series.length > 1 && series.map((s, i) => <span key={s.name}><i className={`key s${i + 1}`} />{s.name}{readout?.[i] ? `: ${readout[i][1]} ${unit}` : ''}</span>)}
        {series.length === 1 && readout?.[0] && <span>{readout[0][1]} {unit}</span>}
        <span className="at">{at === null ? 'Touch the chart to read values' : hz(at)}</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${title}. ${note} Numbers are in the table below.`}
        onPointerMove={move} onPointerDown={move} onPointerLeave={() => setAt(null)}>
        {yTicks.map((v) => (
          <g key={v}>
            <line className="grid" x1={M.left} x2={W - M.right} y1={yOf(v)} y2={yOf(v)} />
            <text x={M.left - 6} y={yOf(v) + 4} textAnchor="end">{v}</text>
          </g>
        ))}
        {F_TICKS.map((f) => <text key={f} x={xOf(f)} y={H - 8} textAnchor="middle">{short(f)}</text>)}
        {at !== null && <line className="cross" x1={xOf(at)} x2={xOf(at)} y1={M.top} y2={H - M.bottom} />}
        {series.map((s, i) => (
          <path key={s.name} className={`line s${i + 1}`} d={s.points.map(([f, v], k) => `${k ? 'L' : 'M'}${xOf(f).toFixed(1)} ${yOf(v).toFixed(1)}`).join('')} />
        ))}
        {readout?.map((p, i) => p && <circle key={series[i].name} className={`dot s${i + 1}`} cx={xOf(p[0])} cy={yOf(p[1])} r="5" />)}
      </svg>
      <details>
        <summary>Numbers</summary>
        <table>
          <thead><tr><th scope="col">Frequency</th>{series.map((s) => <th scope="col" key={s.name}>{s.name} ({unit})</th>)}</tr></thead>
          <tbody>{tableF.map((f) => (
            <tr key={f}><th scope="row">{hz(f)}</th>{series.map((s) => <td key={s.name}>{nearest(s.points, f)?.[1] ?? '–'}</td>)}</tr>
          ))}</tbody>
        </table>
      </details>
    </figure>
  )
}
