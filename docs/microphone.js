// Runs beside the page and passes on what the microphone hears.
registerProcessor('microphone', class extends AudioWorkletProcessor {
  constructor() {
    super();
    this.block = new Float32Array(2048);
    this.used = 0;
  }
  process([input]) {
    const samples = input[0];
    if (!samples) return true;
    this.block.set(samples, this.used);
    this.used += samples.length;
    if (this.used >= this.block.length) {
      this.port.postMessage(this.block.slice());
      this.used = 0;
    }
    return true;
  }
});
