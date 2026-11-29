import React, { useState } from 'react';
import {
  CheckCircle2,
  XCircle,
  Clock,
  HelpCircle,
  Calendar,
  Brain,
  Send,
  Volume2,
  Edit3,
  AlertCircle,
  ExternalLink,
} from 'lucide-react';
import { useKaamnote } from '../context/KaamnoteContext';
import { queryGroundedMemoryService } from '../services/kaamnoteService';
import { GroundedQueryResponse, MemoryCategory } from '../types/kaamnote';

interface ProactiveAndMemoryViewProps {
  onNavigateToJob?: (jobId: string) => void;
  onNavigateToCustomer?: (customerId: string) => void;
}

export const ProactiveAndMemoryView: React.FC<ProactiveAndMemoryViewProps> = ({
  onNavigateToJob,
  onNavigateToCustomer,
}) => {
  const {
    operatingMode,
    isOnline,
    recommendations,
    followups,
    memories,
    jobs,
    customers,
    resolveRecommendation,
    dismissRecommendation,
    snoozeRecommendation,
    completeFollowUp,
    snoozeFollowUp,
    updateMemoryItem,
    speakProactiveMessage,
  } = useKaamnote();

  const [activeTab, setActiveTab] = useState<'PROACTIVE' | 'FOLLOWUPS' | 'MEMORY'>('PROACTIVE');
  const [question, setQuestion] = useState('');
  const [isQuerying, setIsQuerying] = useState(false);
  const [queryResult, setQueryResult] = useState<GroundedQueryResponse | null>(null);
  const [memoryCategoryFilter, setMemoryCategoryFilter] = useState<MemoryCategory | 'ALL'>('ALL');
  const [editingMemoryId, setEditingMemoryId] = useState<string | null>(null);
  const [editMemoryContent, setEditMemoryContent] = useState('');

  const activeRecs = recommendations.filter((r) => r.state === 'ACTIVE');

  const handleAskGroundedQuestion = async (qText: string) => {
    const trimmed = qText.trim();
    if (!trimmed) return;
    setQuestion(trimmed);
    setIsQuerying(true);

    try {
      const result = await queryGroundedMemoryService({
        question: trimmed,
        mode: operatingMode,
        isOnline,
        customers,
        jobs,
        followups,
        memories,
      });
      setQueryResult(result);
      speakProactiveMessage(result.answer);
    } finally {
      setIsQuerying(false);
    }
  };

  return (
    <div className="space-y-5 sm:space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
        <div>
          <h2 className="text-xl font-bold text-stone-900">
            Proactive Intelligence, Follow-Ups & Contextual Memory
          </h2>
          <p className="text-xs text-stone-600 mt-0.5">
            Event-driven deterministic recommendations with cooldowns, warranty scheduling, and
            record-grounded Episodic, Semantic, and Procedural memory.
          </p>
        </div>

        <div className="grid grid-cols-3 sm:flex items-center gap-1 p-1 bg-stone-200/70 rounded-xl w-full sm:w-auto">
          <button
            type="button"
            onClick={() => setActiveTab('PROACTIVE')}
            className={`min-h-[38px] px-2 sm:px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors text-center truncate ${
              activeTab === 'PROACTIVE'
                ? 'bg-white text-stone-900 shadow-sm'
                : 'text-stone-600 hover:text-stone-900'
            }`}
          >
            Alerts ({activeRecs.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('FOLLOWUPS')}
            className={`min-h-[38px] px-2 sm:px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors text-center truncate ${
              activeTab === 'FOLLOWUPS'
                ? 'bg-white text-stone-900 shadow-sm'
                : 'text-stone-600 hover:text-stone-900'
            }`}
          >
            Follow-Ups ({followups.filter((f) => f.status !== 'COMPLETED' && f.status !== 'DISMISSED').length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('MEMORY')}
            className={`min-h-[38px] px-2 sm:px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors text-center truncate ${
              activeTab === 'MEMORY'
                ? 'bg-white text-stone-900 shadow-sm'
                : 'text-stone-600 hover:text-stone-900'
            }`}
          >
            Memory Store
          </button>
        </div>
      </div>

      {/* Grounded Contextual Memory Q&A Bar */}
      <section
        aria-label="Grounded Contextual Memory Assistant"
        className="rounded-2xl sm:rounded-3xl bg-white/90 backdrop-blur-md border border-stone-200/90 p-4 sm:p-6 shadow-sm"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 sm:gap-2 pb-3 border-b border-stone-100">
          <div className="flex items-center gap-2">
            <Brain className="w-4 h-4 text-emerald-900 shrink-0" />
            <h3 className="text-sm font-bold text-stone-900">
              Ask KAAMNOTE Grounded Memory Assistant
            </h3>
          </div>
          <span className="text-xs text-stone-500">
            Strictly retrieved from stored records ({operatingMode === 'LIVE_AI' ? 'Live AI' : 'Demo Grounded Search'})
          </span>
        </div>

        <div className="mt-3 flex flex-wrap gap-2">
          {[
            "What did I repair at Anil's house last time?",
            'What was repaired on Fathima fridge?',
            'Show me all unfinished jobs and pending follow-ups',
            'What did I repair at Ramesh house?',
          ].map((sampleQ) => (
            <button
              key={sampleQ}
              type="button"
              onClick={() => handleAskGroundedQuestion(sampleQ)}
              className="min-h-[38px] px-3 py-1.5 rounded-xl bg-stone-100 hover:bg-emerald-950/10 text-stone-800 text-xs font-medium transition-colors text-left"
            >
              “{sampleQ}”
            </button>
          ))}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleAskGroundedQuestion(question);
          }}
          className="mt-3 flex flex-col sm:flex-row items-stretch sm:items-center gap-2"
        >
          <input
            type="text"
            aria-label="Ask a grounded question about customer records"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="Ask about past visits, parts used, warranties, or pending follow-ups..."
            className="flex-1 min-h-[44px] px-3.5 py-2 rounded-xl border border-stone-200 bg-white text-sm text-stone-900"
          />
          <button
            type="submit"
            disabled={isQuerying || !question.trim()}
            className="w-full sm:w-auto min-h-[44px] px-4 py-2 rounded-xl bg-emerald-900 text-white text-xs font-semibold hover:bg-emerald-800 disabled:opacity-50 flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Send className="w-4 h-4" />
            <span>{isQuerying ? 'Retrieving...' : 'Ask Memory'}</span>
          </button>
        </form>

        {queryResult && (
          <div
            data-testid="grounded-query-result"
            className={`mt-4 p-4 rounded-2xl border space-y-2 ${
              queryResult.confidence === 'NO_MATCH'
                ? 'bg-amber-50/80 border-amber-200'
                : 'bg-emerald-950/5 border-emerald-900/15'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold">
              <span
                className={
                  queryResult.confidence === 'NO_MATCH' ? 'text-amber-900' : 'text-emerald-950'
                }
              >
                Verification Status: {queryResult.confidence} · Mode:{' '}
                {queryResult.modeUsed === 'LIVE_AI' ? 'Live AI' : 'Demo Local Grounding'}
              </span>
              <button
                type="button"
                onClick={() => speakProactiveMessage(queryResult.answer)}
                className="flex items-center gap-1 text-emerald-900 hover:underline"
              >
                <Volume2 className="w-3.5 h-3.5" /> Speak Aloud
              </button>
            </div>
            <p className="text-sm text-stone-900 leading-relaxed">{queryResult.answer}</p>

            {queryResult.missingOrUncertainInfo && queryResult.missingOrUncertainInfo.length > 0 && (
              <div className="p-2.5 rounded-xl bg-white/80 border border-amber-200 text-xs text-amber-900 flex items-start gap-2">
                <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>{queryResult.missingOrUncertainInfo.join(' ')}</span>
              </div>
            )}

            {queryResult.sourceReferences.length > 0 && (
              <div className="pt-2 border-t border-emerald-900/10 text-xs text-stone-600 flex flex-wrap gap-2 items-center">
                <span>Source Citations:</span>
                {queryResult.sourceReferences.map((ref) => (
                  <button
                    key={ref.recordId}
                    type="button"
                    onClick={() => {
                      if (ref.recordType === 'ServiceJob' && onNavigateToJob) {
                        onNavigateToJob(ref.recordId);
                      } else if (ref.recordType === 'Customer' && onNavigateToCustomer) {
                        onNavigateToCustomer(ref.recordId);
                      }
                    }}
                    className="px-2 py-0.5 rounded-lg bg-white border border-stone-200 font-mono text-[11px] hover:border-emerald-800 inline-flex items-center gap-1"
                  >
                    <span>
                      [{ref.recordType}: {ref.label} · {ref.verificationState}]
                    </span>
                    <ExternalLink className="w-3 h-3" />
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      {/* TAB 1: Proactive Recommendations */}
      {activeTab === 'PROACTIVE' && (
        <div className="space-y-4">
          {recommendations.length === 0 ? (
            <div className="p-6 rounded-2xl bg-white border border-stone-200 text-center text-xs text-stone-500">
              No recommendations generated yet.
            </div>
          ) : (
            recommendations.map((rec) => (
              <div
                key={rec.id}
                className={`p-5 rounded-2xl border transition-colors ${
                  rec.state === 'ACTIVE'
                    ? 'bg-white border-stone-200/90 shadow-sm'
                    : 'bg-stone-50/70 border-stone-200/50 opacity-80'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-stone-500">
                  <div>
                    <span
                      className={`font-bold ${
                        rec.priority === 'HIGH'
                          ? 'text-amber-800'
                          : rec.priority === 'MEDIUM'
                          ? 'text-emerald-900'
                          : 'text-stone-700'
                      }`}
                    >
                      {rec.priority} PRIORITY
                    </span>
                    <span> · Trigger: {rec.triggerEvent}</span>
                    <span> · Customer: {rec.customerName}</span>
                    <span> · Autonomy Level {rec.autonomyLevel}</span>
                  </div>
                  <span className="font-mono font-semibold text-stone-700">
                    State: {rec.state}
                    {rec.cooldownUntil
                      ? ` (Cooldown until ${rec.cooldownUntil.split('T')[0]})`
                      : ''}
                  </span>
                </div>

                <h3 className="text-base font-bold text-stone-900 mt-1.5">{rec.title}</h3>
                <p className="text-sm text-stone-700 mt-1 flex items-start gap-1.5">
                  <HelpCircle className="w-4 h-4 text-stone-400 shrink-0 mt-0.5" />
                  <span>Why this appeared: {rec.explanation}</span>
                </p>

                <div className="mt-3 pt-3 border-t border-stone-100 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-3 text-xs">
                    <span className="font-semibold text-emerald-950">
                      Suggested Action: {rec.suggestedAction}
                    </span>
                    {onNavigateToJob && rec.jobId && rec.jobId !== 'local_drafts' && (
                      <button
                        type="button"
                        onClick={() => onNavigateToJob(rec.jobId)}
                        className="text-emerald-900 hover:underline font-medium"
                      >
                        Open Job
                      </button>
                    )}
                  </div>

                  {rec.state === 'ACTIVE' && (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          speakProactiveMessage(`${rec.title}. ${rec.explanation}. ${rec.suggestedAction}`)
                        }
                        className="min-h-[40px] px-3 py-1.5 rounded-xl border border-stone-200 text-xs font-medium text-stone-700 hover:bg-stone-50 flex items-center gap-1"
                      >
                        <Volume2 className="w-3.5 h-3.5" />
                        <span>Speak</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => snoozeRecommendation(rec.id, 1)}
                        className="min-h-[40px] px-3 py-1.5 rounded-xl border border-stone-200 text-xs font-medium text-stone-700 hover:bg-stone-50 flex items-center gap-1"
                      >
                        <Clock className="w-3.5 h-3.5" />
                        <span>Snooze 1d</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => dismissRecommendation(rec.id)}
                        className="min-h-[40px] px-3 py-1.5 rounded-xl border border-stone-200 text-xs font-medium text-stone-700 hover:bg-stone-50 flex items-center gap-1"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        <span>Dismiss</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => resolveRecommendation(rec)}
                        className="min-h-[40px] px-4 py-1.5 rounded-xl bg-emerald-900 text-white text-xs font-semibold hover:bg-emerald-800 flex items-center gap-1.5"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>
                          {rec.requiresApproval ? 'Approve & Execute' : 'Resolve'}
                        </span>
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* TAB 2: Follow-Up & Warranty Management */}
      {activeTab === 'FOLLOWUPS' && (
        <div className="space-y-3">
          {followups.length === 0 ? (
            <div className="p-6 rounded-2xl bg-white border border-stone-200 text-center text-xs text-stone-500">
              No scheduled warranty or service follow-ups.
            </div>
          ) : (
            followups.map((fu) => (
              <div
                key={fu.id}
                className="p-5 rounded-2xl bg-white border border-stone-200/90 flex flex-wrap items-center justify-between gap-4"
              >
                <div className="space-y-1">
                  <div className="text-xs text-stone-500 flex flex-wrap items-center gap-2">
                    <Calendar className="w-3.5 h-3.5 text-emerald-900" />
                    <span className="font-mono tabular-nums font-semibold text-stone-900">
                      Due: {fu.dueDate}
                    </span>
                    <span>·</span>
                    <span
                      className={`font-semibold ${
                        fu.status === 'OVERDUE'
                          ? 'text-red-700'
                          : fu.status === 'DUE_TODAY'
                          ? 'text-amber-700'
                          : fu.status === 'SNOOZED'
                          ? 'text-stone-700'
                          : 'text-emerald-900'
                      }`}
                    >
                      {fu.status}
                    </span>
                    {onNavigateToJob && fu.jobId && (
                      <>
                        <span>·</span>
                        <button
                          type="button"
                          onClick={() => onNavigateToJob(fu.jobId)}
                          className="text-emerald-900 hover:underline font-medium"
                        >
                          Job #{fu.jobId}
                        </button>
                      </>
                    )}
                  </div>
                  <h3 className="text-base font-bold text-stone-900">
                    {fu.customerName} — {fu.equipment}
                  </h3>
                  <p className="text-sm text-stone-700">{fu.reason}</p>
                </div>

                {fu.status !== 'COMPLETED' && fu.status !== 'DISMISSED' && (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => snoozeFollowUp(fu.id, 3)}
                      className="min-h-[40px] px-3 py-1.5 rounded-xl border border-stone-200 text-xs font-medium text-stone-700 hover:bg-stone-50 flex items-center gap-1"
                    >
                      <Clock className="w-3.5 h-3.5" />
                      <span>Snooze +3d</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => completeFollowUp(fu.id)}
                      className="min-h-[40px] px-4 py-1.5 rounded-xl bg-emerald-900 text-white text-xs font-semibold hover:bg-emerald-800 flex items-center gap-1.5"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>Mark Completed</span>
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {/* TAB 3: Memory Engine Store */}
      {activeTab === 'MEMORY' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            {(['ALL', 'EPISODIC', 'SEMANTIC', 'PROCEDURAL'] as const).map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setMemoryCategoryFilter(cat)}
                className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  memoryCategoryFilter === cat
                    ? 'bg-stone-900 text-white'
                    : 'bg-white border border-stone-200 text-stone-700 hover:bg-stone-50'
                }`}
              >
                {cat === 'ALL' ? 'All Memory Categories' : `${cat} Memory`}
              </button>
            ))}
          </div>

          <div className="space-y-3">
            {memories
              .filter((m) => memoryCategoryFilter === 'ALL' || m.category === memoryCategoryFilter)
              .map((mem) => (
                <div
                  key={mem.id}
                  className="p-5 rounded-2xl bg-white border border-stone-200/90 space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-stone-500">
                    <div>
                      <span className="font-bold text-emerald-900">{mem.category} MEMORY</span>
                      <span> · Source: {mem.source}</span>
                      <span> · Status: {mem.verificationState}</span>
                      <span className="font-mono tabular-nums">
                        {' '}
                        · Confidence: {Math.round(mem.confidence * 100)}%
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        setEditingMemoryId(mem.id);
                        setEditMemoryContent(mem.content);
                      }}
                      className="text-xs font-semibold text-stone-700 hover:text-emerald-900 flex items-center gap-1"
                    >
                      <Edit3 className="w-3.5 h-3.5" /> Correct Memory
                    </button>
                  </div>

                  <h4 className="text-sm font-bold text-stone-900">{mem.title}</h4>

                  {editingMemoryId === mem.id ? (
                    <div className="space-y-2 pt-1">
                      <textarea
                        rows={2}
                        value={editMemoryContent}
                        onChange={(e) => setEditMemoryContent(e.target.value)}
                        className="w-full p-2.5 rounded-xl border border-stone-300 text-sm text-stone-900"
                      />
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingMemoryId(null)}
                          className="min-h-[36px] px-3 py-1 rounded-lg border border-stone-200 text-xs"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await updateMemoryItem(mem.id, {
                              content: editMemoryContent,
                              verificationState: 'CONFIRMED',
                            });
                            setEditingMemoryId(null);
                          }}
                          className="min-h-[36px] px-3.5 py-1 rounded-lg bg-emerald-900 text-white text-xs font-semibold"
                        >
                          Save Verified Fact
                        </button>
                      </div>
                    </div>
                  ) : (
                    <p className="text-sm text-stone-700">{mem.content}</p>
                  )}
                </div>
              ))}
          </div>
        </div>
      )}
    </div>
  );
};
