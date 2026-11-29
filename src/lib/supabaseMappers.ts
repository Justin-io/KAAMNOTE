import {
  ActivityLog,
  AutonomyLevel,
  Customer,
  FollowUp,
  FollowUpStatus,
  JobStatus,
  MemoryCategory,
  MemoryItem,
  Recommendation,
  RecommendationPriority,
  RecommendationState,
  ServiceJob,
  SourceLanguage,
  SyncState,
  UserProfile,
  VerificationState,
} from '../types/kaamnote';
import { normalizeCustomerName } from './validation';

const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]+$/;

export function sanitizeDocumentId(rawId: string | undefined, prefix: string): string {
  const candidate = (rawId || `${prefix}_${Date.now()}`).trim().replace(/[^a-zA-Z0-9_-]/g, '_');
  const sliced = candidate.slice(0, 128);
  if (!sliced || !SAFE_ID_REGEX.test(sliced)) {
    return `${prefix}_${Date.now()}`;
  }
  return sliced;
}

function clampString(value: string | undefined | null, maxLen: number, fallback = ''): string {
  const str = typeof value === 'string' ? value.trim() : fallback;
  return str.slice(0, maxLen);
}

function clampNonNegativeNumber(value: unknown, fallback = 0): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return fallback;
  return num;
}

export function toProfileRow(uid: string, profile: UserProfile) {
  return {
    uid,
    display_name: clampString(profile.displayName, 120, 'Technician') || 'Technician',
    email: profile.email ? clampString(profile.email, 200) : null,
    region: clampString(profile.region, 80, 'Ernakulam / Kochi, Kerala'),
    primary_trade: clampString(profile.primaryTrade, 80, 'AC & Refrigeration + Electrical'),
    preferred_language: clampString(profile.preferredLanguage, 60, 'Malayalam + English (Manglish)'),
    wake_word_enabled: Boolean(profile.wakeWordEnabled),
    wake_word_sensitivity: Math.min(1, Math.max(0, Number(profile.wakeWordSensitivity) || 0.72)),
    quiet_mode: Boolean(profile.quietMode),
    autonomy_level: Math.min(3, Math.max(0, Number(profile.autonomyLevel) ?? 2)) as AutonomyLevel,
  };
}

