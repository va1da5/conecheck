import { useEffect, useState } from 'react'
import type { Rig } from '../audio/rig.ts'
import { dbPow } from '../dsp/util.ts'

const AVERAGE_MS = 1500

/** Level and peak over the last moments, or null until enough was heard. */
export function useLiveLevel(rig: Rig, on: boolean): { levelDb: number; peak: number } | null {
  const [live, setLive] = useState<{ levelDb: number; peak: number } | null>(null)
  useEffect(() => {
    if (!on) return
    const seen: { t: number; pow: number; peak: number }[] = []
    rig.onMeter((m) => {
      const t = performance.now()
      seen.push({ t, pow: 10 ** (m.level / 10), peak: m.peak })
      while (seen[0].t < t - AVERAGE_MS) seen.shift()
      setLive({ levelDb: dbPow(seen.reduce((a, s) => a + s.pow, 0) / seen.length), peak: Math.max(...seen.map((s) => s.peak)) })
    })
    return () => {
      rig.onMeter(null)
      setLive(null)
    }
  }, [rig, on])
  return live
}
