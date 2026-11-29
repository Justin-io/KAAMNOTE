import {
  Customer,
  FollowUp,
  Recommendation,
  ServiceJob,
} from '../../types/kaamnote';
import { calculateRecommendedFollowUpDate } from '../domainEngines';

export interface ProactiveEvaluationInput {
  ownerId: string;
  job?: Partial<ServiceJob>;
  customer?: Customer | null;
  customerHistoryJobs?: ServiceJob[];
  allJobs?: ServiceJob[];
  followUps?: FollowUp[];
  existingRecommendations?: Recommendation[];
  unsyncedDraftCount?: number;
  nowIso?: string;
}

/**
 * Proactive Intelligence Engine — Deterministic Event-Driven Rules, Deduplication & Cooldowns
 *
 * Triggers when:
 * - Returning customer / repeat fault detected (e.g., capacitor issue)
 * - Missing required field (e.g., ₹0 labour charge)
 * - Job completed with warranty (schedule follow-up)
 * - Warranty expires soon (within 14 days)
 * - Job is incomplete (saved open job missing repair completion)
 * - Follow-up due today or overdue
 * - Local changes/drafts waiting to sync
 */
export function evaluateProactiveRules(input: ProactiveEvaluationInput): Recommendation[] {
  const nowIso = input.nowIso || new Date().toISOString();
  const nowDate = new Date(nowIso);
  const todayStr = nowIso.split('T')[0];
  const existing = input.existingRecommendations || [];

  // Suppress duplicates when ACTIVE, APPROVED, RESOLVED, DISMISSED, or still inside SNOOZED cooldown
  const suppressedDedupKeys = new Set(
    existing
      .filter((r) => {
        if (r.state === 'EXPIRED') return false;
        if (r.state === 'SNOOZED') {
          if (!r.cooldownUntil) return true;
          return r.cooldownUntil > nowIso;
        }
        return (
          r.state === 'ACTIVE' ||
          r.state === 'APPROVED' ||
          r.state === 'RESOLVED' ||
          r.state === 'DISMISSED'
        );
      })
      .map((r) => r.dedupKey)
  );

  const generated: Recommendation[] = [];

  const addIfUnique = (rec: Omit<Recommendation, 'id' | 'createdAt' | 'updatedAt'>) => {
    if (suppressedDedupKeys.has(rec.dedupKey)) return;
    suppressedDedupKeys.add(rec.dedupKey);
    generated.push({
      ...rec,
      id: `rec_${rec.dedupKey.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 90)}`,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
  };

  // 1. Returning customer with previous repair history or repeat component fault
  if (input.customer && input.customerHistoryJobs && input.customerHistoryJobs.length > 0) {
    const lastJob = input.customerHistoryJobs[0];
    const currentComplaint = (input.job?.complaint || '').toLowerCase();
    const currentDiagnosis = (input.job?.diagnosis || '').toLowerCase();
    const prevDiagnosis = (lastJob.diagnosis || '').toLowerCase();
    const prevParts = (lastJob.partsSummary || '').toLowerCase();

    const isRepeatCapacitor =
      (currentDiagnosis.includes('capacitor') || currentComplaint.includes('capacitor')) &&
      (prevDiagnosis.includes('capacitor') || prevParts.includes('capacitor'));
    const isRepeatCooling =
      (currentComplaint.includes('cooling') || currentComplaint.includes('thanda')) &&
      (lastJob.complaint || '').toLowerCase().includes('cooling');

    if (isRepeatCapacitor || isRepeatCooling) {
      addIfUnique({
        ownerId: input.ownerId,
        triggerEvent: 'REPEAT_FAULT_DETECTED',
        customerId: input.customer.id,
        customerName: input.customer.name,
        jobId: input.job?.id || lastJob.id,
        title: `Previous repair for this AC indicates a similar ${
          isRepeatCapacitor ? 'capacitor' : 'cooling'
        } issue`,
        explanation: `${input.customer.name} previously had "${lastJob.diagnosis}" (${
          lastJob.partsSummary || 'service'
        }) on ${input.customer.lastVisitDate || 'a prior visit'}. Check if the component is still under its ${
          lastJob.warrantyDays
        }-day warranty (expires ${lastJob.warrantyExpiresAt || 'N/A'}).`,
        priority: 'HIGH',
        suggestedAction: 'Review previous repair & verify component warranty',
        requiresApproval: false,
        autonomyLevel: 1,
        state: 'ACTIVE',
        dedupKey: `repeat_fault_${input.customer.id}_${lastJob.id}`,
      });
    } else {
      addIfUnique({
        ownerId: input.ownerId,
        triggerEvent: 'RETURNING_CUSTOMER_HISTORY',
        customerId: input.customer.id,
        customerName: input.customer.name,
        jobId: input.job?.id || lastJob.id,
        title: `Previous service history for ${input.customer.name}`,
        explanation: `This customer previously had "${lastJob.diagnosis || lastJob.complaint}" (${
          prevParts || 'general repair'
        }). Review the prior job record before diagnosing.`,
        priority: 'MEDIUM',
        suggestedAction: 'Open previous job summary',
        requiresApproval: false,
        autonomyLevel: 1,
        state: 'ACTIVE',
        dedupKey: `returning_cust_${input.customer.id}_${lastJob.id}`,
      });
    }
  }

  // 2. Active/inspected job checks (missing labour charge, completed warranty follow-up)
  if (input.job && input.job.id) {
    const labour = Number(input.job.labourCharge) || 0;
    const isProgressed =
      input.job.status === 'WORK_IN_PROGRESS' ||
      input.job.status === 'COMPLETED' ||
      Boolean(input.job.diagnosis);

    if (isProgressed && labour === 0) {
      addIfUnique({
        ownerId: input.ownerId,
        triggerEvent: 'MISSING_REQUIRED_FIELD',
        customerId: input.job.customerId || 'unknown',
        customerName: input.job.customerName || 'Current Customer',
        jobId: input.job.id,
        title: 'Labour charge has not been recorded',
        explanation: `Job for ${input.job.customerName || 'customer'} (${
          input.job.equipment || 'equipment'
        }) has ₹0 labour charge recorded.`,
        priority: 'HIGH',
        suggestedAction: 'Add standard ₹500 labour charge & recalculate total',
        requiresApproval: true,
        autonomyLevel: 2,
        state: 'ACTIVE',
        dedupKey: `missing_labour_${input.job.id}`,
      });
    }

    const existingJobFollowUp = (input.followUps || []).some(
      (f) => f.jobId === input.job?.id && f.status !== 'DISMISSED'
    );

    if (
      input.job.status === 'COMPLETED' &&
      (Number(input.job.warrantyDays) || 0) > 0 &&
      !existingJobFollowUp
    ) {
      const due = calculateRecommendedFollowUpDate(nowIso, Number(input.job.warrantyDays));
      addIfUnique({
        ownerId: input.ownerId,
        triggerEvent: 'JOB_COMPLETED_WARRANTY',
        customerId: input.job.customerId || 'unknown',
        customerName: input.job.customerName || 'Customer',
        jobId: input.job.id,
        title: `Schedule ${input.job.warrantyDays}-day warranty check`,
        explanation: `Completed repair for ${input.job.customerName} includes a ${input.job.warrantyDays}-day warranty. Recommended check date: ${due}.`,
        priority: 'MEDIUM',
        suggestedAction: `Create warranty follow-up for ${input.job.customerName}`,
        requiresApproval: true,
        autonomyLevel: 2,
        state: 'ACTIVE',
        dedupKey: `warranty_followup_gen_${input.job.id}`,
      });
    }
  }

  // 3. Workspace-wide job checks: incomplete open jobs & warranties expiring soon
  if (input.allJobs && input.allJobs.length > 0) {
    for (const savedJob of input.allJobs) {
      // Incomplete job reminder (saved open job)
      if (savedJob.status === 'DRAFT' || savedJob.status === 'DIAGNOSIS' || savedJob.status === 'WORK_IN_PROGRESS') {
        if (savedJob.labourCharge === 0) {
          addIfUnique({
            ownerId: input.ownerId,
            triggerEvent: 'MISSING_REQUIRED_FIELD',
            customerId: savedJob.customerId,
            customerName: savedJob.customerName,
            jobId: savedJob.id,
            title: `Labour charge has not been recorded for ${savedJob.customerName}`,
            explanation: `${savedJob.equipment} (${savedJob.status}) has ₹0 labour charge recorded alongside ₹${savedJob.partsTotal} parts.`,
            priority: 'HIGH',
            suggestedAction: 'Add standard ₹500 labour charge & recalculate total',
            requiresApproval: true,
            autonomyLevel: 2,
            state: 'ACTIVE',
            dedupKey: `missing_labour_${savedJob.id}`,
          });
        } else {
          addIfUnique({
            ownerId: input.ownerId,
            triggerEvent: 'JOB_INCOMPLETE',
            customerId: savedJob.customerId,
            customerName: savedJob.customerName,
            jobId: savedJob.id,
            title: `Job is incomplete: ${savedJob.customerName}`,
            explanation: `${savedJob.equipment} is currently marked ${savedJob.status}. Confirm repair details and mark completed when finished.`,
            priority: 'MEDIUM',
            suggestedAction: `Review and complete ${savedJob.customerName}'s job`,
            requiresApproval: true,
            autonomyLevel: 2,
            state: 'ACTIVE',
            dedupKey: `job_incomplete_${savedJob.id}`,
          });
        }
      }

      // Warranty expiring soon (between 0 and 14 days remaining)
      if (savedJob.status === 'COMPLETED' && savedJob.warrantyExpiresAt) {
        const expDate = new Date(`${savedJob.warrantyExpiresAt}T00:00:00.000Z`);
        if (!Number.isNaN(expDate.getTime())) {
          const diffDays = Math.ceil(
            (expDate.getTime() - nowDate.getTime()) / (24 * 60 * 60 * 1000)
          );
          if (diffDays >= 0 && diffDays <= 14) {
            addIfUnique({
              ownerId: input.ownerId,
              triggerEvent: 'WARRANTY_EXPIRING_SOON',
              customerId: savedJob.customerId,
              customerName: savedJob.customerName,
              jobId: savedJob.id,
              title: `Warranty expires soon for ${savedJob.customerName}`,
              explanation: `${savedJob.equipment} warranty expires on ${savedJob.warrantyExpiresAt} (${diffDays} day(s) remaining).`,
              priority: diffDays <= 5 ? 'HIGH' : 'MEDIUM',
              suggestedAction: 'Schedule pre-expiry preventive inspection',
              requiresApproval: true,
              autonomyLevel: 2,
              state: 'ACTIVE',
              dedupKey: `warranty_expiring_${savedJob.id}_${savedJob.warrantyExpiresAt}`,
              expiresAt: `${savedJob.warrantyExpiresAt}T23:59:59.999Z`,
            });
          }
        }
      }
    }
  }

  // 4. Follow-ups due today or overdue
  if (input.followUps && input.followUps.length > 0) {
    for (const fu of input.followUps) {
      if (fu.status === 'COMPLETED' || fu.status === 'DISMISSED') continue;
      if (fu.status === 'SNOOZED' && fu.snoozedUntil && fu.snoozedUntil > todayStr) continue;
      if (fu.dueDate <= todayStr) {
        const isOverdue = fu.dueDate < todayStr;
        addIfUnique({
          ownerId: input.ownerId,
          triggerEvent: isOverdue ? 'FOLLOWUP_OVERDUE' : 'WARRANTY_FOLLOWUP_DUE',
          customerId: fu.customerId,
          customerName: fu.customerName,
          jobId: fu.jobId,
          title: isOverdue
            ? `Customer follow-up is overdue: ${fu.customerName}`
            : `Warranty check due today: ${fu.customerName}`,
          explanation: `${fu.reason} for ${fu.equipment} (Due: ${fu.dueDate}).`,
          priority: isOverdue ? 'HIGH' : 'MEDIUM',
          suggestedAction: `Complete check for ${fu.customerName} or snooze`,
          requiresApproval: true,
          autonomyLevel: 2,
          state: 'ACTIVE',
          dedupKey: `followup_due_${fu.id}_${todayStr}`,
        });
      }
    }
  }

  // 5. Pending unsynchronised offline changes / local drafts
  if ((input.unsyncedDraftCount || 0) > 0) {
    addIfUnique({
      ownerId: input.ownerId,
      triggerEvent: 'UNSYNCED_DRAFTS_PENDING',
      customerId: 'local_queue',
      customerName: 'Offline Queue',
      jobId: 'local_drafts',
      title: `Local changes are waiting to sync (${input.unsyncedDraftCount})`,
      explanation:
        'Confirmed updates or drafts are safely stored in local IndexedDB and awaiting synchronization.',
      priority: 'MEDIUM',
      suggestedAction: 'Sync pending local changes now',
      requiresApproval: false,
      autonomyLevel: 1,
      state: 'ACTIVE',
      dedupKey: `unsynced_drafts_${input.unsyncedDraftCount}`,
    });
  }

  return generated;
}
