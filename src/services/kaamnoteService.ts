import { configureSupabaseClient, getAuthTokenHeader } from '../lib/supabase';
import { parseFieldUtteranceDeterministically } from '../engines/voice/deterministicVoiceParser';
import { queryGroundedMemory } from '../engines/memory/memoryEngine';
import {
  Customer,
  FollowUp,
  GroundedQueryResponse,
  MemoryItem,
  OperatingMode,
  Recommendation,
  ServiceJob,
  SystemStatusInfo,
  VoiceParseResponse,
} from '../types/kaamnote';

export const DEFAULT_OFFLINE_SYSTEM_STATUS: SystemStatusInfo = {
  status: 'ok',
  defaultMode: 'DEMO',
  liveAiConfigured: false,
  diagnosticMessage: 'Live AI credentials not configured — running in Demo Mode',
  geminiLiveModel: 'gemini-3.8-live',
  geminiTextModel: 'gemini-4-hydrogen',
  supabaseConfigured: false,
  backendProvider: 'local-memory',
  runtimeEnvironment: 'node-server',
  liveWebSocketSupported: true,
  serverTime: new Date().toISOString(),
};

/**
 * Fetches server mode & credential diagnostics without exposing any secret values.
 */
export async function fetchSystemStatus(): Promise<SystemStatusInfo> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    const res = await fetch('/api/system/status', { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return DEFAULT_OFFLINE_SYSTEM_STATUS;
    const data = (await res.json()) as SystemStatusInfo;
    if (data.supabaseConfigured && data.supabaseUrl && data.supabaseAnonKey) {
      configureSupabaseClient(data.supabaseUrl, data.supabaseAnonKey);
    }
    return data;
  } catch {
    return DEFAULT_OFFLINE_SYSTEM_STATUS;
  }
}

/**
 * Unified voice utterance parsing adapter shared between Demo Mode and Live AI Mode.
 * In Demo Mode or when offline/unconfigured, runs shared deterministic parsing with zero silent mode switching.
 */
export async function parseVoiceUtteranceService(params: {
  uid: string;
  transcript: string;
  mode: OperatingMode;
  isOnline: boolean;
  currentDraft: Partial<ServiceJob> | null;
  activeCustomerId?: string;
  customers: Customer[];
  jobs: ServiceJob[];
  existingRecommendations: Recommendation[];
}): Promise<VoiceParseResponse> {
  if (params.isOnline) {
    try {
      const headers = await getAuthTokenHeader();
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 7000);
      const res = await fetch('/api/voice/parse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        signal: controller.signal,
        body: JSON.stringify({
          transcript: params.transcript,
          mode: params.mode,
          currentDraft: params.currentDraft,
          activeCustomerId: params.activeCustomerId || '',
          customersSnapshot: params.customers,
          jobsSnapshot: params.jobs,
        }),
      });
      clearTimeout(timeoutId);

      if (res.ok) {
        return (await res.json()) as VoiceParseResponse;
      }
    } catch {
      // Fall back transparently to local deterministic parser
    }
  }

  return parseFieldUtteranceDeterministically({
    uid: params.uid,
    transcript: params.transcript,
    currentDraft: params.currentDraft,
    activeCustomerId: params.activeCustomerId,
    customers: params.customers,
    jobs: params.jobs,
    existingRecommendations: params.existingRecommendations,
    modeUsed: 'DEMO',
  });
}

/**
 * Unified grounded memory retrieval service used by both Demo Mode and Live AI Mode.
 */
export async function queryGroundedMemoryService(params: {
  question: string;
  mode: OperatingMode;
  isOnline: boolean;
  customers: Customer[];
  jobs: ServiceJob[];
  followups: FollowUp[];
  memories: MemoryItem[];
}): Promise<GroundedQueryResponse> {
  if (params.isOnline) {
    try {
      const headers = await getAuthTokenHeader();
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 7000);
      const res = await fetch('/api/assistant/query', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        signal: controller.signal,
        body: JSON.stringify({
          question: params.question,
          mode: params.mode,
          customersSnapshot: params.customers,
          jobsSnapshot: params.jobs,
          followupsSnapshot: params.followups,
          memoriesSnapshot: params.memories,
        }),
      });
      clearTimeout(timeoutId);

      if (res.ok) {
        return (await res.json()) as GroundedQueryResponse;
      }
    } catch {
      // Fall back transparently to local deterministic memory retrieval
    }
  }

  return queryGroundedMemory({
    question: params.question,
    customers: params.customers,
    jobs: params.jobs,
    followups: params.followups,
    memories: params.memories,
    modeUsed: 'DEMO',
  });
}