export function fromProfileRow(row: Record<string, unknown>): UserProfile {
  return {
    uid: String(row.uid || ''),
    displayName: String(row.display_name || 'Technician'),
    email: row.email ? String(row.email) : undefined,
    region: String(row.region || 'Ernakulam / Kochi, Kerala'),
    primaryTrade: String(row.primary_trade || 'AC & Refrigeration + Electrical'),
    preferredLanguage: String(row.preferred_language || 'Malayalam + English (Manglish)'),
    wakeWordEnabled: Boolean(row.wake_word_enabled ?? true),
    wakeWordSensitivity: Number(row.wake_word_sensitivity ?? 0.72),
    quietMode: Boolean(row.quiet_mode ?? false),
    autonomyLevel: Number(row.autonomy_level ?? 2) as AutonomyLevel,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function toCustomerRow(uid: string, cust: Customer) {
  const id = sanitizeDocumentId(cust.id, 'cust');
  const name = clampString(cust.name, 120, 'Customer') || 'Customer';
  return {
    id,
    owner_id: uid,
    name,
    normalized_name: clampString(cust.normalizedName || normalizeCustomerName(name), 120),
    phone: clampString(cust.phone, 40, ''),
    area: clampString(cust.area, 120, 'Kochi, Kerala'),
    address: clampString(cust.address, 300, ''),
    equipment_summary: clampString(cust.equipmentSummary, 300, ''),
    equipment_refs: cust.equipmentRefs || [],
    notes: clampString(cust.notes, 600, ''),
    total_jobs: clampNonNegativeNumber(cust.totalJobs, 0),
    last_visit_date: clampString(cust.lastVisitDate, 64, new Date().toISOString().split('T')[0]),
    verification_state: cust.verificationState || 'CONFIRMED',
    sync_state: cust.syncState || 'SYNCED',
  };
}

export function fromCustomerRow(row: Record<string, unknown>): Customer {
  return {
    id: String(row.id || ''),
    ownerId: String(row.owner_id || ''),
    name: String(row.name || 'Customer'),
    normalizedName: row.normalized_name ? String(row.normalized_name) : undefined,
    phone: String(row.phone || ''),
    area: String(row.area || 'Kochi, Kerala'),
    address: String(row.address || ''),
    equipmentSummary: String(row.equipment_summary || ''),
    equipmentRefs: Array.isArray(row.equipment_refs) ? row.equipment_refs : [],
    notes: String(row.notes || ''),
    totalJobs: Number(row.total_jobs ?? 0),
    lastVisitDate: String(row.last_visit_date || ''),
    verificationState: (row.verification_state as VerificationState) || 'CONFIRMED',
    syncState: (row.sync_state as SyncState) || 'SYNCED',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function toJobRow(uid: string, job: ServiceJob) {
  const id = sanitizeDocumentId(job.id, 'job');
  return {
    id,
    owner_id: uid,
    customer_id: sanitizeDocumentId(job.customerId, 'cust'),
    customer_name: clampString(job.customerName, 120, 'Walk-in Customer') || 'Walk-in Customer',
    customer_area: clampString(job.customerArea, 120, 'Kochi, Kerala'),
    equipment_id: job.equipmentId ? clampString(job.equipmentId, 128) : null,
    equipment: clampString(job.equipment, 160, 'Service Equipment'),
    complaint: clampString(job.complaint, 500, ''),
    diagnosis: clampString(job.diagnosis, 500, ''),
    repair_details: clampString(job.repairDetails, 800, ''),
    parts: job.parts || [],
    parts_summary: clampString(job.partsSummary, 500, ''),
    parts_total: clampNonNegativeNumber(job.partsTotal, 0),
    labour_charge: clampNonNegativeNumber(job.labourCharge, 0),
    other_charges: clampNonNegativeNumber(job.otherCharges, 0),
    discount: clampNonNegativeNumber(job.discount, 0),
    grand_total: clampNonNegativeNumber(job.grandTotal, 0),
    warranty_days: clampNonNegativeNumber(job.warrantyDays, 0),
    warranty_expires_at: clampString(job.warrantyExpiresAt, 64, ''),
    status: job.status || 'DRAFT',
    verification_state: job.verificationState || 'CONFIRMED',
    confirmation_status: job.confirmationStatus || 'CONFIRMED',
    source_transcript: job.sourceTranscript ? clampString(job.sourceTranscript, 2000) : null,
    source_language: job.sourceLanguage || null,
    extraction_confidence:
      job.extractionConfidence !== undefined && job.extractionConfidence !== null
        ? Math.min(1, Math.max(0, Number(job.extractionConfidence)))
        : null,
    source_reference: clampString(job.sourceReference, 200, 'Technician Record'),
    sync_state: job.syncState || 'SYNCED',
    completed_at: job.completedAt || null,
  };
}

export function fromJobRow(row: Record<string, unknown>): ServiceJob {
  return {
    id: String(row.id || ''),
    ownerId: String(row.owner_id || ''),
    customerId: String(row.customer_id || ''),
    customerName: String(row.customer_name || ''),
    customerArea: String(row.customer_area || ''),
    equipmentId: row.equipment_id ? String(row.equipment_id) : undefined,
    equipment: String(row.equipment || ''),
    complaint: String(row.complaint || ''),
    diagnosis: String(row.diagnosis || ''),
    repairDetails: String(row.repair_details || ''),
    parts: Array.isArray(row.parts) ? row.parts : undefined,
    partsSummary: String(row.parts_summary || ''),
    partsTotal: Number(row.parts_total ?? 0),
    labourCharge: Number(row.labour_charge ?? 0),
    otherCharges: Number(row.other_charges ?? 0),
    discount: Number(row.discount ?? 0),
    grandTotal: Number(row.grand_total ?? 0),
    warrantyDays: Number(row.warranty_days ?? 0),
    warrantyExpiresAt: String(row.warranty_expires_at || ''),
    status: (row.status as JobStatus) || 'DRAFT',
    verificationState: (row.verification_state as VerificationState) || 'CONFIRMED',
    confirmationStatus: (row.confirmation_status as ServiceJob['confirmationStatus']) || 'CONFIRMED',
    sourceTranscript: row.source_transcript ? String(row.source_transcript) : undefined,
    sourceLanguage: (row.source_language as SourceLanguage) || undefined,
    extractionConfidence:
      row.extraction_confidence !== null && row.extraction_confidence !== undefined
        ? Number(row.extraction_confidence)
        : null,
    sourceReference: String(row.source_reference || 'Technician Record'),
    syncState: (row.sync_state as SyncState) || 'SYNCED',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    completedAt: row.completed_at ? String(row.completed_at) : undefined,
  };
}

export function toFollowUpRow(uid: string, fu: FollowUp) {
  return {
    id: sanitizeDocumentId(fu.id, 'fu'),
    owner_id: uid,
    customer_id: sanitizeDocumentId(fu.customerId, 'cust'),
    customer_name: clampString(fu.customerName, 120, 'Customer'),
    job_id: sanitizeDocumentId(fu.jobId, 'job'),
    equipment: clampString(fu.equipment, 160, ''),
    title: fu.title ? clampString(fu.title, 200) : null,
    description: fu.description ? clampString(fu.description, 600) : null,
    reason: clampString(fu.reason, 400, ''),
    due_date: clampString(fu.dueDate, 64, ''),
    status: fu.status || 'PENDING',
    source: fu.source ? clampString(fu.source, 160) : null,
    snoozed_until: fu.snoozedUntil ? clampString(fu.snoozedUntil, 64) : null,
  };
}

export function fromFollowUpRow(row: Record<string, unknown>): FollowUp {
  return {
    id: String(row.id || ''),
    ownerId: String(row.owner_id || ''),
    customerId: String(row.customer_id || ''),
    customerName: String(row.customer_name || ''),
    jobId: String(row.job_id || ''),
    equipment: String(row.equipment || ''),
    title: row.title ? String(row.title) : undefined,
    description: row.description ? String(row.description) : undefined,
    reason: String(row.reason || ''),
    dueDate: String(row.due_date || ''),
    status: (row.status as FollowUpStatus) || 'PENDING',
    source: row.source ? String(row.source) : undefined,
    snoozedUntil: row.snoozed_until ? String(row.snoozed_until) : undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function toRecommendationRow(uid: string, rec: Recommendation) {
  const id = sanitizeDocumentId(rec.id, 'rec');
  return {
    id,
    owner_id: uid,
    trigger_event: clampString(rec.triggerEvent, 120, 'PROACTIVE_CHECK'),
    customer_id: clampString(rec.customerId, 128, ''),
    customer_name: clampString(rec.customerName, 120, ''),
    job_id: clampString(rec.jobId, 128, ''),
    title: clampString(rec.title, 200, 'Recommendation'),
    explanation: clampString(rec.explanation, 600, ''),
    priority: rec.priority || 'MEDIUM',
    suggested_action: clampString(rec.suggestedAction, 300, ''),
    requires_approval: Boolean(rec.requiresApproval),
    autonomy_level: Math.min(3, Math.max(0, Number(rec.autonomyLevel) ?? 2)) as AutonomyLevel,
    state: rec.state || 'ACTIVE',
    dedup_key: clampString(rec.dedupKey, 180, id),
    expires_at: rec.expiresAt || null,
    cooldown_until: rec.cooldownUntil || null,
    resolved_at: rec.resolvedAt || null,
  };
}

export function fromRecommendationRow(row: Record<string, unknown>): Recommendation {
  return {
    id: String(row.id || ''),
    ownerId: String(row.owner_id || ''),
    triggerEvent: String(row.trigger_event || ''),
    customerId: String(row.customer_id || ''),
    customerName: String(row.customer_name || ''),
    jobId: String(row.job_id || ''),
    title: String(row.title || ''),
    explanation: String(row.explanation || ''),
    priority: (row.priority as RecommendationPriority) || 'MEDIUM',
    suggestedAction: String(row.suggested_action || ''),
    requiresApproval: Boolean(row.requires_approval),
    autonomyLevel: Number(row.autonomy_level ?? 2) as AutonomyLevel,
    state: (row.state as RecommendationState) || 'ACTIVE',
    dedupKey: String(row.dedup_key || ''),
    expiresAt: row.expires_at ? String(row.expires_at) : undefined,
    cooldownUntil: row.cooldown_until ? String(row.cooldown_until) : undefined,
    resolvedAt: row.resolved_at ? String(row.resolved_at) : undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function toMemoryRow(uid: string, mem: MemoryItem) {
  return {
    id: sanitizeDocumentId(mem.id, 'mem'),
    owner_id: uid,
    category: mem.category || 'EPISODIC',
    customer_id: clampString(mem.customerId, 128, ''),
    job_id: clampString(mem.jobId, 128, ''),
    title: clampString(mem.title, 200, 'Memory Record'),
    content: clampString(mem.content, 1000, ''),
    source: clampString(mem.source, 160, 'Confirmed Record'),
    verification_state: mem.verificationState || 'CONFIRMED',
    confidence: Math.min(1, Math.max(0, Number(mem.confidence) ?? 1)),
  };
}

export function fromMemoryRow(row: Record<string, unknown>): MemoryItem {
  return {
    id: String(row.id || ''),
    ownerId: String(row.owner_id || ''),
    category: (row.category as MemoryCategory) || 'EPISODIC',
    customerId: String(row.customer_id || ''),
    jobId: String(row.job_id || ''),
    title: String(row.title || ''),
    content: String(row.content || ''),
    source: String(row.source || ''),
    verificationState: (row.verification_state as VerificationState) || 'CONFIRMED',
    confidence: Number(row.confidence ?? 1),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function toActivityRow(uid: string, act: ActivityLog) {
  return {
    id: sanitizeDocumentId(act.id, 'act'),
    owner_id: uid,
    action_type: clampString(act.actionType, 120, 'ACTION_LOGGED'),
    summary: clampString(act.summary, 500, ''),
    autonomy_level: Math.min(3, Math.max(0, Number(act.autonomyLevel) ?? 2)) as AutonomyLevel,
    approved_by_user: Boolean(act.approvedByUser),
    reference_id: clampString(act.referenceId, 128, ''),
  };
}

export function fromActivityRow(row: Record<string, unknown>): ActivityLog {
  return {
    id: String(row.id || ''),
    ownerId: String(row.owner_id || ''),
    actionType: String(row.action_type || ''),
    summary: String(row.summary || ''),
    autonomyLevel: Number(row.autonomy_level ?? 2) as AutonomyLevel,
    approvedByUser: Boolean(row.approved_by_user),
    referenceId: String(row.reference_id || ''),
    createdAt: row.created_at,
  };
}
