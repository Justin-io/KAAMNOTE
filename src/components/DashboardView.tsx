import React from 'react';
import {
  Mic,
  Sparkles,
  Wrench,
  CheckCircle2,
  ArrowRight,
  Users,
  Volume2,
  Play,
} from 'lucide-react';
import { useKaamnote } from '../context/KaamnoteContext';
import { Customer, ServiceJob } from '../types/kaamnote';

interface DashboardViewProps {
  onNavigateToVoice: () => void;
  onNavigateToJobs: (jobId?: string) => void;
  onNavigateToCustomers: (customerId?: string) => void;
  onNavigateToProactive: () => void;
  onOpenJobConfirmation: (draft?: Partial<ServiceJob>) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  onNavigateToVoice,
  onNavigateToJobs,
  onNavigateToCustomers,
  onNavigateToProactive,
  onOpenJobConfirmation,
}) => {
  const {
    profile,
    jobs,
    customers,
    followups,
    recommendations,
    activeJobDraft,
    setActiveCustomer,
    setActiveJobDraft,
    resolveRecommendation,
    dismissRecommendation,
    speakProactiveMessage,
  } = useKaamnote();

  const activeRecs = recommendations.filter((r) => r.state === 'ACTIVE');
  const completedJobs = jobs.filter((j) => j.status === 'COMPLETED');
  const wipJobs = jobs.filter((j) => j.status !== 'COMPLETED');
  const dueFollowUps = followups.filter((f) => f.status !== 'COMPLETED');
  const totalRevenue = completedJobs.reduce((sum, j) => sum + j.grandTotal, 0);

  const handleLaunchGuidedDemoJob = (cust: Customer) => {
    setActiveCustomer(cust);
    setActiveJobDraft({
      id: `job_demo_${Date.now()}`,
      customerId: cust.id,
      customerName: cust.name,
      customerArea: cust.area,
      equipment: cust.equipmentSummary,
      complaint: 'AC is not cooling (Thanda kuravanu)',
      diagnosis: 'The 45/5 uF outdoor capacitor is faulty',
      repairDetails: 'Replaced faulty 45/5 uF capacitor and tested compressor load.',
      partsSummary: '1x 45/5 uF Dual Run Capacitor (₹420)',
      partsTotal: 420,
      labourCharge: 500,
      otherCharges: 0,
      discount: 0,
      grandTotal: 920,
      warrantyDays: 90,
      status: 'COMPLETED',
    });
    onNavigateToVoice();
  };

  return (
    <div className="space-y-5 sm:space-y-6">
      {/* Primary Voice-First Companion Hero Banner */}
      <section className="rounded-2xl sm:rounded-3xl bg-white/90 backdrop-blur-md border border-stone-200/90 p-4 sm:p-6 shadow-sm">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6 items-center">
          <div className="lg:col-span-8 space-y-2.5">
            <div className="text-xs font-semibold text-emerald-900 leading-snug">
              {profile.region} · {profile.primaryTrade} · Malayalam & English Voice Companion
            </div>
            <h1 className="text-xl sm:text-3xl font-extrabold text-stone-900 tracking-tight">
              Namaskaram, {profile.displayName}. Ready for your next field call?
            </h1>
            <p className="text-xs sm:text-sm text-stone-600 max-w-2xl leading-relaxed">
              Say <span className="font-semibold text-stone-900">“Hey KAAMNOTE”</span> or start a
              live session. KAAMNOTE remembers every customer’s previous repair, disambiguates
              matching names, saves locally to IndexedDB first, and alerts you to missing charges or
              due warranties.
            </p>
            <div className="pt-2 flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2.5 sm:gap-3">
              <button
                type="button"
                onClick={onNavigateToVoice}
                className="w-full sm:w-auto min-h-[48px] px-5 py-2.5 rounded-xl bg-emerald-900 text-white text-sm font-semibold hover:bg-emerald-800 transition-colors flex items-center justify-center gap-2"
              >
                <Mic className="w-4 h-4 shrink-0" />
                <span>Launch Live Voice Companion</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  const anil = customers.find((c) => c.id === 'cust_anil_edappally') || customers[0];
                  if (anil) handleLaunchGuidedDemoJob(anil);
                }}
                className="w-full sm:w-auto min-h-[48px] px-4 py-2.5 rounded-xl border border-stone-200 bg-stone-50 text-stone-800 text-xs font-semibold hover:bg-stone-100 transition-colors flex items-center justify-center gap-2"
              >
                <Play className="w-3.5 h-3.5 text-emerald-900 shrink-0" />
                <span>Run Anil’s AC Capacitor Walkthrough</span>
              </button>
            </div>
          </div>

          {/* 4-Metric Field Summary Strip */}
          <div className="lg:col-span-4 grid grid-cols-2 gap-2.5 sm:gap-3">
            <div className="p-3.5 sm:p-4 rounded-2xl bg-stone-50 border border-stone-200/70">
              <div className="text-xs text-stone-500">Completed Revenue</div>
              <div className="font-mono tabular-nums text-lg sm:text-xl font-bold text-stone-900 mt-1">
                ₹{totalRevenue.toLocaleString('en-IN')}
              </div>
              <div className="text-[11px] sm:text-xs text-stone-500 mt-0.5">
                {completedJobs.length} verified jobs
              </div>
            </div>
            <div className="p-3.5 sm:p-4 rounded-2xl bg-stone-50 border border-stone-200/70">
              <div className="text-xs text-stone-500">Proactive Alerts</div>
              <div className="font-mono tabular-nums text-lg sm:text-xl font-bold text-emerald-950 mt-1">
                {activeRecs.length}
              </div>
              <div className="text-[11px] sm:text-xs text-stone-500 mt-0.5">Awaiting review</div>
            </div>
            <div className="p-3.5 sm:p-4 rounded-2xl bg-stone-50 border border-stone-200/70">
              <div className="text-xs text-stone-500">Active / Draft Jobs</div>
              <div className="font-mono tabular-nums text-lg sm:text-xl font-bold text-stone-900 mt-1">
                {wipJobs.length + (activeJobDraft ? 1 : 0)}
              </div>
              <div className="text-[11px] sm:text-xs text-stone-500 mt-0.5">In progress</div>
            </div>
            <div className="p-3.5 sm:p-4 rounded-2xl bg-stone-50 border border-stone-200/70">
              <div className="text-xs text-stone-500">Warranty Checks</div>
              <div className="font-mono tabular-nums text-lg sm:text-xl font-bold text-amber-800 mt-1">
                {dueFollowUps.length}
              </div>
              <div className="text-[11px] sm:text-xs text-stone-500 mt-0.5">Scheduled</div>
            </div>
          </div>
        </div>
      </section>

      {/* Unsaved Local Voice Draft Recovery Banner */}
      {activeJobDraft && (
        <section className="rounded-2xl bg-emerald-950/5 border border-emerald-900/20 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-xs font-semibold text-emerald-950">
              Recovered Active Job Draft (Dexie IndexedDB Protected)
            </div>
            <div className="text-sm font-bold text-stone-900 mt-0.5 break-words">
              {activeJobDraft.customerName || 'Unspecified Customer'} —{' '}
              {activeJobDraft.equipment || 'Equipment'} (
              {activeJobDraft.diagnosis || activeJobDraft.complaint || 'In progress'})
            </div>
          </div>
          <button
            type="button"
            onClick={() => onOpenJobConfirmation(activeJobDraft)}
            className="w-full sm:w-auto min-h-[44px] px-4 py-2 rounded-xl bg-emerald-900 text-white text-xs font-semibold hover:bg-emerald-800 shrink-0"
          >
            Review & Confirm Draft (₹{activeJobDraft.grandTotal ?? 0})
          </button>
        </section>
      )}

      {/* Main Two-Column Field Intelligence Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6 items-start">
        {/* Left 7 Columns: Proactive Intelligence Engine Feed */}
        <section className="lg:col-span-7 rounded-2xl sm:rounded-3xl bg-white border border-stone-200/90 p-4 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-stone-100">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-emerald-900 shrink-0" />
              <h2 className="text-sm sm:text-base font-bold text-stone-900">
                Proactive Field Intelligence ({activeRecs.length})
              </h2>
            </div>
            <button
              type="button"
              onClick={onNavigateToProactive}
              className="text-xs font-semibold text-emerald-900 hover:underline flex items-center gap-1"
            >
              <span>View All & Memory Q&A</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {activeRecs.length === 0 ? (
            <p className="text-sm text-stone-500 py-4">
              All proactive recommendations have been reviewed.
            </p>
          ) : (
            <div className="space-y-3">
              {activeRecs.map((rec) => (
                <div
                  key={rec.id}
                  className="p-3.5 sm:p-4 rounded-2xl bg-stone-50/90 border border-stone-200/80 space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2 text-xs text-stone-500">
                    <span className="truncate">
                      <strong className="text-emerald-950">{rec.priority}</strong> ·{' '}
                      {rec.customerName} · {rec.triggerEvent}
                    </span>
                    <button
                      type="button"
                      onClick={() => speakProactiveMessage(`${rec.title}. ${rec.explanation}`)}
                      aria-label={`Speak recommendation ${rec.title}`}
                      className="text-stone-600 hover:text-emerald-900 flex items-center gap-1 shrink-0"
                    >
                      <Volume2 className="w-3.5 h-3.5" /> Speak
                    </button>
                  </div>
                  <h3 className="text-sm font-bold text-stone-900">{rec.title}</h3>
                  <p className="text-xs text-stone-600 leading-relaxed">{rec.explanation}</p>
                  <div className="pt-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                    <span className="text-xs font-semibold text-emerald-950">
                      Action: {rec.suggestedAction}
                    </span>
                    <div className="grid grid-cols-2 sm:flex items-center gap-2 w-full sm:w-auto">
                      <button
                        type="button"
                        onClick={() => dismissRecommendation(rec.id)}
                        className="min-h-[40px] px-3 py-1.5 rounded-xl border border-stone-200 bg-white text-xs font-medium text-stone-700 hover:bg-stone-100 justify-center flex items-center"
                      >
                        Dismiss
                      </button>
                      <button
                        type="button"
                        onClick={() => resolveRecommendation(rec)}
                        className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-emerald-900 text-white text-xs font-semibold hover:bg-emerald-800 flex items-center justify-center gap-1"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        <span>{rec.requiresApproval ? 'Approve Action' : 'Review'}</span>
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Right 5 Columns: Active Service Jobs & Returning Customers */}
        <div className="lg:col-span-5 space-y-5 sm:space-y-6">
          <section className="rounded-2xl sm:rounded-3xl bg-white border border-stone-200/90 p-4 sm:p-6 space-y-3">
            <div className="flex items-center justify-between pb-3 border-b border-stone-100">
              <div className="flex items-center gap-2">
                <Wrench className="w-4 h-4 text-emerald-900 shrink-0" />
                <h2 className="text-sm sm:text-base font-bold text-stone-900">
                  Recent Service Jobs
                </h2>
              </div>
              <button
                type="button"
                onClick={() => onNavigateToJobs()}
                className="text-xs font-semibold text-emerald-900 hover:underline"
              >
                All Jobs ({jobs.length})
              </button>
            </div>

            <div className="space-y-2.5">
              {jobs.slice(0, 3).map((job) => (
                <button
                  key={job.id}
                  type="button"
                  onClick={() => onNavigateToJobs(job.id)}
                  className="w-full text-left p-3.5 rounded-2xl bg-stone-50 hover:bg-stone-100/80 border border-stone-200/70 transition-colors flex items-start sm:items-center justify-between gap-3"
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-xs text-stone-500 flex flex-wrap items-center gap-1">
                      <span>{job.customerArea}</span>
                      <span>·</span>
                      <span>{job.status}</span>
                      {job.syncState === 'PENDING_SYNC' && (
                        <span className="text-amber-800 font-semibold">· Queued in IndexedDB</span>
                      )}
                      {job.labourCharge === 0 && (
                        <span className="text-amber-700 font-semibold">· Missing Labour ₹0</span>
                      )}
                    </div>
                    <div className="text-sm font-bold text-stone-900 mt-0.5 break-words">
                      {job.customerName} — {job.equipment}
                    </div>
                    <div className="text-xs text-stone-600 line-clamp-1 mt-0.5">
                      {job.diagnosis}
                    </div>
                  </div>
                  <div className="text-right font-mono tabular-nums font-bold text-stone-900 text-sm shrink-0">
                    ₹{job.grandTotal}
                  </div>
                </button>
              ))}
            </div>
          </section>

          <section className="rounded-2xl sm:rounded-3xl bg-white border border-stone-200/90 p-4 sm:p-6 space-y-3">
            <div className="flex items-center justify-between pb-3 border-b border-stone-100">
              <div className="flex items-center gap-2">
                <Users className="w-4 h-4 text-emerald-900 shrink-0" />
                <h2 className="text-sm sm:text-base font-bold text-stone-900">
                  Quick Customer Context
                </h2>
              </div>
              <button
                type="button"
                onClick={() => onNavigateToCustomers()}
                className="text-xs font-semibold text-emerald-900 hover:underline"
              >
                Directory ({customers.length})
              </button>
            </div>

            <div className="space-y-2">
              {customers.slice(0, 3).map((c) => (
                <div
                  key={c.id}
                  className="p-3 rounded-xl bg-stone-50 border border-stone-200/70 flex items-center justify-between gap-2.5"
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-bold text-stone-900 truncate">{c.name}</div>
                    <div className="text-xs text-stone-500 line-clamp-1">
                      {c.area} · {c.equipmentSummary}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveCustomer(c);
                      onNavigateToCustomers(c.id);
                    }}
                    className="min-h-[38px] px-3 py-1.5 rounded-lg border border-stone-200 bg-white text-xs font-semibold text-stone-800 hover:bg-stone-100 whitespace-nowrap shrink-0"
                  >
                    Open Profile
                  </button>
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
