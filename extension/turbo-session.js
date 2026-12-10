'use strict';
// Partagé avec la Web App : PCM continu, file bornée, confirmation et fin explicites.
class TurboSession {
  static async open(stream, mode, transport, onEvent) {
    const s = new TurboSession();
    s.transport = transport;
    s.onEvent = onEvent;
    s.seq = 0;
    s.pending = new Set();
    s.closed = false;
    s.result = new Promise((resolve, reject) => {
      s.resolve = resolve;
      s.reject = reject;
    });
    s.result.catch(() => {});
    const ready = new Promise((resolve, reject) => {
      s.ready = resolve;
      s.notReady = reject;
    });
    transport.listen((event) => {
      if (event.type === 'ready') s.ready();
      if (event.type === 'ack') s.pending.delete(event.seq);
      if (event.lag_seconds > 5) onEvent({ type: 'lag', seconds: event.lag_seconds });
      if (event.type === 'partial' || event.type === 'committed') onEvent(event);
      if (event.type === 'final') {
        s.complete = true;
        s.resolve(event);
      }
      if (
        event.type === 'error' ||
        event.error ||
        (event.type === 'closed' && !s.complete && !s.closed)
      ) {
        const error = new Error(event.error || 'Connexion interrompue');
        s.notReady(error);
        s.reject(error);
        onEvent({ type: 'error', error: error.message });
      }
    });
    transport.send({ action: 'start', mode });
    try {
      let timeout;
      try {
        await Promise.race([
          ready,
          new Promise((_, reject) => {
            timeout = setTimeout(() => reject(new Error('Le moteur ne répond pas.')), 90000);
          }),
        ]);
      } finally {
        clearTimeout(timeout);
      }
      s.context = new AudioContext({ sampleRate: 16000 });
      await s.context.audioWorklet.addModule('pcm-worklet.js');
      s.node = new AudioWorkletNode(s.context, 'turbo-pcm');
      s.source = s.context.createMediaStreamSource(stream);
      s.source.connect(s.node);
      s.node.connect(s.context.destination);
      s.node.port.onmessage = ({ data }) => {
        if (data.type === 'flushed') {
          s.flushed?.();
          return;
        }
        if (data.type !== 'pcm' || s.closed) return;
        if (s.pending.size >= 30) {
          s.reject(
            new Error('Le traitement a pris trop de retard. La prise complète reste disponible.'),
          );
          void s.cancel();
          return;
        }
        const bytes = new Uint8Array(data.data);
        let binary = '';
        for (let i = 0; i < bytes.length; i += 8192)
          binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
        const seq = s.seq++;
        s.pending.add(seq);
        transport.send({ action: 'audio', seq, audio: btoa(binary) });
      };
      await s.context.resume();
      return s;
    } catch (error) {
      await s.cancel();
      throw error;
    }
  }
  pause(value) {
    this.pauseChain = (async (previous) => {
      await previous;
      if (value) {
        this.node?.port.postMessage({ type: 'pause', value: true });
        await this.flush();
        this.transport.send({ action: 'pause' });
      } else {
        this.transport.send({ action: 'resume' });
        this.node?.port.postMessage({ type: 'pause', value: false });
      }
    })(this.pauseChain);
    this.pauseChain.catch((error) => this.reject(error));
  }
  async flush() {
    let timeout;
    try {
      await Promise.race([
        new Promise((resolve) => {
          this.flushed = resolve;
          this.node.port.postMessage({ type: 'flush' });
        }),
        new Promise((_, reject) => {
          timeout = setTimeout(() => reject(new Error('Capture audio interrompue.')), 4000);
        }),
      ]);
    } finally {
      clearTimeout(timeout);
    }
  }
  async finish() {
    if (this.closed) throw new Error('Session fermée');
    let timeout;
    try {
      await this.pauseChain;
      await this.flush();
      await this.detach();
      this.transport.send({ action: 'finish' });
      return await Promise.race([
        this.result,
        new Promise((_, reject) => {
          timeout = setTimeout(() => reject(new Error('La finalisation a pris trop de temps.')), 300000);
        }),
      ]);
    } finally {
      clearTimeout(timeout);
      this.closed = true;
      this.transport.close();
      await this.detach();
    }
  }
  async detach() {
    this.source?.disconnect();
    this.node?.disconnect();
    if (this.context && this.context.state !== 'closed') await this.context.close();
  }
  async cancel() {
    if (this.closed) return;
    this.closed = true;
    this.transport.send({ action: 'cancel' });
    this.transport.close();
    await this.detach();
  }
}
