import {
  AutonomyLevel,
  Customer,
  JobStatus,
  PartLineItem,
} from '../types/kaamnote';
export {
  evaluateProactiveRules,
  type ProactiveEvaluationInput,
} from './proactive/proactiveEngine';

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
