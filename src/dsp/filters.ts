type Coeffs = [b0: number, b1: number, b2: number, a1: number, a2: number]

function design(kind: 'low' | 'high', freq: number, q: number, sr: number): Coeffs {
  const w = (2 * Math.PI * Math.min(freq, sr * 0.49)) / sr
  const c = Math.cos(w)
  const alpha = Math.sin(w) / (2 * q)
  const a0 = 1 + alpha
  const b1 = kind === 'low' ? 1 - c : -(1 + c)
  const b0 = Math.abs(b1) / 2
  return [b0 / a0, b1 / a0, b0 / a0, (-2 * c) / a0, (1 - alpha) / a0]
}

function biquad(x: Float64Array, [b0, b1, b2, a1, a2]: Coeffs): void {
  let z1 = 0
  let z2 = 0
  for (let i = 0; i < x.length; i++) {
    const v = x[i]
    const y = b0 * v + z1
    z1 = b1 * v - a1 * y + z2
    z2 = b2 * v - a2 * y
    x[i] = y
  }
}

/** Butterworth low/high-pass of even order. Returns a new array. */
export function butter(x: ArrayLike<number>, kind: 'low' | 'high', freq: number, sr: number, order = 8): Float64Array {
  const out = Float64Array.from(x)
  for (let k = 0; k < order / 2; k++) {
    const q = 1 / (2 * Math.cos((Math.PI * (2 * k + 1)) / (2 * order)))
    biquad(out, design(kind, freq, q, sr))
  }
  return out
}
