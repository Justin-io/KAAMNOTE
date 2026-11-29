import {
  Customer,
  FollowUp,
  LiveVoiceState,
  MicrophonePermissionState,
  ServiceJob,
} from '../types/kaamnote';
import { detectWakePhraseInTranscript } from '../engines/domainEngines';

export interface LiveSessionCallbacks {
  onStateChange: (state: LiveVoiceState) => void;
  onAudioLevelChange: (rms: number) => void;
  onMicPermissionChange?: (perm: MicrophonePermissionState) => void;
  onInputTranscript: (text: string) => void;
  onOutputTranscript: (text: string) => void;
  onToolCall: (name: string, args: Record<string, unknown>, result?: Record<string, unknown>) => void;
  onWakeWordDetected: (remainderCommand: string) => void;
  onDemoSpeechTranscript?: (text: string) => void;
  onError: (message: string) => void;
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return window.btoa(binary);
}

function base64ToInt16Array(base64: string): Int16Array {
  const binary = window.atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Int16Array(bytes.buffer);
}

interface BrowserSpeechRecognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start: () => void;
  stop: () => void;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal?: boolean }> }) => void) | null;
  onerror: ((e: { error?: string }) => void) | null;
  onend: (() => void) | null;
}

function getSpeechRecognitionCtor(): (new () => BrowserSpeechRecognition) | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => BrowserSpeechRecognition;
    webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

export class LiveSessionManager {
  private callbacks: LiveSessionCallbacks;
  private state: LiveVoiceState = 'IDLE';
  private ws: WebSocket | null = null;
  private inputAudioCtx: AudioContext | null = null;
  private outputAudioCtx: AudioContext | null = null;
  private mediaStream: MediaStream | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private nextPlaybackStartTime = 0;
  private activeSourceNodes: Set<AudioBufferSourceNode> = new Set();
  private isMuted = false;
  private pushToTalkActive = false;
  private pushToTalkMode = false;
  private lastWakeActivationMs = 0;
  private wakeWordSensitivity = 0.72;
  private wakeSpeechRec: BrowserSpeechRecognition | null = null;
  private demoSpeechRec: BrowserSpeechRecognition | null = null;
  private isWakeMonitorRunning = false;
  private reconnectAttempts = 0;
  private maxReconnectAttempts = 2;
  private disableReconnect = false;
  private demoAudioMonitorActive = false;

  constructor(callbacks: LiveSessionCallbacks) {
    this.callbacks = callbacks;
  }

  public setState(next: LiveVoiceState) {
    this.state = next;
    this.callbacks.onStateChange(next);
  }

  public getState(): LiveVoiceState {
    return this.state;
  }

