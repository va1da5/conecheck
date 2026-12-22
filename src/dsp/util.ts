export const db = (amp: number) => 20 * Math.log10(Math.max(amp, 1e-12))
export const dbPow = (pow: number) => 10 * Math.log10(Math.max(pow, 1e-24))
export const fromDb = (d: number) => 10 ** (d / 20)

export function rms(x: ArrayLike<number>, from = 0, to = x.length): number {
  from = Math.max(0, Math.floor(from))
  to = Math.min(x.length, Math.floor(to))
  let s = 0
  for (let i = from; i < to; i++) s += x[i] * x[i]
  return Math.sqrt(s / Math.max(1, to - from))
}

export function peak(x: ArrayLike<number>): number {
  let p = 0
  for (let i = 0; i < x.length; i++) p = Math.max(p, Math.abs(x[i]))
  return p
}

export function median(x: ArrayLike<number>): number {
  if (!x.length) return 0
  const s = Float64Array.from(x).sort()
  return s[Math.floor(s.length / 2)]
}

export const mean = (x: number[]) => (x.length ? x.reduce((a, b) => a + b, 0) / x.length : 0)

/** Deterministic noise, so two phones generate the same test sound. */
export function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Magnitude (peak amplitude) of one frequency, Hann weighted. */
export function toneAmp(x: ArrayLike<number>, freq: number, sr: number, from: number, to: number): number {
  from = Math.max(0, Math.floor(from))
  to = Math.min(x.length, Math.floor(to))
  const n = to - from
  if (n < 16) return 0
  const w = (2 * Math.PI * freq) / sr
  let re = 0
  let im = 0
  for (let i = 0; i < n; i++) {
    const v = x[from + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n))
    re += v * Math.cos(w * i)
    im += v * Math.sin(w * i)
  }
  return (4 * Math.hypot(re, im)) / n
}
