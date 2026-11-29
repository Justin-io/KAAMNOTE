import React, { useState } from 'react';
import {
  Shield,
  Mic,
  VolumeX,
  Volume2,
  Database,
  RefreshCw,
  LogIn,
  LogOut,
  Activity,
  Cpu,
  RotateCcw,
  CheckCircle2,
} from 'lucide-react';
import { useKaamnote } from '../context/KaamnoteContext';
import { usePWAInstall } from '../hooks/usePWA';
import { PWAInstallButton } from './PWAInstallPrompt';
import { AutonomyLevel } from '../types/kaamnote';

export const SettingsAndPrivacyView: React.FC = () => {
  const {
    authUser,
    authError,
    operatingMode,
    systemStatus,
    modeNotice,
    requestModeSwitch,
    refreshSystemStatus,
    isOnline,
    pendingSyncCount,
    profile,
    activity,
    loginWithGoogle,
    logout,
    updateUserProfile,
    syncOfflineQueueNow,
    resetDemoData,
  } = useKaamnote();

  const { offlineReady } = usePWAInstall();
  const [resetDoneMsg, setResetDoneMsg] = useState<string | null>(null);
  const [modeFeedback, setModeFeedback] = useState<string | null>(null);

  const handleResetDemo = async () => {
    await resetDemoData();
    setResetDoneMsg('Demo workspace reset to clean Kerala sample dataset.');
    setTimeout(() => setResetDoneMsg(null), 5000);
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-stone-900">
          Settings, Mode Diagnostics, Offline Resilience & Privacy
        </h2>
        <p className="text-xs text-stone-600 mt-0.5">
          Inspect Live AI configuration status, switch operating modes safely, reset Demo Mode data,
          and manage autonomy & privacy boundaries.
        </p>
      </div>

      {/* Operating Mode & Configuration Diagnostics */}
      <section className="rounded-3xl bg-white border border-stone-200/90 p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-stone-100">
          <div>
            <span className="text-xs font-semibold text-emerald-900">
              Runtime Mode & Credential Diagnostics
            </span>
            <h3 className="text-base font-bold text-stone-900 flex items-center gap-2">
              <Cpu className="w-4 h-4 text-emerald-900" />
              <span>
                Active Mode: {operatingMode === 'LIVE_AI' ? 'Live AI Mode' : 'Demo Mode (Default)'}
              </span>
            </h3>
          </div>
          <button
            type="button"
            onClick={() => refreshSystemStatus()}
            className="min-h-[38px] px-3 py-1.5 rounded-xl border border-stone-200 bg-stone-50 text-xs font-semibold text-stone-800 hover:bg-stone-100 flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Re-check Server Credentials</span>
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          <div className="p-4 rounded-2xl bg-stone-50 border border-stone-200/80 space-y-2">
            <div className="font-semibold text-stone-900">Server Configuration Status</div>
            <div className="flex justify-between">
              <span className="text-stone-500">GEMINI_API_KEY (Server-side)</span>
              <span className="font-mono font-semibold text-stone-900">
                {systemStatus.liveAiConfigured ? 'Configured' : 'Not Configured'}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-stone-500">GEMINI_LIVE_MODEL</span>
              <span className="font-mono text-stone-900">{systemStatus.geminiLiveModel}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-stone-500">GEMINI_TEXT_MODEL</span>
              <span className="font-mono text-stone-900">{systemStatus.geminiTextModel}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-stone-500">Backend Database</span>
              <span className="font-mono font-semibold text-stone-900">
                {systemStatus.supabaseConfigured ? 'Supabase Postgres + RLS' : 'Local Demo Store + IndexedDB'}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-stone-500">Runtime Host</span>
              <span className="font-mono text-stone-900">
                {systemStatus.runtimeEnvironment === 'vercel-serverless'
                  ? 'Vercel Serverless (HTTPS REST + PWA)'
                  : 'Node / Docker Server (HTTP + WS)'}
              </span>
            </div>
            <p className="pt-1 text-stone-600">{modeNotice}</p>
          </div>

          <div className="p-4 rounded-2xl bg-stone-50 border border-stone-200/80 space-y-3">
            <div className="font-semibold text-stone-900">Mode Selection & Demo Reset</div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  const res = requestModeSwitch('DEMO');
                  setModeFeedback(res.message);
                }}
                className={`min-h-[38px] px-3.5 py-1.5 rounded-xl text-xs font-semibold border ${
                  operatingMode === 'DEMO'
                    ? 'bg-emerald-900 text-white border-emerald-900'
                    : 'bg-white text-stone-800 border-stone-200'
                }`}
              >
                Use Demo Mode
              </button>
              <button
                type="button"
                onClick={() => {
                  const res = requestModeSwitch('LIVE_AI');
                  setModeFeedback(res.message);
                }}
                className={`min-h-[38px] px-3.5 py-1.5 rounded-xl text-xs font-semibold border ${
                  operatingMode === 'LIVE_AI'
                    ? 'bg-emerald-900 text-white border-emerald-900'
                    : 'bg-white text-stone-800 border-stone-200'
                }`}
              >
                Enable Live AI Mode
              </button>
              <button
                type="button"
                onClick={handleResetDemo}
                className="min-h-[38px] px-3.5 py-1.5 rounded-xl border border-amber-300 bg-amber-50 text-amber-950 text-xs font-semibold hover:bg-amber-100 flex items-center gap-1.5"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset Demo Data</span>
              </button>
            </div>
            {modeFeedback && <p className="text-stone-700 font-medium">{modeFeedback}</p>}
            {resetDoneMsg && (
              <p className="text-emerald-900 font-semibold flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>{resetDoneMsg}</span>
              </p>
            )}
          </div>
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Authentication & Technician Profile */}
        <section className="rounded-3xl bg-white border border-stone-200/90 p-6 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-stone-100">
            <div>
              <span className="text-xs font-semibold text-emerald-900">
                Supabase Auth & Cloud Postgres Sync
              </span>
              <h3 className="text-base font-bold text-stone-900">Technician Account</h3>
            </div>
            {authUser ? (
              <button
                type="button"
                onClick={logout}
                className="min-h-[40px] px-3.5 py-1.5 rounded-xl border border-stone-200 text-xs font-semibold text-stone-700 hover:bg-stone-50 flex items-center gap-1.5"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Sign Out</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={loginWithGoogle}
                className="min-h-[40px] px-4 py-1.5 rounded-xl bg-emerald-900 text-white text-xs font-semibold hover:bg-emerald-800 flex items-center gap-1.5"
              >
                <LogIn className="w-3.5 h-3.5" />
                <span>Sign In with Supabase</span>
              </button>
            )}
          </div>

          {authError && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
              {authError}
            </div>
          )}

          <div className="space-y-2 text-sm">
            <div className="flex justify-between py-1.5 border-b border-stone-100">
              <span className="text-stone-500">Technician Name</span>
              <span className="font-semibold text-stone-900">{profile.displayName}</span>
            </div>
            <div className="flex justify-between py-1.5 border-b border-stone-100">
              <span className="text-stone-500">Region & Trade</span>
              <span className="font-medium text-stone-900">
                {profile.region} · {profile.primaryTrade}
              </span>
            </div>
            <div className="flex justify-between py-1.5 border-b border-stone-100">
              <span className="text-stone-500">Conversational Languages</span>
              <span className="font-medium text-stone-900">{profile.preferredLanguage}</span>
            </div>
            <div className="flex justify-between py-1.5">
              <span className="text-stone-500">Persistence Adapter</span>
              <span className="font-mono text-xs text-emerald-900 font-semibold">
                {authUser
                  ? `IndexedDB + Supabase Postgres (${authUser.uid.slice(0, 10)}...)`
                  : 'Local IndexedDB (Zero Credentials Required)'}
              </span>
            </div>
          </div>

          <div className="p-4 rounded-2xl bg-stone-50 border border-stone-200/80 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-stone-900">
                <Database className="w-4 h-4 text-emerald-800 shrink-0" />
                <span>
                  IndexedDB Resilience: {isOnline ? 'Online' : 'Offline Mode'} · Pending Sync:{' '}
                  {pendingSyncCount} {offlineReady ? '· SW Cached' : ''}
                </span>
              </div>
              <button
                type="button"
                onClick={syncOfflineQueueNow}
                className="min-h-[36px] px-3 py-1 rounded-lg border border-stone-200 bg-white text-xs font-semibold text-stone-800 hover:bg-stone-100 flex items-center gap-1"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Sync Now</span>
              </button>
            </div>

            <PWAInstallButton variant="full" />
          </div>
        </section>

        {/* Wake-Word Detection, Privacy Boundary & Autonomy Policy */}
        <section className="rounded-3xl bg-white border border-stone-200/90 p-6 space-y-4">
          <div className="pb-3 border-b border-stone-100">
            <span className="text-xs font-semibold text-emerald-900">
              Perception & Policy Engine Controls
            </span>
            <h3 className="text-base font-bold text-stone-900">
              Wake-Word, Quiet Mode & Autonomy Level
            </h3>
          </div>

          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-sm font-semibold text-stone-900 flex items-center gap-1.5">
                  <Mic className="w-4 h-4 text-emerald-800" />
                  <span>Foreground Wake-Word (“Hey KAAMNOTE”)</span>
                </div>
                <p className="text-xs text-stone-500">
                  Local foreground keyword spotting. Never uploads idle microphone audio.
                </p>
              </div>
              <button
                type="button"
                onClick={() => updateUserProfile({ wakeWordEnabled: !profile.wakeWordEnabled })}
                className={`min-h-[40px] px-3.5 py-1.5 rounded-xl text-xs font-semibold ${
                  profile.wakeWordEnabled
                    ? 'bg-emerald-900 text-white'
                    : 'bg-stone-200 text-stone-700'
                }`}
              >
                {profile.wakeWordEnabled ? 'Enabled' : 'Disabled'}
              </button>
            </div>

            <div>
              <div className="flex justify-between text-xs font-semibold text-stone-700 mb-1">
                <label htmlFor="wake-sensitivity">Wake-Word Detection Sensitivity</label>
                <span className="font-mono tabular-nums">
                  {Math.round(profile.wakeWordSensitivity * 100)}%
                </span>
              </div>
              <input
                id="wake-sensitivity"
                type="range"
                min={0.2}
                max={0.95}
                step={0.05}
                value={profile.wakeWordSensitivity}
                onChange={(e) =>
                  updateUserProfile({ wakeWordSensitivity: parseFloat(e.target.value) })
                }
                className="w-full accent-emerald-900"
              />
            </div>

            <div className="flex items-center justify-between">
              <div>
                <div className="text-sm font-semibold text-stone-900 flex items-center gap-1.5">
                  {profile.quietMode ? (
                    <VolumeX className="w-4 h-4 text-amber-700" />
                  ) : (
                    <Volume2 className="w-4 h-4 text-emerald-800" />
                  )}
                  <span>Proactive Spoken Alerts (Quiet Mode)</span>
                </div>
                <p className="text-xs text-stone-500">
                  Silence unsolicited spoken alerts while inspecting inside customer homes.
                </p>
              </div>
              <button
                type="button"
                onClick={() => updateUserProfile({ quietMode: !profile.quietMode })}
                className={`min-h-[40px] px-3.5 py-1.5 rounded-xl text-xs font-semibold ${
                  profile.quietMode
                    ? 'bg-amber-700 text-white'
                    : 'bg-stone-100 text-stone-800 border border-stone-200'
                }`}
              >
                {profile.quietMode ? 'Quiet Mode: ON' : 'Spoken Alerts: ON'}
              </button>
            </div>

            <div>
              <label htmlFor="autonomy-select" className="block text-xs font-semibold text-stone-700 mb-1">
                Policy & Autonomy Engine Level
              </label>
              <select
                id="autonomy-select"
                value={profile.autonomyLevel}
                onChange={(e) =>
                  updateUserProfile({
                    autonomyLevel: Number(e.target.value) as AutonomyLevel,
                  })
                }
                className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-stone-200 bg-stone-50 text-sm text-stone-900"
              >
                <option value={0}>LEVEL 0 — OBSERVE (Collect permitted context only)</option>
                <option value={1}>LEVEL 1 — INFORM (Show relevant alerts & history)</option>
                <option value={2}>
                  LEVEL 2 — SUGGEST (Recommend actions & wait for approval)
                </option>
                <option value={3}>
                  LEVEL 3 — AUTHORISED EXECUTION (Execute pre-authorised reversible actions)
                </option>
              </select>
            </div>
          </div>

          <div className="p-3.5 rounded-2xl bg-stone-50 border border-stone-200/80 text-xs text-stone-600 space-y-1">
            <div className="font-semibold text-stone-900 flex items-center gap-1.5">
              <Shield className="w-3.5 h-3.5 text-emerald-900" />
              <span>Mobile Browser PWA Wake-Word Platform Boundary</span>
            </div>
            <p>
              Browser PWAs only process microphone audio while foregrounded. When your mobile screen
              is locked or backgrounded, wake-word listening pauses automatically for privacy and OS
              compliance.
            </p>
          </div>
        </section>
      </div>

      {/* Auditable Consequential Activity Log */}
      <section className="rounded-3xl bg-white border border-stone-200/90 p-6">
        <div className="flex items-center gap-2 pb-3 border-b border-stone-100">
          <Activity className="w-4 h-4 text-emerald-900" />
          <h3 className="text-base font-bold text-stone-900">
            Auditable Consequential Activity Log ({activity.length})
          </h3>
        </div>
        <div className="mt-3 space-y-2.5">
          {activity.map((act) => (
            <div
              key={act.id}
              className="p-3.5 rounded-xl bg-stone-50 border border-stone-200/70 flex flex-wrap items-center justify-between gap-2 text-xs"
            >
              <div>
                <span className="font-mono font-semibold text-emerald-950">{act.actionType}</span>
                <span className="text-stone-700"> — {act.summary}</span>
              </div>
              <div className="text-stone-500 font-mono">
                Level {act.autonomyLevel} ·{' '}
                {act.approvedByUser ? 'Technician Authorized' : 'System Observed'}
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
};
