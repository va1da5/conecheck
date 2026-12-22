import type { Stimulus } from '../dsp/signals.ts'
import { AbortedError } from './rig.ts'
import type { Meter, Rig, RunOptions } from './rig.ts'

interface AudioSessionLike {
  type: string
}

const audioSession = () => (navigator as Navigator & { audioSession?: AudioSessionLike }).audioSession

/** Two-phone mode: time allowed for pressing play on the other phone. */
export const RECORDER_SLACK = 12

const HEADSET_MIC = /bluetooth|airpod|headset|hands-?free|buds|headphone/i
const PHONE_MIC = /iphone|ipad|built-?in|internal|speakerphone|phone mic|macbook/i

function constraints(deviceId?: string): MediaStreamConstraints {
  return {
    audio: {
      // These clean up speech by removing exactly what this app needs to measure.
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
      channelCount: 1,
      ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
    },
  }
}

async function openMic(): Promise<MediaStream> {
  const stream = await navigator.mediaDevices.getUserMedia(constraints())
  // A Bluetooth speaker with its own mic can be picked as the input, which would also
  // force it into low-quality call mode. Prefer the phone's own mic.
  try {
    const label = stream.getAudioTracks()[0].label
    const inputs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput')
    const own = inputs.find((d) => PHONE_MIC.test(d.label) && !HEADSET_MIC.test(d.label))
    if (own && !PHONE_MIC.test(label)) {
      stream.getTracks().forEach((t) => t.stop())
      return await navigator.mediaDevices.getUserMedia(constraints(own.deviceId))
    }
  } catch {
    if (!stream.active) return navigator.mediaDevices.getUserMedia(constraints())
  }
  return stream
}

export function micErrorText(err: unknown): string {
  const name = err instanceof Error ? err.name : ''
  if (!window.isSecureContext) return 'The microphone only works when this page is opened over HTTPS.'
  if (name === 'NotAllowedError') return 'Microphone access was blocked. Allow it in your browser settings for this site, then try again.'
  if (name === 'NotFoundError') return 'No microphone was found on this device.'
  if (name === 'NotReadableError') return 'Another app is using the microphone. Close it, then try again.'
  return `The microphone could not be started${err instanceof Error && err.message ? `: ${err.message}` : '.'}`
}

export class WebRig implements Rig {
  readonly kind: 'device' | 'recorder'
  readonly sampleRate: number
  readonly micLabel: string
  readonly maxDelay: number
  private ctx: AudioContext
  private stream: MediaStream
  private node: AudioWorkletNode
  private loop: AudioBufferSourceNode | null = null
  private sink: ((block: Float32Array, start: number) => void) | null = null
  private meter: ((m: Meter) => void) | null = null
  private meterState = { x: 0, y: 0, pow: 0 }
  private wake: WakeLockSentinel | null = null

  private constructor(ctx: AudioContext, stream: MediaStream, node: AudioWorkletNode, kind: 'device' | 'recorder') {
    this.ctx = ctx
    this.stream = stream
    this.node = node
    this.kind = kind
    this.sampleRate = ctx.sampleRate
    this.micLabel = stream.getAudioTracks()[0].label
    this.maxDelay = kind === 'recorder' ? RECORDER_SLACK : 1.1
    node.port.onmessage = (e: MessageEvent<{ block: Float32Array; start: number }>) => {
      this.sink?.(e.data.block, e.data.start)
      if (this.meter) this.updateMeter(e.data.block)
    }
    document.addEventListener('visibilitychange', this.keepAwake)
    void this.keepAwake()
  }

  static async create(kind: 'device' | 'recorder'): Promise<WebRig> {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser does not offer microphone access here.')
    // Moving the session type from auto to play-and-record makes iOS choose its output
    // again, which can bring sound back to the speaker after the mic opens.
    const session = audioSession()
    if (session) session.type = 'auto'
    const stream = await openMic()
    let ctx: AudioContext | null = null
    try {
      if (session) session.type = 'play-and-record'
      ctx = new AudioContext({ latencyHint: 'playback' })
      await ctx.resume()
      await ctx.audioWorklet.addModule(`${import.meta.env.BASE_URL}recorder-worklet.js`)
      const node = new AudioWorkletNode(ctx, 'recorder', { numberOfInputs: 1, numberOfOutputs: 1 })
      ctx.createMediaStreamSource(stream).connect(node)
      // The node is silent, but some browsers only run nodes that reach the output.
      node.connect(ctx.destination)
      if (kind === 'device') WebRig.keepLinkOpen(ctx)
      return new WebRig(ctx, stream, node, kind)
    } catch (err) {
      stream.getTracks().forEach((t) => t.stop())
      void ctx?.close()
      if (session) session.type = 'auto'
      throw err
    }
  }

