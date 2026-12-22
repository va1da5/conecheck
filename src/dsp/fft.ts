const twiddles = new Map<number, { cos: Float64Array; sin: Float64Array }>()

function twiddle(n: number) {
  let t = twiddles.get(n)
  if (!t) {
    const cos = new Float64Array(n / 2)
    const sin = new Float64Array(n / 2)
    for (let i = 0; i < n / 2; i++) {
      cos[i] = Math.cos((2 * Math.PI * i) / n)
      sin[i] = Math.sin((2 * Math.PI * i) / n)
    }
    t = { cos, sin }
    twiddles.set(n, t)
  }
  return t
}

export function nextPow2(n: number): number {
  let p = 1
  while (p < n) p *= 2
  return p
}

/** In-place radix-2 FFT. The inverse is scaled by 1/n. */
export function fft(re: Float64Array, im: Float64Array, inverse = false): void {
  const n = re.length
  if ((n & (n - 1)) !== 0) throw new Error('FFT length must be a power of two')
  const { cos, sin } = twiddle(n)
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      const tr = re[i]
      re[i] = re[j]
      re[j] = tr
      const ti = im[i]
      im[i] = im[j]
      im[j] = ti
    }
  }
  const sign = inverse ? 1 : -1
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1
    const step = n / len
    for (let i = 0; i < n; i += len) {
      for (let k = 0, t = 0; k < half; k++, t += step) {
        const wr = cos[t]
        const wi = sign * sin[t]
        const a = i + k
        const b = a + half
        const xr = re[b] * wr - im[b] * wi
        const xi = re[b] * wi + im[b] * wr
        re[b] = re[a] - xr
        im[b] = im[a] - xi
        re[a] += xr
        im[a] += xi
      }
    }
  }
  if (inverse) {
    for (let i = 0; i < n; i++) {
      re[i] /= n
      im[i] /= n
    }
  }
}

/** Linear convolution, or cross-correlation when `correlate` is set (index = lag of b in a). */
export function convolve(a: ArrayLike<number>, b: ArrayLike<number>, correlate = false): Float64Array {
  const n = nextPow2(a.length + b.length - 1)
  // Pack both real inputs into one complex transform.
  const re = new Float64Array(n)
  const im = new Float64Array(n)
  for (let i = 0; i < a.length; i++) re[i] = a[i]
  for (let i = 0; i < b.length; i++) im[i] = b[i]
  fft(re, im)
  const pr = new Float64Array(n)
  const pi = new Float64Array(n)
  for (let k = 0; k < n; k++) {
    const m = (n - k) & (n - 1)
    const ar = (re[k] + re[m]) / 2
    const ai = (im[k] - im[m]) / 2
    const br = (im[k] + im[m]) / 2
    const bi = ((re[m] - re[k]) / 2) * (correlate ? -1 : 1)
    pr[k] = ar * br - ai * bi
    pi[k] = ar * bi + ai * br
  }
  fft(pr, pi, true)
  return pr
}

export function hann(n: number): Float64Array {
  const w = new Float64Array(n)
  for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n)
  return w
}

/**
 * Welch power spectrum, scaled so white noise of variance s2 reads s2 in every bin.
 */
export function welch(x: ArrayLike<number>, size = 8192): Float64Array {
  const w = hann(size)
  let ww = 0
  for (const v of w) ww += v * v
  const out = new Float64Array(size / 2 + 1)
  let frames = 0
  for (let s = 0; s + size <= x.length; s += size / 2) {
    const re = new Float64Array(size)
    const im = new Float64Array(size)
    for (let i = 0; i < size; i++) re[i] = x[s + i] * w[i]
    fft(re, im)
    for (let k = 0; k <= size / 2; k++) out[k] += re[k] * re[k] + im[k] * im[k]
    frames++
  }
  if (frames) for (let k = 0; k < out.length; k++) out[k] /= frames * ww
  return out
}
