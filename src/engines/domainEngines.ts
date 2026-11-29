import {
  AutonomyLevel,
  Customer,
  FollowUp,
  JobStatus,
  PartLineItem,
  Recommendation,
  ServiceJob,
} from '../types/kaamnote';

/**
 * Deterministic Financial Calculation Engine
 * The LLM must never be the authority for financial calculations.
 */
export function calculatePartsTotal(parts: PartLineItem[]): number {
  if (!Array.isArray(parts)) return 0;
  return parts.reduce((acc, item) => {
    const qty = Math.max(0, Number(item.quantity) || 0);
    const price = Math.max(0, Number(item.unitPrice) || 0);
    return acc + Math.round(qty * price * 100) / 100;
  }, 0);
}

export function calculateJobGrandTotal(input: {
  partsTotal: number;
  labourCharge: number;
  otherCharges?: number;
  discount?: number;
}): {
  partsTotal: number;
  labourCharge: number;
  otherCharges: number;
  discount: number;
  grandTotal: number;
} {
  const partsTotal = Math.max(0, Math.round((Number(input.partsTotal) || 0) * 100) / 100);
  const labourCharge = Math.max(0, Math.round((Number(input.labourCharge) || 0) * 100) / 100);
  const otherCharges = Math.max(0, Math.round((Number(input.otherCharges) || 0) * 100) / 100);
  const discount = Math.max(0, Math.round((Number(input.discount) || 0) * 100) / 100);

  const subtotal = partsTotal + labourCharge + otherCharges;
  const grandTotal = Math.max(0, Math.round((subtotal - discount) * 100) / 100);

  return {
    partsTotal,
    labourCharge,
    otherCharges,
    discount,
    grandTotal,
  };
}

/**
 * Deterministic Warranty & Follow-Up Date Calculation
 */
export function calculateWarrantyExpiry(startDateIso: string, warrantyDays: number): string {
  const days = Math.max(0, Math.floor(Number(warrantyDays) || 0));
  if (days === 0) return '';
  const base = new Date(startDateIso);
  if (Number.isNaN(base.getTime())) return '';
  const expiry = new Date(base.getTime() + days * 24 * 60 * 60 * 1000);
  return expiry.toISOString().split('T')[0];
}

export function calculateRecommendedFollowUpDate(startDateIso: string, warrantyDays: number): string {
  const base = new Date(startDateIso);
  if (Number.isNaN(base.getTime())) return '';
  const days = Math.max(0, Math.floor(Number(warrantyDays) || 0));
  // If warranty >= 30 days, schedule follow-up check 7 days before expiry or 30 days out
  const offsetDays = days > 14 ? Math.min(days - 7, 45) : 7;
  const due = new Date(base.getTime() + offsetDays * 24 * 60 * 60 * 1000);
  return due.toISOString().split('T')[0];
}

/**
 * Deterministic Job Lifecycle Status Transition Validator
 * DRAFT -> DIAGNOSIS -> WORK_IN_PROGRESS -> COMPLETED -> FOLLOW_UP
 * Completed records cannot be silently modified or reverted without explicit unlock.
 */
const ALLOWED_TRANSITIONS: Record<JobStatus, JobStatus[]> = {
  DRAFT: ['DRAFT', 'DIAGNOSIS', 'WORK_IN_PROGRESS', 'COMPLETED'],
  DIAGNOSIS: ['DRAFT', 'DIAGNOSIS', 'WORK_IN_PROGRESS', 'COMPLETED'],
  WORK_IN_PROGRESS: ['DIAGNOSIS', 'WORK_IN_PROGRESS', 'COMPLETED'],
  COMPLETED: ['COMPLETED', 'FOLLOW_UP'],
  FOLLOW_UP: ['FOLLOW_UP', 'COMPLETED'],
};

export function canTransitionJobStatus(
  currentStatus: JobStatus,
  nextStatus: JobStatus,
  explicitUserUnlock = false
): boolean {
  if (currentStatus === 'COMPLETED' && nextStatus !== 'FOLLOW_UP' && nextStatus !== 'COMPLETED') {
    return explicitUserUnlock;
  }
  const allowed = ALLOWED_TRANSITIONS[currentStatus] || [];
  return allowed.includes(nextStatus);
}

