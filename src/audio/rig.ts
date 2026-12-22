import type { Stimulus } from '../dsp/signals.ts'

export type Position = 'left' | 'right' | 'front' | 'center'

export interface RunOptions {
  position: Position
  signal?: AbortSignal
  /** 0 to 1 while the sound plays. */
  onProgress?: (fraction: number) => void
}

export interface Meter {
  /** Smoothed level in dBFS with low rumble removed. */
  level: number
  peak: number
}

/** Something that can play a test sound and record the result. */
export interface Rig {
  readonly kind: 'device' | 'recorder' | 'demo'
  readonly sampleRate: number
  readonly micLabel: string
  /** Longest delay to expect between playing and hearing, in seconds. */
  readonly maxDelay: number
  run(stim: Stimulus, opts: RunOptions): Promise<Float32Array>
  startLoop(l: Float32Array, r: Float32Array): void
  stopLoop(): void
  onMeter(cb: ((m: Meter) => void) | null): void
  close(): void
}

export class AbortedError extends Error {
  constructor() {
    super('Test stopped')
    this.name = 'AbortedError'
  }
}
