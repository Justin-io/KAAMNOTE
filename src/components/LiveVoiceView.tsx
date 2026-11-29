import React, { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Mic,
  MicOff,
  Square,
  CheckCircle2,
  AlertTriangle,
  Radio,
  Send,
  Sparkles,
  UserCheck,
  ShieldCheck,
  RefreshCw,
  Cpu,
  ShieldAlert,
} from 'lucide-react';
import { useKaamnote } from '../context/KaamnoteContext';
import { LiveSessionManager } from '../lib/LiveSessionManager';
import { getAccessToken } from '../lib/supabase';
import { parseVoiceUtteranceService } from '../services/kaamnoteService';
import {
  Customer,
  LiveVoiceState,
  MicrophonePermissionState,
} from '../types/kaamnote';
import {
  calculateJobGrandTotal,
  calculateWarrantyExpiry,
} from '../engines/domainEngines';

interface TranscriptTurn {
  id: string;
  speaker: 'TECHNICIAN' | 'KAAMNOTE' | 'SYSTEM';
  text: string;
  timestamp: string;
  modeTag?: 'DEMO' | 'LIVE_AI';
}

interface LiveVoiceViewProps {
  onOpenJobConfirmation: () => void;
  onNavigateToSettings?: () => void;
}

const STATE_LABELS: Record<LiveVoiceState, { label: string; description: string }> = {
  IDLE: {
    label: 'Standby — Ready for Voice or Utterance',
    description:
      'Tap Start Listening, hold Push-to-Talk, or use quick Manglish/English prompts below.',
  },
  WAKE_WORD_DETECTED: {
    label: 'Wake Phrase Detected',
    description: '"Hey KAAMNOTE" spotted locally in foreground.',
  },
  CONNECTING: {
    label: 'Connecting Live Voice Session',
    description: 'Establishing authenticated bidirectional audio WebSocket...',
  },
  LISTENING: {
    label: 'Listening (Local 16kHz AudioWorklet)',
    description: 'Speak naturally in Malayalam, English, or Manglish.',
  },
  USER_SPEAKING: {
    label: 'Technician Speaking',
    description: 'Capturing voice activity...',
  },
  PROCESSING: {
    label: 'Extracting Structured Record',
    description: 'Matching customer records & computing totals deterministically in TypeScript.',
  },
  ASSISTANT_SPEAKING: {
    label: 'KAAMNOTE Speaking',
    description: 'Interrupt at any time (barge-in enabled).',
  },
  INTERRUPTED: {
    label: 'Assistant Interrupted',
    description: 'Playback halted immediately for technician barge-in.',
  },
  TOOL_EXECUTING: {
    label: 'Executing Field Tool',
    description: 'Querying verified customer records or calculating job totals...',
  },
  RECONNECTING: {
    label: 'Reconnecting Session',
    description: 'Restoring WebSocket session without losing job draft...',
  },
  ERROR: {
    label: 'Fallback Active — Draft Protected',
    description: 'Continue seamlessly with local deterministic parsing or text input below.',
  },
};