/**
 * Deterministic Customer Matching & Disambiguation Engine
 * Finds exact, partial, or ambiguous matches (e.g., two customers named "Anil").
 */
export interface CustomerMatchResult {
  status: 'EXACT' | 'AMBIGUOUS' | 'NONE';
  matches: Customer[];
  disambiguationPrompt?: string;
}

export function matchCustomerByNameOrArea(
  queryName: string,
  customers: Customer[],
  areaHint?: string
): CustomerMatchResult {
  const cleanedName = (queryName || '').trim().toLowerCase();
  if (!cleanedName) {
    return { status: 'NONE', matches: [] };
  }

  const nameMatches = customers.filter((c) => {
    const cName = c.name.toLowerCase();
    return (
      cName === cleanedName ||
      cName.includes(cleanedName) ||
      cleanedName.includes(cName.split(' ')[0])
    );
  });

  if (nameMatches.length === 0) {
    return { status: 'NONE', matches: [] };
  }

  if (nameMatches.length === 1) {
    return { status: 'EXACT', matches: nameMatches };
  }

  // If areaHint is provided, try narrowing down
  if (areaHint && areaHint.trim().length > 0) {
    const cleanedArea = areaHint.trim().toLowerCase();
    const areaFiltered = nameMatches.filter(
      (c) =>
        c.area.toLowerCase().includes(cleanedArea) ||
        c.address.toLowerCase().includes(cleanedArea)
    );
    if (areaFiltered.length === 1) {
      return { status: 'EXACT', matches: areaFiltered };
    }
  }

  const optionsText = nameMatches
    .map((c) => `${c.name} (${c.area} - ${c.equipmentSummary || 'General'})`)
    .join(' or ');

  return {
    status: 'AMBIGUOUS',
    matches: nameMatches,
    disambiguationPrompt: `I found ${nameMatches.length} customers matching "${queryName}": ${optionsText}. Which one are you visiting?`,
  };
}

/**
 * Proactive Intelligence Engine — Deterministic Event Rules & Deduplication
 */
export interface ProactiveEvaluationInput {
  ownerId: string;
  job?: Partial<ServiceJob>;
  customer?: Customer | null;
  customerHistoryJobs?: ServiceJob[];
  followUps?: FollowUp[];
  existingRecommendations?: Recommendation[];
  unsyncedDraftCount?: number;
  nowIso?: string;
}

