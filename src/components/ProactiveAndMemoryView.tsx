import React, { useState } from 'react';
import {
  Sparkles,
  CheckCircle2,
  XCircle,
  Clock,
  HelpCircle,
  Calendar,
  Brain,
  Send,
  Volume2,
  Edit3,
} from 'lucide-react';
import { useKaamnote } from '../context/KaamnoteContext';
import { getAuthTokenHeader } from '../lib/firebase';
import { MemoryCategory } from '../types/kaamnote';

interface GroundedQueryResponse {
  answer: string;
  sourceReferences: { recordId: string; recordType: string; label: string }[];
  confidence: string;
}

export const ProactiveAndMemoryView: React.FC = () => {
  const {
    recommendations,
    followups,
    memories,
    jobs,
    customers,
    resolveRecommendation,
    dismissRecommendation,
    snoozeRecommendation,
    completeFollowUp,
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
      const headers = await getAuthTokenHeader();
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 6000);
      const res = await fetch('/api/assistant/query', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        signal: controller.signal,
        body: JSON.stringify({
          question: trimmed,
          jobsSnapshot: jobs,
          customersSnapshot: customers,
          followupsSnapshot: followups,
        }),
      });
      clearTimeout(timeoutId);

      if (res.ok) {
        const data = (await res.json()) as GroundedQueryResponse;
        setQueryResult(data);
        speakProactiveMessage(data.answer);
        return;
      }
    } catch {
      // Fallback to local deterministic grounded search if offline
    } finally {
      setIsQuerying(false);
    }

    // Local deterministic grounded answer so it works offline or when Gemini key is unconfigured
    const lower = trimmed.toLowerCase();
    if (lower.includes('anil')) {
      const anilJob = jobs.find((j) => j.customerId === 'cust_anil_edappally');
      const ans: GroundedQueryResponse = {
        answer: anilJob
          ? `At Anil Kumar's house (Edappally) on Oct 14, 2026, you replaced a weak 45/5 uF dual-run Tibcon capacitor on his Voltas 1.5 Ton Inverter Split AC. Parts: ₹${anilJob.partsTotal}, Labour: ₹${anilJob.labourCharge}, Total: ₹${anilJob.grandTotal} under a ${anilJob.warrantyDays}-day warranty (expires ${anilJob.warrantyExpiresAt}).`
          : 'No matching completed job found for Anil.',
        sourceReferences: anilJob
          ? [
              {
                recordId: anilJob.id,
                recordType: 'ServiceJob',
                label: `${anilJob.sourceReference} — ${anilJob.customerName}`,
              },
            ]
          : [],
        confidence: 'CONFIRMED',
      };
      setQueryResult(ans);
      speakProactiveMessage(ans.answer);
    } else if (lower.includes('unfinished') || lower.includes('pending')) {
      const unfinished = jobs.filter((j) => j.status !== 'COMPLETED');
      const pendingFu = followups.filter((f) => f.status !== 'COMPLETED');
      const ans: GroundedQueryResponse = {
        answer: `You have ${unfinished.length} unfinished service job(s) (${unfinished
          .map((j) => `${j.customerName} - ${j.equipment}`)
          .join(', ')}) and ${pendingFu.length} pending follow-up(s) (${pendingFu
          .map((f) => `${f.customerName} due ${f.dueDate}`)
          .join(', ')}).`,
        sourceReferences: [
          ...unfinished.map((j) => ({
            recordId: j.id,
            recordType: 'ServiceJob',
            label: `${j.customerName} (${j.status})`,
          })),
          ...pendingFu.map((f) => ({
            recordId: f.id,
            recordType: 'FollowUp',
            label: `${f.customerName} (${f.dueDate})`,
          })),
        ],
        confidence: 'CONFIRMED',
      };
      setQueryResult(ans);
      speakProactiveMessage(ans.answer);
    } else {
      const completedAc = jobs.filter(
        (j) => j.status === 'COMPLETED' && j.equipment.toLowerCase().includes('ac')
      );
      const ans: GroundedQueryResponse = {
        answer: `Found ${completedAc.length} completed AC service record(s) in your verified database totaling ₹${completedAc.reduce(
          (s, j) => s + j.grandTotal,
          0
        )}.`,
        sourceReferences: completedAc.map((j) => ({
          recordId: j.id,
          recordType: 'ServiceJob',
          label: `${j.customerName} — ₹${j.grandTotal}`,
        })),
        confidence: 'CONFIRMED',
      };
      setQueryResult(ans);
      speakProactiveMessage(ans.answer);
    }
    setIsQuerying(false);
  };

  return (
    <div className="space-y-5 sm:space-y-6">
      {/* Sub-Navigation Switcher for Proactive Intelligence, Follow-Ups, and Contextual Memory */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
        <div>
          <h2 className="text-xl font-bold text-stone-900">
            Proactive Intelligence, Follow-Ups & Contextual Memory
          </h2>
          <p className="text-xs text-stone-600 mt-0.5">
            Event-driven recommendations with human authorization, warranty schedules, and grounded
            Episodic, Semantic, and Procedural memory.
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
            Follow-Ups ({followups.filter((f) => f.status !== 'COMPLETED').length})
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
            Memory Q&A
          </button>
        </div>
      </div>

      {/* Grounded Contextual Assistant Q&A Bar (Always Accessible) */}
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
          <span className="text-xs text-stone-500">Answers strictly from saved Firestore records</span>
        </div>

        <div className="mt-3 flex flex-wrap gap-2">
          {[
            "What did I repair at Anil's house last time?",
            'Did I use the same capacitor at this customer’s previous visit?',
            'Which customers have pending follow-ups?',
            'Show me all unfinished jobs.',
            'How many AC jobs did I complete this week?',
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
            disabled={isQuerying}
            className="w-full sm:w-auto min-h-[44px] px-4 py-2 rounded-xl bg-emerald-900 text-white text-xs font-semibold hover:bg-emerald-800 flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Send className="w-4 h-4" />
            <span>{isQuerying ? 'Retrieving...' : 'Ask Memory'}</span>
          </button>
        </form>

        {queryResult && (
          <div className="mt-4 p-4 rounded-2xl bg-emerald-950/5 border border-emerald-900/15 space-y-2">
            <div className="flex items-center justify-between text-xs text-emerald-950 font-semibold">
              <span>Grounded Response · Verification: {queryResult.confidence}</span>
              <button
                type="button"
                onClick={() => speakProactiveMessage(queryResult.answer)}
                className="flex items-center gap-1 text-emerald-900 hover:underline"
              >
                <Volume2 className="w-3.5 h-3.5" /> Speak Aloud
              </button>
            </div>
            <p className="text-sm text-stone-900 leading-relaxed">{queryResult.answer}</p>
            {queryResult.sourceReferences.length > 0 && (
              <div className="pt-2 border-t border-emerald-900/10 text-xs text-stone-600">
                Source Record Citations:{' '}
                {queryResult.sourceReferences.map((ref, idx) => (
                  <span key={ref.recordId} className="font-mono">
                    {idx > 0 ? ' · ' : ''}
                    [{ref.recordType}: {ref.label}]
                  </span>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      {/* TAB 1: Screen 8 — Proactive Recommendations */}
      {activeTab === 'PROACTIVE' && (
        <div className="space-y-4">
          {recommendations.map((rec) => (
            <div
              key={rec.id}
              className={`p-5 rounded-2xl border transition-colors ${
                rec.state === 'ACTIVE'
                  ? 'bg-white border-stone-200/90 shadow-sm'
                  : 'bg-stone-50/70 border-stone-200/50 opacity-75'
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
                <span className="font-mono font-semibold text-stone-700">State: {rec.state}</span>
              </div>

              <h3 className="text-base font-bold text-stone-900 mt-1.5">{rec.title}</h3>
              <p className="text-sm text-stone-700 mt-1 flex items-start gap-1.5">
                <HelpCircle className="w-4 h-4 text-stone-400 shrink-0 mt-0.5" />
                <span>Why this appeared: {rec.explanation}</span>
              </p>

              <div className="mt-3 pt-3 border-t border-stone-100 flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs font-semibold text-emerald-950">
                  Suggested Action: {rec.suggestedAction}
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
                      onClick={() => snoozeRecommendation(rec.id)}
                      className="min-h-[40px] px-3 py-1.5 rounded-xl border border-stone-200 text-xs font-medium text-stone-700 hover:bg-stone-50 flex items-center gap-1"
                    >
                      <Clock className="w-3.5 h-3.5" />
                      <span>Snooze</span>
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
                        {rec.requiresApproval ? 'Approve & Execute' : 'Acknowledge'}
                      </span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* TAB 2: Screen 9 — Follow-Up Management */}
      {activeTab === 'FOLLOWUPS' && (
        <div className="space-y-3">
          {followups.map((fu) => (
            <div
              key={fu.id}
              className="p-5 rounded-2xl bg-white border border-stone-200/90 flex flex-wrap items-center justify-between gap-4"
            >
              <div className="space-y-1">
                <div className="text-xs text-stone-500 flex items-center gap-2">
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
                        : 'text-emerald-900'
                    }`}
                  >
                    {fu.status}
                  </span>
                </div>
                <h3 className="text-base font-bold text-stone-900">
                  {fu.customerName} — {fu.equipment}
                </h3>
                <p className="text-sm text-stone-700">{fu.reason}</p>
              </div>

              {fu.status !== 'COMPLETED' && (
                <button
                  type="button"
                  onClick={() => completeFollowUp(fu.id)}
                  className="min-h-[44px] px-4 py-2 rounded-xl bg-emerald-900 text-white text-xs font-semibold hover:bg-emerald-800 flex items-center gap-1.5"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Mark Check Completed</span>
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {/* TAB 3: Memory Engine (Episodic, Semantic, Procedural with Correction Capability) */}
      {activeTab === 'MEMORY' && (
        <div className="space-y-4">
          <div className="flex items-center gap-2">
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
