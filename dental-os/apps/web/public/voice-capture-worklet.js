/* Microphone capture for the voice agent: downsamples to 16 kHz mono and posts 16-bit PCM
   chunks of about 40 ms to the page (small chunks keep a call responsive), which sends them to the API. Served from /public so the
   page's Content-Security-Policy ('self') allows it. */
class VoiceCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / 16000;
    this.pos = 0;
    this.out = new Int16Array(640);
    this.n = 0;
  }

  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (!ch) return true;
    let level = 0;
    // Simple decimation with averaging over each output sample's window.
    while (this.pos < ch.length) {
      const start = Math.floor(this.pos);
      const end = Math.min(ch.length, Math.floor(this.pos + this.ratio));
      let sum = 0;
      for (let i = start; i < Math.max(end, start + 1); i++) sum += ch[i];
      const v = Math.max(-1, Math.min(1, sum / Math.max(1, end - start)));
      level = Math.max(level, Math.abs(v));
      this.out[this.n++] = v < 0 ? v * 0x8000 : v * 0x7fff;
      if (this.n === this.out.length) {
        this.port.postMessage({ pcm: this.out.buffer, level }, [this.out.buffer]);
        this.out = new Int16Array(640);
        this.n = 0;
        level = 0;
      }
      this.pos += this.ratio;
    }
    this.pos -= ch.length;
    return true;
  }
}

registerProcessor('voice-capture', VoiceCapture);