export function evaluateProactiveRules(input: ProactiveEvaluationInput): Recommendation[] {
  const nowIso = input.nowIso || new Date().toISOString();
  const todayStr = nowIso.split('T')[0];
  const existing = input.existingRecommendations || [];
  const existingDedupKeys = new Set(
    existing
      .filter((r) => r.state === 'ACTIVE' || r.state === 'DISMISSED' || r.state === 'APPROVED')
      .map((r) => r.dedupKey)
  );

  const generated: Recommendation[] = [];

  const addIfUnique = (rec: Omit<Recommendation, 'id' | 'createdAt' | 'updatedAt'>) => {
    if (existingDedupKeys.has(rec.dedupKey)) return;
    existingDedupKeys.add(rec.dedupKey);
    generated.push({
      ...rec,
      id: `rec_${rec.dedupKey.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 90)}`,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
  };

  // Rule 1 & 5 & 8: Returning customer with previous repair history or repeat fault
  if (input.customer && input.customerHistoryJobs && input.customerHistoryJobs.length > 0) {
    const lastJob = input.customerHistoryJobs[0];
    const currentComplaint = (input.job?.complaint || '').toLowerCase();
    const currentDiagnosis = (input.job?.diagnosis || '').toLowerCase();
    const prevDiagnosis = (lastJob.diagnosis || '').toLowerCase();
    const prevParts = (lastJob.partsSummary || '').toLowerCase();

    const isRepeatFault =
      (currentDiagnosis && prevDiagnosis && (currentDiagnosis.includes('capacitor') && prevDiagnosis.includes('capacitor'))) ||
      (currentComplaint && lastJob.complaint && currentComplaint.includes('cooling') && lastJob.complaint.toLowerCase().includes('cooling'));

    if (isRepeatFault) {
      addIfUnique({
        ownerId: input.ownerId,
        triggerEvent: 'REPEAT_FAULT_DETECTED',
        customerId: input.customer.id,
        customerName: input.customer.name,
        jobId: input.job?.id || lastJob.id,
        title: `Repeat fault alert for ${input.customer.name}`,
        explanation: `${input.customer.name} previously had "${lastJob.diagnosis}" (${lastJob.partsSummary || 'service'}) on ${input.customer.lastVisitDate || 'a prior visit'}. Check if the component is still under warranty.`,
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
        explanation: `This customer previously had "${lastJob.diagnosis || lastJob.complaint}" (${prevParts || 'general repair'}). Would you like to review the previous repair record?`,
        priority: 'MEDIUM',
        suggestedAction: 'Open previous job summary',
        requiresApproval: false,
        autonomyLevel: 1,
        state: 'ACTIVE',
        dedupKey: `returning_cust_${input.customer.id}_${lastJob.id}`,
      });
    }
  }

  // Rule 4: Required information missing (e.g. labour charge missing on active/completed job)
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
        title: 'Labour charge is missing from this job',
        explanation: `Job for ${input.job.customerName || 'customer'} (${input.job.equipment || 'equipment'}) has ₹0 labour charge recorded.`,
        priority: 'HIGH',
        suggestedAction: 'Add labour charge (e.g. ₹500) before final confirmation',
        requiresApproval: true,
        autonomyLevel: 2,
        state: 'ACTIVE',
        dedupKey: `missing_labour_${input.job.id}`,
      });
    }

    // Rule 3: Job completed with warranty -> suggest warranty follow-up schedule
    if (
      input.job.status === 'COMPLETED' &&
      (Number(input.job.warrantyDays) || 0) > 0
    ) {
      addIfUnique({
        ownerId: input.ownerId,
        triggerEvent: 'JOB_COMPLETED_WARRANTY',
        customerId: input.job.customerId || 'unknown',
        customerName: input.job.customerName || 'Customer',
        jobId: input.job.id,
        title: `Schedule ${input.job.warrantyDays}-day warranty check`,
        explanation: `Completed repair for ${input.job.customerName} includes a ${input.job.warrantyDays}-day warranty. Scheduling a proactive check builds customer trust.`,
        priority: 'MEDIUM',
        suggestedAction: `Create warranty follow-up for ${input.job.customerName}`,
        requiresApproval: true,
        autonomyLevel: 2,
        state: 'ACTIVE',
        dedupKey: `warranty_followup_gen_${input.job.id}`,
      });
    }
  }

  // Rule 6 & 7: Follow-up due today or overdue
  if (input.followUps && input.followUps.length > 0) {
    for (const fu of input.followUps) {
      if (fu.status === 'COMPLETED' || fu.status === 'DISMISSED') continue;
      if (fu.dueDate <= todayStr) {
        const isOverdue = fu.dueDate < todayStr;
        addIfUnique({
          ownerId: input.ownerId,
          triggerEvent: isOverdue ? 'FOLLOWUP_OVERDUE' : 'WARRANTY_FOLLOWUP_DUE',
          customerId: fu.customerId,
          customerName: fu.customerName,
          jobId: fu.jobId,
          title: isOverdue
            ? `Overdue follow-up: ${fu.customerName}`
            : `Warranty check due today: ${fu.customerName}`,
          explanation: `${fu.reason} for ${fu.equipment} (Due: ${fu.dueDate}).`,
          priority: isOverdue ? 'HIGH' : 'MEDIUM',
          suggestedAction: `Call ${fu.customerName} or mark follow-up completed`,
          requiresApproval: true,
          autonomyLevel: 2,
          state: 'ACTIVE',
          dedupKey: `followup_due_${fu.id}_${todayStr}`,
        });
      }
    }
  }

  // Rule 10: Pending unsynchronised offline drafts
  if ((input.unsyncedDraftCount || 0) > 0) {
    addIfUnique({
      ownerId: input.ownerId,
      triggerEvent: 'UNSYNCED_DRAFTS_PENDING',
      customerId: 'local_queue',
      customerName: 'Offline Queue',
      jobId: 'local_drafts',
      title: `You have ${input.unsyncedDraftCount} unsynchronised service record(s)`,
      explanation: 'Local drafts are stored safely in IndexedDB and awaiting cloud synchronisation.',
      priority: 'MEDIUM',
      suggestedAction: 'Sync pending drafts to Cloud Firestore now',
      requiresApproval: false,
      autonomyLevel: 1,
      state: 'ACTIVE',
      dedupKey: `unsynced_drafts_${input.unsyncedDraftCount}`,
    });
  }

  return generated;
}

