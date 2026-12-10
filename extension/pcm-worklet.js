'use strict';
// Rééchantillonnage continu ; l'état traverse les quantum de rendu audio.
class PCMRecorder extends AudioWorkletProcessor {
  constructor() {
    super();
    this.samples = [];
    this.position = 0;
    this.enabled = true;
    this.port.onmessage = ({ data }) => {
      if (data.type === 'pause') this.enabled = !data.value;
      if (data.type === 'flush') {
        this.flush();
        this.port.postMessage({ type: 'flushed' });
      }
    };
  }
  flush() {
    if (!this.samples.length) return;
    const pcm = new Int16Array(this.samples);
    this.samples = [];
    this.port.postMessage({ type: 'pcm', data: pcm.buffer }, [pcm.buffer]);
  }
  process(inputs) {
    const channel = inputs[0]?.[0];
    if (channel && this.enabled) {
      const ratio = sampleRate / 16000;
      for (; this.position < channel.length; this.position += ratio) {
        const n = Math.floor(this.position),
          a = channel[n],
          b = channel[Math.min(n + 1, channel.length - 1)];
        const sample = a + (b - a) * (this.position - n);
        this.samples.push(Math.round(Math.max(-1, Math.min(1, sample)) * 32767));
      }
      this.position -= channel.length;
      if (this.samples.length >= 16000) this.flush();
    }
    return true;
  }
}
registerProcessor('turbo-pcm', PCMRecorder);