  public async checkMicrophonePermission(): Promise<MicrophonePermissionState> {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      this.callbacks.onMicPermissionChange?.('unavailable');
      return 'unavailable';
    }
    try {
      if (navigator.permissions?.query) {
        const res = await navigator.permissions.query({ name: 'microphone' as PermissionName });
        const mapped: MicrophonePermissionState =
          res.state === 'granted' || res.state === 'denied' || res.state === 'prompt'
            ? res.state
            : 'unknown';
        this.callbacks.onMicPermissionChange?.(mapped);
        return mapped;
      }
    } catch {
      // Permissions API optional in some browsers
    }
    this.callbacks.onMicPermissionChange?.('unknown');
    return 'unknown';
  }

  public setWakeWordSensitivity(val: number) {
    this.wakeWordSensitivity = Math.max(0.1, Math.min(1, val));
  }

  public setPushToTalkMode(enabled: boolean) {
    this.pushToTalkMode = enabled;
    if (this.workletNode) {
      this.workletNode.port.postMessage({
        isStreaming: enabled ? this.pushToTalkActive : this.isConnectedState(),
      });
    }
  }

  public setPushToTalkPressed(pressed: boolean) {
    this.pushToTalkActive = pressed;
    if (this.workletNode) {
      this.workletNode.port.postMessage({
        isStreaming: pressed,
      });
    }
    if (pressed && this.isConnectedState()) {
      this.interruptPlayback();
      this.setState('USER_SPEAKING');
    } else if (!pressed && this.isConnectedState()) {
      this.setState('PROCESSING');
    }
  }

  public setMuted(muted: boolean) {
    this.isMuted = muted;
    if (this.workletNode) {
      this.workletNode.port.postMessage({ isMuted: muted });
    }
  }

  private isConnectedState(): boolean {
    return (
      this.state === 'LISTENING' ||
      this.state === 'USER_SPEAKING' ||
      this.state === 'PROCESSING' ||
      this.state === 'ASSISTANT_SPEAKING' ||
      this.state === 'TOOL_EXECUTING'
    );
  }

  /**
   * Starts foreground-only local wake-word monitoring ("Hey KAAMNOTE").
   * Never uploads continuous idle microphone audio to the backend.
   */
  public async startLocalWakeWordMonitor(enabled: boolean): Promise<void> {
    if (!enabled) {
      this.stopLocalWakeWordMonitor();
      return;
    }
    if (this.isWakeMonitorRunning) return;

    const SpeechRecognitionCtor = getSpeechRecognitionCtor();
    if (!SpeechRecognitionCtor) return;

    try {
      const rec = new SpeechRecognitionCtor();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = 'en-IN';

      rec.onresult = (event) => {
        if (this.state !== 'IDLE') return;
        for (let i = 0; i < event.results.length; i++) {
          const item = event.results[i];
          if (item && item[0]) {
            const text = item[0].transcript || '';
            const check = detectWakePhraseInTranscript(
              text,
              this.lastWakeActivationMs,
              Date.now(),
              4000
            );
            if (check.detected) {
              this.lastWakeActivationMs = Date.now();
              this.setState('WAKE_WORD_DETECTED');
              this.callbacks.onWakeWordDetected(check.remainderCommand);
              break;
            }
          }
        }
      };

      rec.onerror = (ev) => {
        if (ev?.error === 'not-allowed' || ev?.error === 'service-not-allowed') {
          this.callbacks.onMicPermissionChange?.('denied');
          this.stopLocalWakeWordMonitor();
        }
      };

      rec.onend = () => {
        if (this.isWakeMonitorRunning && this.state === 'IDLE' && document.visibilityState === 'visible') {
          try {
            rec.start();
          } catch {
            // Ignore restart collision
          }
        }
      };

      this.wakeSpeechRec = rec;
      this.isWakeMonitorRunning = true;
      rec.start();
    } catch {
      this.isWakeMonitorRunning = false;
    }
  }

  public stopLocalWakeWordMonitor(): void {
    this.isWakeMonitorRunning = false;
    if (this.wakeSpeechRec) {
      try {
        this.wakeSpeechRec.stop();
      } catch {
        // Ignore stop errors
      }
      this.wakeSpeechRec = null;
    }
  }

  /**
   * Starts local Demo Mode microphone capture (AudioWorklet waveform + optional browser SpeechRecognition).
   * Never connects to Gemini Live or sends idle audio over the network.
   */
  public async startDemoListeningSession(): Promise<{
    micActive: boolean;
    speechApiSupported: boolean;
    errorMessage?: string;
  }> {
    this.stopLocalWakeWordMonitor();
    this.releaseAudioResources();
    this.setState('LISTENING');

    let micActive = false;
    let errorMessage: string | undefined;

    if (typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia) {
      try {
        this.mediaStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            channelCount: 1,
            sampleRate: 16000,
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
        this.callbacks.onMicPermissionChange?.('granted');
        micActive = true;

        this.inputAudioCtx = new AudioContext({ sampleRate: 16000 });
        await this.inputAudioCtx.audioWorklet.addModule('/kaamnote-audio-worklet.js');
        const source = this.inputAudioCtx.createMediaStreamSource(this.mediaStream);
        this.workletNode = new AudioWorkletNode(this.inputAudioCtx, 'kaamnote-audio-processor');
        this.demoAudioMonitorActive = true;

        this.workletNode.port.onmessage = (event) => {
          const data = event.data;
          if (!data || !this.demoAudioMonitorActive) return;
          if (data.type === 'AUDIO_METRICS') {
            this.callbacks.onAudioLevelChange(data.rms);
            const threshold = 0.045 * (1.3 - this.wakeWordSensitivity);
            if (data.rms > threshold && this.state === 'LISTENING') {
              this.setState('USER_SPEAKING');
            } else if (data.rms < threshold * 0.5 && this.state === 'USER_SPEAKING') {
              this.setState('LISTENING');
            }
          }
        };
        source.connect(this.workletNode);
        this.workletNode.port.postMessage({ isStreaming: false, isMuted: this.isMuted });
      } catch (err) {
        const msg = this.classifyMicError(err);
        errorMessage = msg;
        this.callbacks.onError(msg);
      }
    } else {
      this.callbacks.onMicPermissionChange?.('unavailable');
    }

    const SpeechRecognitionCtor = getSpeechRecognitionCtor();
    if (SpeechRecognitionCtor && (micActive || errorMessage === undefined)) {
      try {
        const rec = new SpeechRecognitionCtor();
        rec.continuous = false;
        rec.interimResults = false;
        rec.lang = 'en-IN';
        rec.onresult = (event) => {
          const lastIdx = event.results.length - 1;
          const result = event.results[lastIdx];
          const text = result?.[0]?.transcript?.trim();
          if (text) {
            this.callbacks.onDemoSpeechTranscript?.(text);
          }
        };
        rec.onerror = (ev) => {
          if (ev?.error === 'not-allowed') {
            this.callbacks.onMicPermissionChange?.('denied');
          }
        };
        rec.onend = () => {
          this.demoSpeechRec = null;
        };
        this.demoSpeechRec = rec;
        rec.start();
      } catch {
        // Browser speech dictation optional in Demo Mode
      }
    }

    return {
      micActive,
      speechApiSupported: Boolean(SpeechRecognitionCtor),
      errorMessage,
    };
  }

  private classifyMicError(err: unknown): string {
    const name = err instanceof DOMException ? err.name : '';
    const msg = err instanceof Error ? err.message : String(err);
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
      this.callbacks.onMicPermissionChange?.('denied');
      return 'Microphone permission denied. Allow microphone access in browser site settings or use quick utterances / text input.';
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      this.callbacks.onMicPermissionChange?.('unavailable');
      return 'No microphone hardware detected. Use quick Malayalam-English utterances or text input.';
    }
    this.callbacks.onMicPermissionChange?.('unknown');
    return `Microphone initialization notice: ${msg}. Continuing with text/prompt input.`;
  }

  public async triggerWakeWordActivation(
    uid: string,
    token: string | null,
    contextData: { customers: Customer[]; jobs: ServiceJob[]; followups: FollowUp[] },
    initialRemainderText?: string,
    liveAiEnabled = false
  ): Promise<void> {
    const now = Date.now();
    if (now - this.lastWakeActivationMs < 2000 && this.isConnectedState()) {
      return;
    }
    this.lastWakeActivationMs = now;
    this.setState('WAKE_WORD_DETECTED');
    if (liveAiEnabled) {
      await this.connectSession(uid, token, contextData, initialRemainderText);
    } else {
      await this.startDemoListeningSession();
    }
  }

  /**
   * Establishes authenticated WebSocket connection to /api/live/ws for Live AI Mode
   * and starts AudioWorklet 16kHz capture.
   */
  public async connectSession(
    uid: string,
    token: string | null,
    contextData: { customers: Customer[]; jobs: ServiceJob[]; followups: FollowUp[] },
    initialPromptText?: string
  ): Promise<void> {
    this.stopLocalWakeWordMonitor();
    this.releaseAudioResources();
    this.disableReconnect = false;
    this.setState('CONNECTING');

    try {
      if (!this.outputAudioCtx || this.outputAudioCtx.state === 'closed') {
        this.outputAudioCtx = new AudioContext({ sampleRate: 24000 });
      }
      if (this.outputAudioCtx.state === 'suspended') {
        await this.outputAudioCtx.resume();
      }
      this.nextPlaybackStartTime = this.outputAudioCtx.currentTime;

      if (typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia) {
        try {
          this.mediaStream = await navigator.mediaDevices.getUserMedia({
            audio: {
              channelCount: 1,
              sampleRate: 16000,
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
            },
          });
          this.callbacks.onMicPermissionChange?.('granted');

          this.inputAudioCtx = new AudioContext({ sampleRate: 16000 });
          await this.inputAudioCtx.audioWorklet.addModule('/kaamnote-audio-worklet.js');

          const source = this.inputAudioCtx.createMediaStreamSource(this.mediaStream);
          this.workletNode = new AudioWorkletNode(
            this.inputAudioCtx,
            'kaamnote-audio-processor'
          );

          this.workletNode.port.onmessage = (event) => {
            const data = event.data;
            if (!data) return;

            if (data.type === 'AUDIO_METRICS') {
              this.callbacks.onAudioLevelChange(data.rms);
              const threshold = 0.045 * (1.3 - this.wakeWordSensitivity);
              if (data.rms > threshold) {
                if (this.state === 'ASSISTANT_SPEAKING') {
                  this.interruptPlayback();
                  this.setState('INTERRUPTED');
                } else if (this.state === 'LISTENING') {
                  this.setState('USER_SPEAKING');
                }
              } else if (this.state === 'USER_SPEAKING' && data.rms < threshold * 0.5) {
                this.setState('LISTENING');
              }
            } else if (data.type === 'PCM_CHUNK' && data.pcm16) {
              if (this.ws && this.ws.readyState === WebSocket.OPEN && !this.isMuted) {
                if (!this.pushToTalkMode || this.pushToTalkActive) {
                  const base64Audio = arrayBufferToBase64(data.pcm16);
                  this.ws.send(
                    JSON.stringify({
                      type: 'AUDIO_IN',
                      audio: base64Audio,
                    })
                  );
                }
              }
            }
          };

          source.connect(this.workletNode);
          this.workletNode.port.postMessage({
            isStreaming: !this.pushToTalkMode,
            isMuted: this.isMuted,
          });
        } catch (micErr) {
          this.callbacks.onError(this.classifyMicError(micErr));
        }
      } else {
        this.callbacks.onMicPermissionChange?.('unavailable');
      }

      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const queryParams = new URLSearchParams({ uid });
      if (token) queryParams.set('token', token);
      const wsUrl = `${protocol}//${window.location.host}/api/live/ws?${queryParams.toString()}`;

      this.ws = new WebSocket(wsUrl);

      this.ws.onopen = () => {
        this.reconnectAttempts = 0;
        this.ws?.send(
          JSON.stringify({
            type: 'SYNC_CONTEXT',
            customers: contextData.customers,
            jobs: contextData.jobs,
            followups: contextData.followups,
          })
        );
      };

      this.ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          switch (msg.type) {
            case 'SESSION_READY':
              this.setState('LISTENING');
              if (initialPromptText && initialPromptText.trim()) {
                this.sendTextUtterance(initialPromptText);
              }
              break;
            case 'INPUT_TRANSCRIPTION':
              this.setState('USER_SPEAKING');
              this.callbacks.onInputTranscript(msg.text);
              break;
            case 'OUTPUT_TRANSCRIPTION':
              this.setState('ASSISTANT_SPEAKING');
              this.callbacks.onOutputTranscript(msg.text);
              break;
            case 'AUDIO_OUT':
              this.setState('ASSISTANT_SPEAKING');
              this.schedulePcm24kPlayback(msg.audio);
              break;
            case 'INTERRUPTED':
              this.interruptPlayback();
              this.setState('INTERRUPTED');
              break;
            case 'TOOL_CALL_START':
              this.setState('TOOL_EXECUTING');
              this.callbacks.onToolCall(msg.name, msg.args || {});
              break;
            case 'TOOL_CALL_RESULT':
              this.callbacks.onToolCall(msg.name, msg.args || {}, msg.result || {});
              break;
            case 'TURN_COMPLETE':
              if (this.state !== 'IDLE') {
                this.setState('LISTENING');
              }
              break;
            case 'ERROR':
              if (msg.code === 'LIVE_AI_NOT_CONFIGURED') {
                this.disableReconnect = true;
              }
              this.releaseAudioResources();
              this.setState('ERROR');
              this.callbacks.onError(msg.message || 'Live voice session error');
              break;
            case 'SESSION_CLOSED':
              if (
                !this.disableReconnect &&
                this.state !== 'IDLE' &&
                this.state !== 'ERROR' &&
                this.reconnectAttempts < this.maxReconnectAttempts
              ) {
                this.reconnectAttempts++;
                this.setState('RECONNECTING');
                setTimeout(() => {
                  this.connectSession(uid, token, contextData);
                }, 1500);
              } else {
                this.releaseAudioResources();
                if (this.state !== 'ERROR') {
                  this.setState('IDLE');
                }
              }
              break;
          }
        } catch {
          // Ignore malformed frame
        }
      };

      this.ws.onerror = () => {
        this.releaseAudioResources();
        this.setState('ERROR');
        this.callbacks.onError('WebSocket connection error to Live Session manager.');
      };

      this.ws.onclose = () => {
        this.releaseAudioResources();
        if (this.state !== 'IDLE' && this.state !== 'ERROR') {
          this.setState('IDLE');
        }
      };
    } catch (error) {
      this.releaseAudioResources();
      this.setState('ERROR');
      this.callbacks.onError(
        error instanceof Error ? error.message : 'Failed to initialize audio session.'
      );
    }
  }

  public sendTextUtterance(text: string): void {
    if (!text.trim()) return;
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.interruptPlayback();
      this.setState('PROCESSING');
      this.ws.send(
        JSON.stringify({
          type: 'TEXT_IN',
          text: text.trim(),
        })
      );
    }
  }

  private schedulePcm24kPlayback(base64Audio: string): void {
    if (!this.outputAudioCtx) return;
    const pcm16 = base64ToInt16Array(base64Audio);
    if (pcm16.length === 0) return;

    const float32 = new Float32Array(pcm16.length);
    for (let i = 0; i < pcm16.length; i++) {
      float32[i] = pcm16[i] / 32768;
    }

    const audioBuffer = this.outputAudioCtx.createBuffer(1, float32.length, 24000);
    audioBuffer.copyToChannel(float32, 0);

    const sourceNode = this.outputAudioCtx.createBufferSource();
    sourceNode.buffer = audioBuffer;
    sourceNode.connect(this.outputAudioCtx.destination);

    const now = this.outputAudioCtx.currentTime;
    const startAt = Math.max(now, this.nextPlaybackStartTime);
    sourceNode.start(startAt);
    this.nextPlaybackStartTime = startAt + audioBuffer.duration;

    this.activeSourceNodes.add(sourceNode);
    sourceNode.onended = () => {
      this.activeSourceNodes.delete(sourceNode);
      if (this.activeSourceNodes.size === 0 && this.state === 'ASSISTANT_SPEAKING') {
        this.setState('LISTENING');
      }
    };
  }

  public interruptPlayback(): void {
    for (const node of this.activeSourceNodes) {
      try {
        node.stop();
      } catch {
        // Ignore already stopped nodes
      }
    }
    this.activeSourceNodes.clear();
    if (this.outputAudioCtx) {
      this.nextPlaybackStartTime = this.outputAudioCtx.currentTime;
    }
  }

  private releaseAudioResources(): void {
    this.demoAudioMonitorActive = false;
    if (this.demoSpeechRec) {
      try {
        this.demoSpeechRec.stop();
      } catch {
        // Ignore
      }
      this.demoSpeechRec = null;
    }
    if (this.workletNode) {
      try {
        this.workletNode.port.postMessage({ isStreaming: false });
        this.workletNode.disconnect();
      } catch {
        // Ignore
      }
      this.workletNode = null;
    }
    if (this.mediaStream) {
      this.mediaStream.getTracks().forEach((t) => t.stop());
      this.mediaStream = null;
    }
    if (this.inputAudioCtx) {
      this.inputAudioCtx.close().catch(() => {});
      this.inputAudioCtx = null;
    }
    this.callbacks.onAudioLevelChange(0);
  }

  public disconnectSession(): void {
    this.disableReconnect = true;
    this.interruptPlayback();
    this.releaseAudioResources();
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // Ignore
      }
      this.ws = null;
    }
    this.setState('IDLE');
  }
}
