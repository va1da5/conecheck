// Sends raw microphone samples, stamped with the audio clock, to the page.
class Recorder extends AudioWorkletProcessor {
  constructor() {
    super()
    this.size = 2048
    this.reset()
  }
  reset() {
    this.block = new Float32Array(this.size)
    this.fill = 0
    this.start = 0
  }
  process(inputs) {
    const input = inputs[0] && inputs[0][0]
    if (this.fill === 0) this.start = currentFrame
    if (input) this.block.set(input, this.fill)
    this.fill += input ? input.length : 128
    if (this.fill >= this.size) {
      const { block, start } = this
      this.port.postMessage({ block, start }, [block.buffer])
      this.reset()
    }
    return true
  }
}
registerProcessor('recorder', Recorder)