/**
 * Policy and Autonomy Engine
 * Enforces explicit user authorization for consequential actions.
 */
export type ConsequentialActionType =
  | 'SEND_CUSTOMER_MESSAGE'
  | 'MODIFY_COMPLETED_JOB'
  | 'CREATE_FINANCIAL_COMMITMENT'
  | 'CONFIRM_APPOINTMENT'
  | 'MAKE_PURCHASE'
  | 'ISSUE_WARRANTY_COMMITMENT'
  | 'READ_CONTEXT'
  | 'SHOW_ALERT';

const ALWAYS_REQUIRES_APPROVAL: Set<ConsequentialActionType> = new Set([
  'SEND_CUSTOMER_MESSAGE',
  'MODIFY_COMPLETED_JOB',
  'CREATE_FINANCIAL_COMMITMENT',
  'CONFIRM_APPOINTMENT',
  'MAKE_PURCHASE',
  'ISSUE_WARRANTY_COMMITMENT',
]);

export function evaluateActionPolicy(
  action: ConsequentialActionType,
  userAutonomyLevel: AutonomyLevel,
  explicitUserApproval: boolean
): {
  permitted: boolean;
  requiresExplicitApproval: boolean;
  reason: string;
} {
  if (ALWAYS_REQUIRES_APPROVAL.has(action)) {
    if (!explicitUserApproval) {
      return {
        permitted: false,
        requiresExplicitApproval: true,
        reason: `Action ${action} is consequential and requires explicit technician authorization.`,
      };
    }
    return {
      permitted: true,
      requiresExplicitApproval: true,
      reason: `Action ${action} authorized explicitly by technician.`,
    };
  }

  if (userAutonomyLevel === 0 && action !== 'READ_CONTEXT') {
    return {
      permitted: false,
      requiresExplicitApproval: true,
      reason: 'Autonomy Level 0 (OBSERVE) only permits collecting context.',
    };
  }

  return {
    permitted: true,
    requiresExplicitApproval: false,
    reason: `Permitted under Autonomy Level ${userAutonomyLevel}.`,
  };
}

/**
 * Local Wake-Word & Malayalam-English Utterance Matcher
 * Detects "Hey KAAMNOTE" (and common Malayalam/Indian-English phonetic variants)
 * locally before opening a Gemini Live session.
 */
export function detectWakePhraseInTranscript(
  transcript: string,
  lastActivationTimestampMs: number,
  nowTimestampMs: number,
  cooldownMs = 4000
): {
  detected: boolean;
  inCooldown: boolean;
  remainderCommand: string;
} {
  if (nowTimestampMs - lastActivationTimestampMs < cooldownMs) {
    return { detected: false, inCooldown: true, remainderCommand: '' };
  }

  const normalized = (transcript || '')
    .toLowerCase()
    .replace(/[^a-z0-9\u0D00-\u0D7F\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const wakePatterns = [
    'hey kaamnote',
    'hi kaamnote',
    'okay kaamnote',
    'hey kamnote',
    'hey kaam note',
    'hey kam note',
    'kaamnote',
    'കാംനോട്ട്',
    'ഹേ കാംനോട്ട്',
  ];

  for (const pattern of wakePatterns) {
    const idx = normalized.indexOf(pattern);
    if (idx !== -1) {
      const remainder = normalized.slice(idx + pattern.length).trim();
      return {
        detected: true,
        inCooldown: false,
        remainderCommand: remainder,
      };
    }
  }

  return {
    detected: false,
    inCooldown: false,
    remainderCommand: '',
  };
}