export const LiveVoiceView: React.FC<LiveVoiceViewProps> = ({
  onOpenJobConfirmation,
  onNavigateToSettings,
}) => {
  const {
    effectiveUid,
    operatingMode,
    systemStatus,
    modeNotice,
    requestModeSwitch,
    isOnline,
    profile,
    customers,
    jobs,
    followups,
    recommendations,
    activeCustomer,
    candidateCustomers,
    activeJobDraft,
    setActiveCustomer,
    setCandidateCustomers,
    setActiveJobDraft,
    speakProactiveMessage,
  } = useKaamnote();

  const [voiceState, setVoiceState] = useState<LiveVoiceState>('IDLE');
  const [micPermission, setMicPermission] = useState<MicrophonePermissionState>('unknown');
  const [audioLevel, setAudioLevel] = useState(0);
  const [isMuted, setIsMuted] = useState(false);
  const [pushToTalkMode, setPushToTalkMode] = useState(false);
  const [pushToTalkPressed, setPushToTalkPressed] = useState(false);
  const [utteranceInput, setUtteranceInput] = useState('');
  const [isParsingUtterance, setIsParsingUtterance] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [transcripts, setTranscripts] = useState<TranscriptTurn[]>([
    {
      id: 'welcome_turn',
      speaker: 'KAAMNOTE',
      text: `Namaskaram ${profile.displayName}! Running in ${
        operatingMode === 'LIVE_AI'
          ? `Live AI Mode (${systemStatus.geminiLiveModel})`
          : 'Demo Mode (Deterministic Voice Simulation)'
      }. Speak or tap a prompt like "Anil's AC is not cooling".`,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      modeTag: operatingMode,
    },
  ]);

  const managerRef = useRef<LiveSessionManager | null>(null);
  const handleWakeTriggerRef = useRef<(initialCommand?: string) => Promise<void>>(async () => {});
  const latestStateRef = useRef({
    activeCustomer,
    activeJobDraft,
    customers,
    jobs,
    followups,
    recommendations,
    operatingMode,
    systemStatus,
    isOnline,
    effectiveUid,
  });
  latestStateRef.current = {
    activeCustomer,
    activeJobDraft,
    customers,
    jobs,
    followups,
    recommendations,
    operatingMode,
    systemStatus,
    isOnline,
    effectiveUid,
  };

  const appendTranscript = (
    speaker: TranscriptTurn['speaker'],
    text: string,
    modeTag?: 'DEMO' | 'LIVE_AI'
  ) => {
    if (!text.trim()) return;
    setTranscripts((prev) => [
      ...prev,
      {
        id: `t_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        speaker,
        text: text.trim(),
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        modeTag,
      },
    ]);
  };

  const handleProcessUtterance = async (spokenText: string) => {
    const text = spokenText.trim();
    if (!text) return;
    const snap = latestStateRef.current;

    setUtteranceInput('');
    appendTranscript('TECHNICIAN', text);

    if (
      snap.operatingMode === 'LIVE_AI' &&
      managerRef.current &&
      voiceState !== 'IDLE' &&
      voiceState !== 'ERROR'
    ) {
      managerRef.current.sendTextUtterance(text);
    }

    setIsParsingUtterance(true);
    setVoiceState('PROCESSING');

    try {
      const data = await parseVoiceUtteranceService({
        uid: snap.effectiveUid,
        transcript: text,
        mode: snap.operatingMode,
        isOnline: snap.isOnline,
        currentDraft: snap.activeJobDraft,
        activeCustomerId: snap.activeCustomer?.id || snap.activeJobDraft?.customerId || '',
        customers: snap.customers,
        jobs: snap.jobs,
        existingRecommendations: snap.recommendations,
      });

      if (data.draft) {
        setActiveJobDraft(data.draft);
      }
      if (data.customerMatch?.status === 'AMBIGUOUS') {
        setCandidateCustomers(data.customerMatch.matches);
      } else if (data.selectedCustomer) {
        setActiveCustomer(data.selectedCustomer);
        setCandidateCustomers([]);
      }
      if (data.assistantReply) {
        appendTranscript('KAAMNOTE', data.assistantReply, data.modeUsed);
        speakProactiveMessage(data.assistantReply);
      }
      if (data.userConfirmedSave) {
        onOpenJobConfirmation();
      }
    } finally {
      setIsParsingUtterance(false);
      setVoiceState((prev) => (prev === 'PROCESSING' ? 'IDLE' : prev));
    }
  };

  useEffect(() => {
    const mgr = new LiveSessionManager({
      onStateChange: (st) => setVoiceState(st),
      onAudioLevelChange: (rms) => setAudioLevel(rms),
      onMicPermissionChange: (perm) => setMicPermission(perm),
      onInputTranscript: (txt) => appendTranscript('TECHNICIAN', txt),
      onOutputTranscript: (txt) => appendTranscript('KAAMNOTE', txt, 'LIVE_AI'),
      onDemoSpeechTranscript: (txt) => {
        handleProcessUtterance(txt);
      },
      onToolCall: (name, args, result) => {
        const snap = latestStateRef.current;
        if (name === 'lookupCustomer' && result) {
          if (result.matchStatus === 'AMBIGUOUS' && Array.isArray(result.candidates)) {
            setCandidateCustomers(result.candidates as Customer[]);
          } else if (result.matchStatus === 'EXACT' && result.customer) {
            setActiveCustomer(result.customer as Customer);
            setCandidateCustomers([]);
          }
        } else if (name === 'updateJobDraft') {
          const totals = calculateJobGrandTotal({
            partsTotal: Number(args.partsTotal) || snap.activeJobDraft?.partsTotal || 0,
            labourCharge: Number(args.labourCharge) || snap.activeJobDraft?.labourCharge || 0,
            otherCharges: snap.activeJobDraft?.otherCharges || 0,
            discount: snap.activeJobDraft?.discount || 0,
          });
          const warrantyDays = Number(args.warrantyDays) || snap.activeJobDraft?.warrantyDays || 0;
          setActiveJobDraft((prev) => ({
            ...prev,
            id: prev?.id || `job_${Date.now()}`,
            customerName: String(
              args.customerName || prev?.customerName || snap.activeCustomer?.name || ''
            ),
            customerId: String(
              args.customerId || prev?.customerId || snap.activeCustomer?.id || ''
            ),
            equipment: String(
              args.equipment || prev?.equipment || snap.activeCustomer?.equipmentSummary || ''
            ),
            complaint: String(args.complaint || prev?.complaint || ''),
            diagnosis: String(args.diagnosis || prev?.diagnosis || ''),
            repairDetails: String(args.repairDetails || prev?.repairDetails || ''),
            partsSummary: String(args.partsSummary || prev?.partsSummary || ''),
            ...totals,
            warrantyDays,
            warrantyExpiresAt: calculateWarrantyExpiry(new Date().toISOString(), warrantyDays),
            status: (args.status as 'DIAGNOSIS' | 'COMPLETED') || prev?.status || 'DIAGNOSIS',
            verificationState: 'INFERRED',
          }));
        } else if (name === 'requestSaveConfirmation') {
          onOpenJobConfirmation();
        }
      },
      onWakeWordDetected: (remainder) => {
        appendTranscript('TECHNICIAN', `Hey KAAMNOTE ${remainder}`.trim());
        void handleWakeTriggerRef.current(remainder);
      },
      onError: (msg) => {
        setErrorMessage(msg);
      },
    });

    mgr.checkMicrophonePermission();
    mgr.setWakeWordSensitivity(profile.wakeWordSensitivity);
    if (profile.wakeWordEnabled) {
      mgr.startLocalWakeWordMonitor(true);
    }
    managerRef.current = mgr;

    return () => {
      mgr.stopLocalWakeWordMonitor();
      mgr.disconnectSession();
    };
  }, []);

  const handleWakeTrigger = async (initialCommand?: string) => {
    const snap = latestStateRef.current;
    setErrorMessage(null);
    setVoiceState('WAKE_WORD_DETECTED');
    appendTranscript('SYSTEM', 'Foreground wake phrase "Hey KAAMNOTE" activated.');
    speakProactiveMessage("Yes, I'm listening. Tell me the customer and issue.");
    appendTranscript(
      'KAAMNOTE',
      "Yes, I'm listening. Tell me the customer and issue.",
      snap.operatingMode
    );

    const liveWsEnabled =
      snap.operatingMode === 'LIVE_AI' &&
      snap.systemStatus.liveAiConfigured &&
      snap.systemStatus.liveWebSocketSupported !== false;

    if (managerRef.current) {
      const token = liveWsEnabled ? await getAccessToken() : null;
      await managerRef.current.triggerWakeWordActivation(
        snap.effectiveUid,
        token,
        { customers: snap.customers, jobs: snap.jobs, followups: snap.followups },
        initialCommand,
        liveWsEnabled
      );
    }
    if (initialCommand && initialCommand.trim()) {
      await handleProcessUtterance(initialCommand);
    }
  };
  handleWakeTriggerRef.current = handleWakeTrigger;

  const handleToggleLiveSession = async () => {
    if (!managerRef.current) return;
    if (voiceState === 'IDLE' || voiceState === 'ERROR') {
      setErrorMessage(null);
      if (operatingMode === 'LIVE_AI' && systemStatus.liveAiConfigured) {
        if (systemStatus.liveWebSocketSupported === false) {
          appendTranscript(
            'SYSTEM',
            'Serverless HTTPS runtime: continuous /api/live/ws audio WebSocket requires the Node/Docker host. Using local microphone dictation + Gemini HTTPS extraction (/api/voice/parse).',
            'LIVE_AI'
          );
          const res = await managerRef.current.startDemoListeningSession();
          if (!res.speechApiSupported && !res.errorMessage) {
            appendTranscript(
              'SYSTEM',
              'Local microphone waveform active. Browser SpeechRecognition is unavailable; use quick utterances or text input with Live Gemini HTTPS extraction.'
            );
          }
          return;
        }
        const token = await getAccessToken();
        await managerRef.current.connectSession(effectiveUid, token, {
          customers,
          jobs,
          followups,
        });
      } else {
        const res = await managerRef.current.startDemoListeningSession();
        if (!res.speechApiSupported && !res.errorMessage) {
          appendTranscript(
            'SYSTEM',
            'Demo Mode listening active. Browser SpeechRecognition is unavailable here; tap any quick utterance or type below.'
          );
        }
      }
    } else {
      managerRef.current.disconnectSession();
    }
  };

  const handleInterrupt = () => {
    managerRef.current?.interruptPlayback();
    setVoiceState('INTERRUPTED');
    appendTranscript('SYSTEM', 'Technician interrupted assistant speech.');
  };

  const handleToggleMute = () => {
    const next = !isMuted;
    setIsMuted(next);
    managerRef.current?.setMuted(next);
  };

  const handleTogglePushToTalkMode = () => {
    const next = !pushToTalkMode;
    setPushToTalkMode(next);
    managerRef.current?.setPushToTalkMode(next);
  };

  const handleSelectCandidateCustomer = (cust: Customer) => {
    setActiveCustomer(cust);
    setCandidateCustomers([]);
    setActiveJobDraft((prev) => ({
      ...prev,
      customerId: cust.id,
      customerName: cust.name,
      customerArea: cust.area,
      equipment: cust.equipmentSummary,
    }));
    const prevJobs = jobs.filter((j) => j.customerId === cust.id);
    const prevMsg =
      prevJobs.length > 0
        ? `Selected ${cust.name} (${cust.area}). Previous service: "${prevJobs[0].diagnosis}". Would you like to review that record, or proceed with diagnosis?`
        : `Selected ${cust.name} (${cust.area}). Tell me what you found.`;
    appendTranscript('KAAMNOTE', prevMsg, operatingMode);
    speakProactiveMessage(prevMsg);
  };

  const stateInfo = STATE_LABELS[voiceState];

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
      {/* Left 7 Cols: Voice Stage, Waveform & Bilingual Transcription */}
      <div className="lg:col-span-7 flex flex-col gap-5">
        <section
          aria-label="Voice Companion Control"
          className="rounded-3xl bg-white/85 backdrop-blur-md border border-stone-200/90 shadow-sm p-5 sm:p-6"
        >
          {/* Mode Transparency Header */}
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-stone-100">
            <div>
              <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-stone-500">
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-semibold ${
                    operatingMode === 'LIVE_AI'
                      ? 'bg-emerald-900 text-white'
                      : 'bg-stone-100 text-stone-800 border border-stone-200'
                  }`}
                >
                  <Cpu className="w-3 h-3" />
                  {operatingMode === 'LIVE_AI'
                    ? `Live AI Mode · ${systemStatus.geminiLiveModel}`
                    : 'Demo Mode · Deterministic Simulation'}
                </span>
                <span>·</span>
                <span>Mic: {micPermission}</span>
              </div>
              <h2 className="text-xl font-bold text-stone-900 mt-1">{stateInfo.label}</h2>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => handleWakeTrigger()}
                className="min-h-[42px] px-3.5 py-2 rounded-xl border border-emerald-800/20 bg-emerald-950/5 text-emerald-950 text-xs font-semibold hover:bg-emerald-950/10 transition-colors whitespace-nowrap shrink-0"
              >
                Say “Hey KAAMNOTE”
              </button>
              <button
                type="button"
                onClick={handleTogglePushToTalkMode}
                className={`min-h-[42px] px-3.5 py-2 rounded-xl border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  pushToTalkMode
                    ? 'bg-stone-900 text-white border-stone-900'
                    : 'bg-white text-stone-700 border-stone-200 hover:bg-stone-50'
                }`}
              >
                {pushToTalkMode ? 'Push-to-Talk: ON' : 'Push-to-Talk Mode'}
              </button>
            </div>
          </div>

          {!systemStatus.liveAiConfigured && (
            <div className="mt-3 p-3 rounded-xl bg-stone-50 border border-stone-200/80 text-xs text-stone-700 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-emerald-900 shrink-0" />
                <span>
                  {modeNotice || 'Live AI credentials not configured — running in Demo Mode'}.
                  Simulated voice prompts and local speech recognition work immediately without keys.
                </span>
              </div>
              {onNavigateToSettings && (
                <button
                  type="button"
                  onClick={() => {
                    requestModeSwitch('LIVE_AI');
                    onNavigateToSettings();
                  }}
                  className="text-emerald-900 font-semibold hover:underline shrink-0"
                >
                  Check Config
                </button>
              )}
            </div>
          )}

          {/* Central Acoustic Waveform & Microphone Control */}
          <div className="py-7 flex flex-col items-center justify-center text-center">
            <div className="relative flex items-center justify-center">
              <div
                style={{
                  transform: `scale(${
                    voiceState === 'USER_SPEAKING' || voiceState === 'ASSISTANT_SPEAKING'
                      ? 1.14 + audioLevel
                      : voiceState === 'LISTENING'
                      ? 1.05
                      : 1
                  })`,
                }}
                className="absolute w-32 h-32 rounded-full bg-emerald-800/15 transition-transform duration-150"
              />
              <button
                type="button"
                aria-label={
                  voiceState === 'IDLE' || voiceState === 'ERROR'
                    ? 'Start Listening Session'
                    : 'Stop Listening Session'
                }
                onClick={handleToggleLiveSession}
                className={`relative z-10 w-24 h-24 rounded-full flex items-center justify-center shadow-md transition-transform active:scale-95 ${
                  voiceState === 'IDLE' || voiceState === 'ERROR'
                    ? 'bg-emerald-900 text-white hover:bg-emerald-800'
                    : voiceState === 'ASSISTANT_SPEAKING'
                    ? 'bg-emerald-700 text-white'
                    : 'bg-stone-900 text-white'
                }`}
              >
                {voiceState === 'IDLE' || voiceState === 'ERROR' ? (
                  <Mic className="w-9 h-9" />
                ) : (
                  <Radio className="w-9 h-9" />
                )}
              </button>
            </div>

            <div className="mt-5 h-8 flex items-center justify-center gap-1.5" aria-hidden="true">
              {[0.3, 0.6, 0.9, 0.5, 1.0, 0.7, 0.85, 0.4, 0.95, 0.6, 0.5, 0.3].map((weight, idx) => {
                const active =
                  voiceState === 'USER_SPEAKING' ||
                  voiceState === 'ASSISTANT_SPEAKING' ||
                  voiceState === 'LISTENING';
                const barHeight = active
                  ? Math.max(6, Math.min(32, Math.round((8 + audioLevel * 140) * weight)))
                  : 6;
                return (
                  <motion.span
                    key={idx}
                    animate={{ height: barHeight }}
                    transition={{ duration: 0.15 }}
                    className={`w-1.5 rounded-full ${
                      voiceState === 'ASSISTANT_SPEAKING'
                        ? 'bg-emerald-700'
                        : active
                        ? 'bg-emerald-900'
                        : 'bg-stone-300'
                    }`}
                  />
                );
              })}
            </div>

            <p className="mt-3 text-sm text-stone-600 max-w-md">{stateInfo.description}</p>

            <div className="mt-5 grid grid-cols-1 sm:flex sm:flex-wrap items-center justify-center gap-2.5 w-full sm:w-auto">
              <button
                type="button"
                onClick={handleToggleLiveSession}
                className="w-full sm:w-auto min-h-[44px] px-4 py-2.5 rounded-xl bg-emerald-900 text-white text-xs font-semibold hover:bg-emerald-800 transition-colors flex items-center justify-center"
              >
                {voiceState === 'IDLE' || voiceState === 'ERROR'
                  ? operatingMode === 'LIVE_AI'
                    ? 'Start Live AI Listening'
                    : 'Start Demo Mic Listening'
                  : 'Stop Listening & Release Mic'}
              </button>

              {pushToTalkMode && (
                <button
                  type="button"
                  onMouseDown={() => {
                    setPushToTalkPressed(true);
                    managerRef.current?.setPushToTalkPressed(true);
                  }}
                  onMouseUp={() => {
                    setPushToTalkPressed(false);
                    managerRef.current?.setPushToTalkPressed(false);
                  }}
                  onTouchStart={() => {
                    setPushToTalkPressed(true);
                    managerRef.current?.setPushToTalkPressed(true);
                  }}
                  onTouchEnd={() => {
                    setPushToTalkPressed(false);
                    managerRef.current?.setPushToTalkPressed(false);
                  }}
                  className={`w-full sm:w-auto min-h-[44px] px-4 py-2.5 rounded-xl text-xs font-semibold transition-colors flex items-center justify-center ${
                    pushToTalkPressed
                      ? 'bg-amber-600 text-white'
                      : 'bg-stone-900 text-white hover:bg-stone-800'
                  }`}
                >
                  {pushToTalkPressed ? 'Release to Send Audio' : 'Hold to Talk (PTT)'}
                </button>
              )}

              <div className="grid grid-cols-2 sm:flex items-center gap-2 w-full sm:w-auto">
                <button
                  type="button"
                  onClick={handleToggleMute}
                  aria-label={isMuted ? 'Unmute Microphone' : 'Mute Microphone'}
                  className="min-h-[44px] px-3.5 py-2.5 rounded-xl border border-stone-200 bg-white text-stone-700 text-xs font-medium hover:bg-stone-50 flex items-center justify-center gap-1.5"
                >
                  {isMuted ? (
                    <MicOff className="w-4 h-4 text-red-600 shrink-0" />
                  ) : (
                    <Mic className="w-4 h-4 shrink-0" />
                  )}
                  <span>{isMuted ? 'Muted' : 'Mute Mic'}</span>
                </button>

                <button
                  type="button"
                  onClick={handleInterrupt}
                  className="min-h-[44px] px-3.5 py-2.5 rounded-xl border border-stone-200 bg-white text-stone-700 text-xs font-medium hover:bg-stone-50 flex items-center justify-center gap-1.5"
                >
                  <Square className="w-3.5 h-3.5 shrink-0" />
                  <span>Interrupt</span>
                </button>
              </div>
            </div>

            {errorMessage && (
              <div
                role="alert"
                className="mt-4 w-full rounded-xl bg-amber-50 border border-amber-200/80 p-3 text-left flex items-start gap-2.5"
              >
                <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <div className="text-xs text-amber-900">
                  <span className="font-semibold">Audio / Permission Notice:</span> {errorMessage}
                </div>
              </div>
            )}
          </div>

          {/* Interactive Malayalam-English Quick Voice Prompts */}
          <div className="pt-4 border-t border-stone-100">
            <div className="text-xs font-semibold text-stone-500 mb-2.5">
              {operatingMode === 'LIVE_AI'
                ? 'Sample Field Utterances (Tap or Speak):'
                : 'Simulated Manglish / English Voice Turns (Deterministic Demo):'}
            </div>
            <div className="flex flex-wrap gap-2">
              {[
                "Anil's AC is not cooling",
                'The capacitor is faulty',
                'Completed. Parts 420, labour 500',
                '90 days warranty',
                'Yes, save it',
              ].map((phrase) => (
                <button
                  key={phrase}
                  type="button"
                  disabled={isParsingUtterance}
                  onClick={() => handleProcessUtterance(phrase)}
                  className="min-h-[40px] px-3 py-1.5 rounded-xl bg-stone-100 hover:bg-emerald-950/10 text-stone-800 text-xs font-medium transition-colors text-left"
                >
                  “{phrase}”
                </button>
              ))}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleProcessUtterance(utteranceInput);
              }}
              className="mt-3 flex flex-col sm:flex-row items-stretch sm:items-center gap-2"
            >
              <label htmlFor="voice-utterance-input" className="sr-only">
                Speak or enter Malayalam-English field note
              </label>
              <input
                id="voice-utterance-input"
                type="text"
                value={utteranceInput}
                onChange={(e) => setUtteranceInput(e.target.value)}
                placeholder="Speak or type in Malayalam / English (e.g. 'Anil AC thanda kuravanu, capacitor 420, labour 500')..."
                className="flex-1 min-h-[44px] px-3.5 py-2 rounded-xl border border-stone-200 bg-white text-sm text-stone-900 placeholder:text-stone-400 focus:outline-none focus:border-emerald-800"
              />
              <button
                type="submit"
                disabled={isParsingUtterance || !utteranceInput.trim()}
                className="w-full sm:w-auto min-h-[44px] px-4 py-2 rounded-xl bg-emerald-900 text-white text-xs font-semibold hover:bg-emerald-800 disabled:opacity-50 flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
              >
                {isParsingUtterance ? (
                  <RefreshCw className="w-4 h-4 animate-spin" />
                ) : (
                  <Send className="w-4 h-4" />
                )}
                <span>Send to KAAMNOTE</span>
              </button>
            </form>
          </div>
        </section>

        {/* Ambiguous Customer Disambiguation Card */}
        <AnimatePresence>
          {candidateCustomers.length > 1 && (
            <motion.section
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              aria-label="Customer Disambiguation Required"
              className="rounded-2xl bg-amber-50/90 backdrop-blur-md border border-amber-200 p-5"
            >
              <div className="flex items-center gap-2 text-amber-950 font-semibold text-sm">
                <UserCheck className="w-4 h-4 text-amber-700" />
                <span>
                  Disambiguation Required: Found {candidateCustomers.length} matching customers
                </span>
              </div>
              <p className="text-xs text-amber-900 mt-1">
                KAAMNOTE never guesses when customer names match multiple records. Select which
                customer you are visiting:
              </p>
              <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-3">
                {candidateCustomers.map((cand) => (
                  <button
                    key={cand.id}
                    type="button"
                    onClick={() => handleSelectCandidateCustomer(cand)}
                    className="text-left p-3.5 rounded-xl bg-white border border-amber-200 hover:border-emerald-800 transition-colors"
                  >
                    <div className="font-semibold text-sm text-stone-900">{cand.name}</div>
                    <div className="text-xs text-stone-600 mt-0.5">
                      {cand.area} · {cand.phone}
                    </div>
                    <div className="text-xs text-emerald-900 font-medium mt-1">
                      {cand.equipmentSummary}
                    </div>
                  </button>
                ))}
              </div>
            </motion.section>
          )}
        </AnimatePresence>

        {/* Conversation Transcription Stream */}
        <section
          aria-label="Conversation Transcription Stream"
          className="rounded-2xl bg-white border border-stone-200/90 p-5"
        >
          <div className="flex items-center justify-between pb-3 border-b border-stone-100">
            <h3 className="text-sm font-bold text-stone-900">
              Conversation & Bilingual Transcription
            </h3>
            <span className="text-xs text-stone-500">Malayalam · English · Manglish</span>
          </div>
          <div className="mt-3 space-y-3 max-h-72 overflow-y-auto pr-1">
            {transcripts.map((t) => (
              <div
                key={t.id}
                className={`p-3 rounded-xl text-sm ${
                  t.speaker === 'TECHNICIAN'
                    ? 'bg-stone-100 text-stone-900 ml-6'
                    : t.speaker === 'KAAMNOTE'
                    ? 'bg-emerald-950/5 border border-emerald-900/10 text-stone-900 mr-6'
                    : 'bg-stone-50 text-stone-500 text-xs italic'
                }`}
              >
                <div className="flex items-center justify-between text-xs text-stone-500 mb-1">
                  <span className="font-semibold">
                    {t.speaker === 'TECHNICIAN'
                      ? `${profile.displayName} (Technician)`
                      : t.speaker === 'KAAMNOTE'
                      ? `KAAMNOTE (${t.modeTag === 'LIVE_AI' ? 'Live AI' : 'Demo Simulation'})`
                      : 'System Event'}
                  </span>
                  <span className="font-mono tabular-nums">{t.timestamp}</span>
                </div>
                <p className="leading-relaxed">{t.text}</p>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Right 5 Cols: Extracted Structured Job Preview & Provenance */}
      <div className="lg:col-span-5 flex flex-col gap-5">
        <section
          aria-label="Context Engine Active State"
          className="rounded-3xl bg-white/90 backdrop-blur-md border border-stone-200/90 shadow-sm p-6"
        >
          <div className="flex items-center justify-between pb-3 border-b border-stone-100">
            <div>
              <span className="text-xs font-medium text-emerald-900">
                Context & Reasoning Extraction
              </span>
              <h3 className="text-base font-bold text-stone-900">
                Extracted Service Job Preview
              </h3>
            </div>
            <div className="text-right">
              <span className="text-xs text-stone-700 font-mono font-semibold">
                {activeJobDraft?.verificationState || 'INFERRED'}
              </span>
              {activeJobDraft?.extractionConfidence != null && (
                <div className="text-[11px] font-mono text-stone-500">
                  Conf: {Math.round(activeJobDraft.extractionConfidence * 100)}%
                  {activeJobDraft.sourceLanguage ? ` · ${activeJobDraft.sourceLanguage}` : ''}
                </div>
              )}
            </div>
          </div>

          <div className="mt-3 text-xs text-stone-600 flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-800 shrink-0" />
            <span>
              Confirmed facts come from stored records. Extracted drafts remain editable until you
              authorize save.
            </span>
          </div>

          <div className="mt-4 space-y-3 text-sm">
            <div className="p-3 rounded-xl bg-stone-50 border border-stone-200/60">
              <div className="text-xs text-stone-500">Active Customer & Locality</div>
              <div className="font-semibold text-stone-900 mt-0.5">
                {activeCustomer?.name || activeJobDraft?.customerName || 'Not yet identified'}
                {(activeCustomer?.area || activeJobDraft?.customerArea) && (
                  <span className="text-stone-500 font-normal">
                    {' '}
                    · {activeCustomer?.area || activeJobDraft?.customerArea}
                  </span>
                )}
              </div>
              {activeCustomer && (
                <div className="text-xs text-emerald-900 mt-1">
                  Verified Customer · Last visit: {activeCustomer.lastVisitDate}
                </div>
              )}
            </div>

            <div className="p-3 rounded-xl bg-stone-50 border border-stone-200/60">
              <div className="text-xs text-stone-500">Equipment & Lifecycle Stage</div>
              <div className="font-semibold text-stone-900 mt-0.5">
                {activeJobDraft?.equipment ||
                  activeCustomer?.equipmentSummary ||
                  'Awaiting equipment details'}
              </div>
              <div className="text-xs text-stone-500 mt-0.5">
                Stage:{' '}
                <span className="font-semibold text-stone-800">
                  {activeJobDraft?.status || 'DRAFT'}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="p-3 rounded-xl bg-stone-50 border border-stone-200/60">
                <div className="text-xs text-stone-500">Complaint</div>
                <div className="font-medium text-stone-900 mt-0.5">
                  {activeJobDraft?.complaint || '—'}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-stone-50 border border-stone-200/60">
                <div className="text-xs text-stone-500">Diagnosis</div>
                <div className="font-medium text-stone-900 mt-0.5">
                  {activeJobDraft?.diagnosis || '—'}
                </div>
              </div>
            </div>

            {/* Deterministic Financial Breakdown */}
            <div className="p-4 rounded-2xl bg-emerald-950/5 border border-emerald-900/15">
              <div className="text-xs font-semibold text-emerald-950">
                Deterministic Financial Summary (TypeScript Calculated)
              </div>
              <div className="mt-2.5 grid grid-cols-3 gap-2 text-xs">
                <div>
                  <span className="text-stone-500">Parts</span>
                  <div className="font-mono tabular-nums font-semibold text-stone-900 text-sm">
                    ₹{activeJobDraft?.partsTotal ?? 0}
                  </div>
                </div>
                <div>
                  <span className="text-stone-500">Labour</span>
                  <div className="font-mono tabular-nums font-semibold text-stone-900 text-sm">
                    ₹{activeJobDraft?.labourCharge ?? 0}
                  </div>
                </div>
                <div>
                  <span className="text-stone-500">Warranty</span>
                  <div className="font-mono tabular-nums font-semibold text-stone-900 text-sm">
                    {activeJobDraft?.warrantyDays ?? 0} days
                  </div>
                </div>
              </div>
              <div className="mt-3 pt-2.5 border-t border-emerald-900/10 flex items-center justify-between">
                <span className="text-xs font-medium text-stone-700">Recorded Grand Total</span>
                <span
                  data-testid="voice-preview-grand-total"
                  className="font-mono tabular-nums text-lg font-bold text-emerald-950"
                >
                  ₹{activeJobDraft?.grandTotal ?? 0}
                </span>
              </div>
            </div>

            {activeJobDraft?.sourceTranscript && (
              <div className="p-3 rounded-xl bg-stone-50 border border-stone-200/60 text-xs">
                <div className="text-stone-500 font-semibold">Transcript Provenance</div>
                <p className="text-stone-700 mt-1 whitespace-pre-line font-mono text-[11px]">
                  {activeJobDraft.sourceTranscript}
                </p>
              </div>
            )}
          </div>

          <div className="mt-5 flex items-center gap-3">
            <button
              type="button"
              onClick={onOpenJobConfirmation}
              className="w-full min-h-[48px] px-4 py-3 rounded-xl bg-emerald-900 text-white text-sm font-semibold hover:bg-emerald-800 transition-colors flex items-center justify-center gap-2"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>Review, Edit & Confirm Job Record</span>
            </button>
          </div>
        </section>

        {activeCustomer && (
          <section
            aria-label="Grounded Customer Repair Memory"
            className="rounded-2xl bg-white border border-stone-200/90 p-5"
          >
            <div className="flex items-center gap-2 text-xs font-semibold text-emerald-900">
              <Sparkles className="w-4 h-4" />
              <span>Episodic Memory · Previous Repair for {activeCustomer.name}</span>
            </div>
            {jobs.filter((j) => j.customerId === activeCustomer.id).length === 0 ? (
              <p className="text-xs text-stone-500 mt-2">
                No previous repair records on file for {activeCustomer.name}.
              </p>
            ) : (
              jobs
                .filter((j) => j.customerId === activeCustomer.id)
                .slice(0, 2)
                .map((prevJob) => (
                  <div key={prevJob.id} className="mt-2.5 pt-2.5 border-t border-stone-100 text-xs">
                    <div className="font-semibold text-stone-900">
                      {prevJob.equipment} · {prevJob.status} ({prevJob.verificationState})
                    </div>
                    <p className="text-stone-600 mt-0.5">
                      Diagnosis:{' '}
                      <span className="text-stone-900 font-medium">{prevJob.diagnosis}</span>
                    </p>
                    <p className="text-stone-500 mt-0.5 font-mono tabular-nums">
                      Parts: {prevJob.partsSummary} · Total: ₹{prevJob.grandTotal} · Warranty
                      expires: {prevJob.warrantyExpiresAt || 'N/A'}
                    </p>
                  </div>
                ))
            )}
          </section>
        )}
      </div>
    </div>
  );
};
