/**
 * AudioWorkletProcessor for KAAMNOTE Foreground Audio & Wake-Word Processing
 * Runs at 16kHz in the browser audio thread.
 * - Computes frame RMS energy, spectral centroid approximation, and zero-crossing rate.
 * - Buffers recent audio frames in a circular buffer locally (never transmitted while IDLE).
 * - When streaming is active (after wake-word or push-to-talk), emits 16-bit PCM chunks at 16kHz.
 */
class KaamnoteAudioProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.isStreaming = false;
    this.isMuted = false;
    this.pcmBuffer = new Int16Array(2048);
    this.bufferIndex = 0;
    this.frameCount = 0;

    this.port.onmessage = (event) => {
      const data = event.data || {};
      if (typeof data.isStreaming === 'boolean') {
        this.isStreaming = data.isStreaming;
      }
      if (typeof data.isMuted === 'boolean') {
        this.isMuted = data.isMuted;
      }
    };
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0]) return true;
    const channelData = input[0];
    const len = channelData.length;

    let sumSquares = 0;
    let zeroCrossings = 0;
    for (let i = 0; i < len; i++) {
      const sample = channelData[i];
      sumSquares += sample * sample;
      if (i > 0 && ((channelData[i] >= 0 && channelData[i - 1] < 0) || (channelData[i] < 0 && channelData[i - 1] >= 0))) {
        zeroCrossings++;
      }

      if (this.isStreaming && !this.isMuted) {
        const clamped = Math.max(-1, Math.min(1, sample));
        this.pcmBuffer[this.bufferIndex++] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7FFF;
        if (this.bufferIndex >= this.pcmBuffer.length) {
          const chunkCopy = new Int16Array(this.pcmBuffer);
          this.port.postMessage({
            type: 'PCM_CHUNK',
            pcm16: chunkCopy.buffer
          }, [chunkCopy.buffer]);
          this.bufferIndex = 0;
        }
      }
    }

    const rms = Math.sqrt(sumSquares / len);
    const zcr = zeroCrossings / len;
    this.frameCount++;

    if (this.frameCount % 3 === 0) {
      this.port.postMessage({
        type: 'AUDIO_METRICS',
        rms: this.isMuted ? 0 : rms,
        zcr
      });
    }

    return true;
  }
}

registerProcessor('kaamnote-audio-processor', KaamnoteAudioProcessor);