  /** Inaudible noise: stops Bluetooth links sleeping and cutting off the start of a test. */
  private static keepLinkOpen(ctx: AudioContext): void {
    const buf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate)
    const data = buf.getChannelData(0)
    for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * 1e-4
    const src = ctx.createBufferSource()
    src.buffer = buf
    src.loop = true
    src.connect(ctx.destination)
    src.start()
  }

  private keepAwake = async () => {
    if (document.visibilityState !== 'visible') return
    try {
      this.wake = (await navigator.wakeLock?.request('screen')) ?? null
    } catch {
      // Battery saver can refuse this. The test still works while the screen is on.
    }
  }

  private updateMeter(block: Float32Array): void {
    const m = this.meterState
    const k = 1 - (2 * Math.PI * 150) / this.sampleRate
    let pow = 0
    let peak = 0
    for (const v of block) {
      m.y = k * (m.y + v - m.x)
      m.x = v
      pow += m.y * m.y
      peak = Math.max(peak, Math.abs(v))
    }
    m.pow += 0.25 * (pow / block.length - m.pow)
    this.meter?.({ level: 10 * Math.log10(m.pow + 1e-12), peak })
  }

  onMeter(cb: ((m: Meter) => void) | null): void {
    this.meter = cb
  }

  private play(l: Float32Array, r: Float32Array, at: number, loop = false): AudioBufferSourceNode {
    const buf = this.ctx.createBuffer(2, l.length, this.sampleRate)
    buf.getChannelData(0).set(l)
    buf.getChannelData(1).set(r)
    const src = this.ctx.createBufferSource()
    src.buffer = buf
    src.loop = loop
    src.connect(this.ctx.destination)
    src.start(at)
    return src
  }

  startLoop(l: Float32Array, r: Float32Array): void {
    this.stopLoop()
    if (this.kind === 'device') this.loop = this.play(l, r, 0, true)
  }

  stopLoop(): void {
    this.loop?.stop()
    this.loop = null
  }

  async run(stim: Stimulus, { signal, onProgress }: RunOptions): Promise<Float32Array> {
    if (signal?.aborted) throw new AbortedError()
    this.stopLoop()
    if (this.ctx.state !== 'running') await this.ctx.resume()
    const t0 = this.ctx.currentTime + 0.3
    const first = Math.round(t0 * this.sampleRate)
    // The idle recording has no chirp to wait for, so it needs no slack.
    const slack = this.kind === 'recorder' && stim.markerAt > 0 ? RECORDER_SLACK : 0
    const total = stim.l.length + Math.floor(slack * this.sampleRate)
    const out = new Float32Array(total)
    const src = this.kind === 'device' ? this.play(stim.l, stim.r, t0) : null

    return new Promise((resolve, reject) => {
      let lastBlock = performance.now()
      const finish = (err?: Error) => {
        clearInterval(watchdog)
        signal?.removeEventListener('abort', onAbort)
        this.sink = null
        src?.stop()
        if (err) reject(err)
        else resolve(out)
      }
      const onAbort = () => finish(new AbortedError())
      const watchdog = setInterval(() => {
        const ended = this.stream.getAudioTracks()[0].readyState === 'ended'
        if (ended || performance.now() - lastBlock > 3000) {
          finish(new Error('Recording was interrupted, for example by a call, a locked screen or a lost connection. Run this step again.'))
        }
      }, 500)
      signal?.addEventListener('abort', onAbort)
      this.sink = (block, start) => {
        lastBlock = performance.now()
        const at = start - first
        for (let i = Math.max(0, -at); i < block.length && at + i < total; i++) out[at + i] = block[i]
        onProgress?.(Math.min(1, Math.max(0, (at + block.length) / total)))
        if (at + block.length >= total) finish()
      }
    })
  }

  close(): void {
    this.stopLoop()
    this.meter = null
    document.removeEventListener('visibilitychange', this.keepAwake)
    void this.wake?.release()
    this.stream.getTracks().forEach((t) => t.stop())
    this.node.disconnect()
    void this.ctx.close()
    const session = audioSession()
    if (session) session.type = 'auto'
  }
}

/** Plays test sounds without touching the mic, for the player phone and the listening tool. */
export class Player {
  readonly ctx: AudioContext
  private src: AudioBufferSourceNode | null = null

  constructor() {
    const session = audioSession()
    if (session) session.type = 'playback'
    this.ctx = new AudioContext()
    void this.ctx.resume()
  }

  play(l: Float32Array, r: Float32Array, loop: boolean, onEnd: () => void): void {
    this.stop()
    const buf = this.ctx.createBuffer(2, l.length, this.ctx.sampleRate)
    buf.getChannelData(0).set(l)
    buf.getChannelData(1).set(r)
    const src = this.ctx.createBufferSource()
    src.buffer = buf
    src.loop = loop
    src.connect(this.ctx.destination)
    src.onended = () => {
      if (this.src === src) {
        this.src = null
        onEnd()
      }
    }
    src.start()
    this.src = src
  }

  stop(): void {
    const s = this.src
    this.src = null
    s?.stop()
  }

  close(): void {
    this.stop()
    void this.ctx.close()
    const session = audioSession()
    if (session) session.type = 'auto'
  }
}
