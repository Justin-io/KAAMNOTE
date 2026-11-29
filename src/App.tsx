/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { Component, useState } from 'react';
import {
  LayoutDashboard,
  Mic,
  Wrench,
  Users,
  Sparkles,
  Settings,
  Volume2,
  WifiOff,
  RefreshCw,
  Database,
  ShieldAlert,
  Cpu,
} from 'lucide-react';
import { KaamnoteProvider, useKaamnote } from './context/KaamnoteContext';
import { DashboardView } from './components/DashboardView';
import { LiveVoiceView } from './components/LiveVoiceView';
import { JobsAndCustomersView } from './components/JobsAndCustomersView';
import { ProactiveAndMemoryView } from './components/ProactiveAndMemoryView';
import { SettingsAndPrivacyView } from './components/SettingsAndPrivacyView';
import { JobConfirmationModal } from './components/JobConfirmationModal';
import { PWAInstallButton } from './components/PWAInstallPrompt';
import { Customer, ServiceJob } from './types/kaamnote';

type NavDestination = 'DASHBOARD' | 'VOICE' | 'JOBS' | 'CUSTOMERS' | 'PROACTIVE' | 'SETTINGS';

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

class KaamnoteErrorBoundary extends Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, errorMessage: error.message };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#FAFAF8] flex items-center justify-center p-4 sm:p-6">
          <div className="max-w-lg w-full rounded-2xl sm:rounded-3xl bg-white border border-stone-200 p-5 sm:p-6 shadow-sm space-y-3">
            <h1 className="text-lg font-bold text-stone-900">
              Application Recovery Notice
            </h1>
            <p className="text-xs text-stone-600 font-mono break-all">
              {this.state.errorMessage}
            </p>
            <button
              type="button"
              onClick={() => this.setState({ hasError: false, errorMessage: '' })}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-emerald-900 text-white text-xs font-semibold"
            >
              Resume Field Session
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export const KaamnoteShell: React.FC = () => {
  const {
    operatingMode,
    systemStatus,
    modeNotice,
    requestModeSwitch,
    isHydrating,
    isOnline,
    pendingSyncCount,
    isSyncing,
    recommendations,
    lastSpokenAlert,
    setActiveCustomer,
    setActiveJobDraft,
    syncOfflineQueueNow,
  } = useKaamnote();

  const [activeNav, setActiveNav] = useState<NavDestination>('DASHBOARD');
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(null);
  const [isConfirmModalOpen, setIsConfirmModalOpen] = useState(false);

  const activeRecCount = recommendations.filter((r) => r.state === 'ACTIVE').length;

  const handleOpenJobConfirmation = (draft?: Partial<ServiceJob>) => {
    if (draft) {
      setActiveJobDraft(draft);
    }
    setIsConfirmModalOpen(true);
  };

  const handleStartVoiceForCustomer = (customer: Customer) => {
    setActiveCustomer(customer);
    setActiveJobDraft({
      id: `job_${Date.now()}`,
      customerId: customer.id,
      customerName: customer.name,
      customerArea: customer.area,
      equipment: customer.equipmentSummary,
      status: 'DIAGNOSIS',
    });
    setActiveNav('VOICE');
  };

  return (
    <div className="min-h-screen bg-[#FAFAF8] text-stone-900 flex flex-col pb-24 md:pb-8">
      {/* Top Navigation & Mode Indicator Bar */}
      <header className="sticky top-0 z-30 bg-white/90 backdrop-blur-md border-b border-stone-200/80 px-3 sm:px-8 h-14 flex items-center justify-between gap-2 sm:gap-6">
        <div className="flex items-center gap-2.5 min-w-0">
          <a
            href="#dashboard"
            onClick={(e) => {
              e.preventDefault();
              setActiveNav('DASHBOARD');
            }}
            className="text-base sm:text-lg font-extrabold tracking-tight text-emerald-950 whitespace-nowrap shrink-0"
          >
            KAAMNOTE
          </a>

          {/* Explicit Operating Mode Indicator Badge */}
          <button
            type="button"
            onClick={() =>
              requestModeSwitch(operatingMode === 'DEMO' ? 'LIVE_AI' : 'DEMO')
            }
            data-testid="operating-mode-badge"
            title={modeNotice}
            className={`min-h-[30px] px-2.5 py-0.5 rounded-full border text-[11px] font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
              operatingMode === 'LIVE_AI'
                ? 'bg-emerald-900 text-white border-emerald-900'
                : 'bg-stone-100 text-stone-800 border-stone-300 hover:bg-stone-200/70'
            }`}
          >
            <Cpu className="w-3 h-3 shrink-0" />
            <span>{operatingMode === 'LIVE_AI' ? 'LIVE AI' : 'DEMO MODE'}</span>
          </button>
        </div>

        <nav
          aria-label="Primary Navigation"
          className="hidden md:flex items-center gap-5 lg:gap-6 text-sm font-medium text-stone-600"
        >
          {(
            [
              { id: 'DASHBOARD', label: 'Dashboard' },
              { id: 'VOICE', label: 'Voice' },
              { id: 'JOBS', label: 'Jobs' },
              { id: 'CUSTOMERS', label: 'Customers' },
              { id: 'PROACTIVE', label: `Intelligence (${activeRecCount})` },
              { id: 'SETTINGS', label: 'Settings' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              aria-current={activeNav === item.id ? 'page' : undefined}
              onClick={() => {
                if (item.id === 'JOBS') setSelectedJobId(null);
                if (item.id === 'CUSTOMERS') setSelectedCustomerId(null);
                setActiveNav(item.id);
              }}
              className={`hover:text-stone-900 transition-colors whitespace-nowrap shrink-0 py-1 ${
                activeNav === item.id
                  ? 'text-emerald-950 font-bold border-b-2 border-emerald-900'
                  : ''
              }`}
            >
              {item.label}
            </button>
          ))}
        </nav>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {pendingSyncCount > 0 && (
            <button
              type="button"
              onClick={syncOfflineQueueNow}
              title="Dexie IndexedDB queue awaiting sync"
              className="hidden sm:flex min-h-[36px] px-2.5 py-1 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-[11px] font-semibold items-center gap-1 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3 h-3 ${isSyncing ? 'animate-spin' : ''}`} />
              <span>{pendingSyncCount} Queued</span>
            </button>
          )}
          <PWAInstallButton variant="compact" />
          <button
            type="button"
            onClick={() => setActiveNav('VOICE')}
            className="min-h-[38px] px-2.5 sm:px-3.5 py-1.5 text-xs font-semibold text-white bg-emerald-900 rounded-xl hover:bg-emerald-800 transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Mic className="w-3.5 h-3.5 shrink-0" />
            <span>Hey KAAMNOTE</span>
          </button>
        </div>
      </header>

      {/* Operating Mode & Diagnostics Strip */}
      <div className="max-w-7xl w-full mx-auto px-3 sm:px-8 pt-2.5 space-y-2 overflow-hidden">
        {!systemStatus.liveAiConfigured && (
          <div
            role="status"
            data-testid="mode-diagnostic-banner"
            className="px-3 py-2 rounded-xl bg-white/85 border border-stone-200/90 text-xs text-stone-700 flex flex-wrap items-center justify-between gap-2"
          >
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <ShieldAlert className="w-3.5 h-3.5 text-emerald-900 shrink-0" />
              <span className="truncate sm:whitespace-normal font-medium">
                {modeNotice || 'Live AI credentials not configured — running in Demo Mode'}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setActiveNav('SETTINGS')}
              className="text-[11px] font-semibold text-emerald-900 hover:underline shrink-0"
            >
              Mode & Diagnostics
            </button>
          </div>
        )}

        {(!isOnline || pendingSyncCount > 0) && (
          <div className="px-3 py-2 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2 overflow-hidden">
            <div className="flex items-center gap-2 font-medium min-w-0 flex-1">
              {!isOnline ? (
                <WifiOff className="w-3.5 h-3.5 text-amber-700 shrink-0" />
              ) : (
                <Database className="w-3.5 h-3.5 text-emerald-800 shrink-0" />
              )}
              <span className="break-words min-w-0 flex-1">
                {!isOnline
                  ? `Offline Field Mode — Saved locally to IndexedDB (${pendingSyncCount} pending sync)`
                  : `IndexedDB Local-First Queue: ${pendingSyncCount} item(s) waiting to sync`}
              </span>
            </div>
            {isOnline && pendingSyncCount > 0 && (
              <button
                type="button"
                onClick={syncOfflineQueueNow}
                className="min-h-[32px] px-2.5 py-1 rounded-lg bg-white border border-amber-300 text-amber-950 font-semibold text-[11px] flex items-center gap-1 shrink-0"
              >
                <RefreshCw className={`w-3 h-3 ${isSyncing ? 'animate-spin' : ''}`} />
                <span>Sync Now</span>
              </button>
            )}
          </div>
        )}

        {lastSpokenAlert && (
          <div className="px-3 py-2 rounded-xl bg-white/85 border border-stone-200/80 text-xs text-stone-700 flex items-start sm:items-center gap-2 overflow-hidden">
            <Volume2 className="w-3.5 h-3.5 text-emerald-800 shrink-0 mt-0.5 sm:mt-0" />
            <span className="min-w-0 flex-1 break-words line-clamp-2 sm:truncate">
              <strong className="text-emerald-950">KAAMNOTE Voice:</strong> “{lastSpokenAlert}”
            </span>
          </div>
        )}
      </div>

      {/* Main Content Container */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-3 sm:px-6 lg:px-8 py-4 sm:py-6">
        {isHydrating && (
          <div
            role="status"
            className="mb-4 px-3.5 py-2.5 rounded-xl bg-white border border-stone-200 text-xs text-stone-600 flex items-center gap-2"
          >
            <RefreshCw className="w-3.5 h-3.5 animate-spin text-emerald-900" />
            <span>Loading local field records from IndexedDB...</span>
          </div>
        )}

        {activeNav === 'DASHBOARD' && (
          <DashboardView
            onNavigateToVoice={() => setActiveNav('VOICE')}
            onNavigateToJobs={(jobId) => {
              setSelectedJobId(jobId || null);
              setActiveNav('JOBS');
            }}
            onNavigateToCustomers={(customerId) => {
              setSelectedCustomerId(customerId || null);
              setActiveNav('CUSTOMERS');
            }}
            onNavigateToProactive={() => setActiveNav('PROACTIVE')}
            onOpenJobConfirmation={handleOpenJobConfirmation}
          />
        )}

        {activeNav === 'VOICE' && (
          <LiveVoiceView
            onOpenJobConfirmation={() => setIsConfirmModalOpen(true)}
            onNavigateToSettings={() => setActiveNav('SETTINGS')}
          />
        )}

        {(activeNav === 'JOBS' || activeNav === 'CUSTOMERS') && (
          <JobsAndCustomersView
            mode={activeNav}
            selectedJobId={selectedJobId}
            selectedCustomerId={selectedCustomerId}
            onSelectJob={(id) => {
              setSelectedJobId(id);
              setActiveNav('JOBS');
            }}
            onSelectCustomer={(id) => {
              setSelectedCustomerId(id);
              setActiveNav('CUSTOMERS');
            }}
            onStartVoiceForCustomer={handleStartVoiceForCustomer}
            onOpenJobConfirmationForDraft={handleOpenJobConfirmation}
          />
        )}

        {activeNav === 'PROACTIVE' && (
          <ProactiveAndMemoryView
            onNavigateToJob={(jobId) => {
              setSelectedJobId(jobId);
              setActiveNav('JOBS');
            }}
            onNavigateToCustomer={(customerId) => {
              setSelectedCustomerId(customerId);
              setActiveNav('CUSTOMERS');
            }}
          />
        )}

        {activeNav === 'SETTINGS' && <SettingsAndPrivacyView />}
      </main>

      {/* Mobile-First Ergonomic Bottom Tab Bar (One-Hand Thumb-Zone Compliant) */}
      <nav
        aria-label="Mobile Bottom Navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-stone-200 grid grid-cols-6 items-center min-h-[62px] px-1 pb-safe"
      >
        <button
          type="button"
          onClick={() => setActiveNav('DASHBOARD')}
          className={`min-h-[48px] flex flex-col items-center justify-center px-0.5 ${
            activeNav === 'DASHBOARD' ? 'text-emerald-900 font-bold' : 'text-stone-500'
          }`}
        >
          <LayoutDashboard className="w-4 h-4 shrink-0" />
          <span className="text-[10px] leading-tight mt-1 truncate max-w-full">Home</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setSelectedJobId(null);
            setActiveNav('JOBS');
          }}
          className={`min-h-[48px] flex flex-col items-center justify-center px-0.5 ${
            activeNav === 'JOBS' ? 'text-emerald-900 font-bold' : 'text-stone-500'
          }`}
        >
          <Wrench className="w-4 h-4 shrink-0" />
          <span className="text-[10px] leading-tight mt-1 truncate max-w-full">Jobs</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveNav('VOICE')}
          className={`min-h-[48px] flex flex-col items-center justify-center px-0.5 ${
            activeNav === 'VOICE' ? 'text-emerald-950 font-bold' : 'text-emerald-800'
          }`}
        >
          <div className="w-8 h-8 rounded-full bg-emerald-900 text-white flex items-center justify-center shadow-sm shrink-0">
            <Mic className="w-4 h-4" />
          </div>
          <span className="text-[10px] leading-tight mt-0.5 font-semibold truncate max-w-full">
            Voice
          </span>
        </button>
        <button
          type="button"
          onClick={() => {
            setSelectedCustomerId(null);
            setActiveNav('CUSTOMERS');
          }}
          className={`min-h-[48px] flex flex-col items-center justify-center px-0.5 ${
            activeNav === 'CUSTOMERS' ? 'text-emerald-900 font-bold' : 'text-stone-500'
          }`}
        >
          <Users className="w-4 h-4 shrink-0" />
          <span className="text-[10px] leading-tight mt-1 truncate max-w-full">Clients</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveNav('PROACTIVE')}
          className={`min-h-[48px] flex flex-col items-center justify-center px-0.5 relative ${
            activeNav === 'PROACTIVE' ? 'text-emerald-900 font-bold' : 'text-stone-500'
          }`}
        >
          <Sparkles className="w-4 h-4 shrink-0" />
          <span className="text-[10px] leading-tight mt-1 truncate max-w-full">
            Alerts{activeRecCount > 0 ? ` (${activeRecCount})` : ''}
          </span>
        </button>
        <button
          type="button"
          onClick={() => setActiveNav('SETTINGS')}
          className={`min-h-[48px] flex flex-col items-center justify-center px-0.5 ${
            activeNav === 'SETTINGS' ? 'text-emerald-900 font-bold' : 'text-stone-500'
          }`}
        >
          <Settings className="w-4 h-4 shrink-0" />
          <span className="text-[10px] leading-tight mt-1 truncate max-w-full">Settings</span>
        </button>
      </nav>

      {/* Human-Authorized Job Confirmation Sheet */}
      <JobConfirmationModal
        isOpen={isConfirmModalOpen}
        onClose={() => setIsConfirmModalOpen(false)}
        onJobSaved={(savedId) => {
          setSelectedJobId(savedId);
          setActiveNav('JOBS');
        }}
      />
    </div>
  );
};

export default function App() {
  return (
    <KaamnoteErrorBoundary>
      <KaamnoteProvider>
        <KaamnoteShell />
      </KaamnoteProvider>
    </KaamnoteErrorBoundary>
  );
}
