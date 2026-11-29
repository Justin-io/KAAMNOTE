import { getSupabaseClient } from '../lib/supabase';
import {
  fromActivityRow,
  fromCustomerRow,
  fromFollowUpRow,
  fromJobRow,
  fromMemoryRow,
  fromProfileRow,
  fromRecommendationRow,
  sanitizeDocumentId,
  toActivityRow,
  toCustomerRow,
  toFollowUpRow,
  toJobRow,
  toMemoryRow,
  toProfileRow,
  toRecommendationRow,
} from '../lib/supabaseMappers';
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
  SyncState,
  UserProfile,
  VerificationState,
} from '../types/kaamnote';

export type {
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
  SyncState,
  UserProfile,
  VerificationState,
};

export interface UserProfilePatch {
  displayName?: string;
  email?: string;
  region?: string;
  primaryTrade?: string;
  preferredLanguage?: string;
  wakeWordEnabled?: boolean;
  wakeWordSensitivity?: number;
  quietMode?: boolean;
  autonomyLevel?: AutonomyLevel;
}

export interface CustomerCreateInput {
  id?: string;
  name: string;
  phone: string;
  area: string;
  address: string;
  equipmentSummary: string;
  notes?: string;
  totalJobs?: number;
  lastVisitDate?: string;
  verificationState?: VerificationState;
  syncState?: SyncState;
}

export interface CustomerUpdatePatch {
  name?: string;
  normalizedName?: string;
  phone?: string;
  area?: string;
  address?: string;
  equipmentSummary?: string;
  notes?: string;
  totalJobs?: number;
  lastVisitDate?: string;
  verificationState?: VerificationState;
  syncState?: SyncState;
}

export interface ServiceJobCreateInput {
  id?: string;
  customerId: string;
  customerName: string;
  customerArea: string;
  equipment: string;
  complaint: string;
  diagnosis: string;
  repairDetails: string;
  partsSummary: string;
  partsTotal: number;
  labourCharge: number;
  otherCharges: number;
  discount: number;
  grandTotal: number;
  warrantyDays: number;
  warrantyExpiresAt: string;
  status: JobStatus;
  verificationState?: VerificationState;
  sourceReference?: string;
  syncState?: SyncState;
}

export interface ServiceJobUpdatePatch {
  customerId?: string;
  customerName?: string;
  customerArea?: string;
  equipment?: string;
  complaint?: string;
  diagnosis?: string;
  repairDetails?: string;
  partsSummary?: string;
  partsTotal?: number;
  labourCharge?: number;
  otherCharges?: number;
  discount?: number;
  grandTotal?: number;
  warrantyDays?: number;
  warrantyExpiresAt?: string;
  status?: JobStatus;
  verificationState?: VerificationState;
  sourceReference?: string;
  syncState?: SyncState;
}

export interface FollowUpUpdatePatch {
  reason?: string;
  dueDate?: string;
  status?: FollowUpStatus;
  snoozedUntil?: string;
}

export interface RecommendationUpdatePatch {
  state?: RecommendationState;
  priority?: RecommendationPriority;
  explanation?: string;
  suggestedAction?: string;
  cooldownUntil?: string;
  resolvedAt?: string;
}

export interface MemoryItemUpdatePatch {
  title?: string;
  content?: string;
  verificationState?: VerificationState;
  confidence?: number;
}

export interface AtomicJobSavePayload {
  job: ServiceJob;
  memory: MemoryItem;
  activity: ActivityLog;
  followUp?: FollowUp | null;
  recommendations?: Recommendation[];
  updatedCustomer?: Customer | null;
}

export interface WorkspaceSnapshotHandlers {
  onProfile: (profile: UserProfile | null) => void;
  onCustomers: (customers: Customer[]) => void;
  onJobs: (jobs: ServiceJob[]) => void;
  onFollowUps: (followups: FollowUp[]) => void;
  onRecommendations: (recommendations: Recommendation[]) => void;
  onMemories: (memories: MemoryItem[]) => void;
  onActivity: (activity: ActivityLog[]) => void;
}

function requireSupabase() {
  const client = getSupabaseClient();
  if (!client) {
    throw new Error('Supabase client is not configured');
  }
  return client;
}

async function ensureParentProfileExists(uid: string): Promise<void> {
  const sb = requireSupabase();
  const { data } = await sb.from('user_profiles').select('uid').eq('uid', uid).maybeSingle();
  if (!data) {
    const defaultProfile: UserProfile = {
      uid,
      displayName: 'Rajesh Nair',
      region: 'Ernakulam / Kochi, Kerala',
      primaryTrade: 'AC & Refrigeration + Electrical',
      preferredLanguage: 'Malayalam + English (Manglish)',
      wakeWordEnabled: true,
      wakeWordSensitivity: 0.72,
      quietMode: false,
      autonomyLevel: 2,
    };
    const { error } = await sb.from('user_profiles').upsert(toProfileRow(uid, defaultProfile));
    if (error) throw error;
  }
}

export async function getUserProfile(uid: string): Promise<UserProfile | null> {
  const sb = requireSupabase();
  const { data, error } = await sb.from('user_profiles').select('*').eq('uid', uid).maybeSingle();
  if (error) throw error;
  return data ? fromProfileRow(data) : null;
}

export async function updateUserProfileTransaction(
  uid: string,
  patch: UserProfilePatch
): Promise<void> {
  const sb = requireSupabase();
  const existing = await getUserProfile(uid);
  const merged: UserProfile = {
    uid,
    displayName: patch.displayName ?? existing?.displayName ?? 'Rajesh Nair',
    email: patch.email ?? existing?.email,
    region: patch.region ?? existing?.region ?? 'Ernakulam / Kochi, Kerala',
    primaryTrade: patch.primaryTrade ?? existing?.primaryTrade ?? 'AC & Electrical',
    preferredLanguage:
      patch.preferredLanguage ?? existing?.preferredLanguage ?? 'Malayalam + English (Manglish)',
    wakeWordEnabled: patch.wakeWordEnabled ?? existing?.wakeWordEnabled ?? true,
    wakeWordSensitivity: patch.wakeWordSensitivity ?? existing?.wakeWordSensitivity ?? 0.72,
    quietMode: patch.quietMode ?? existing?.quietMode ?? false,
    autonomyLevel: patch.autonomyLevel ?? existing?.autonomyLevel ?? 2,
  };
  const { error } = await sb.from('user_profiles').upsert(toProfileRow(uid, merged));
  if (error) throw error;
}

export async function createCustomerTransaction(
  uid: string,
  input: CustomerCreateInput
): Promise<Customer> {
  const sb = requireSupabase();
  await ensureParentProfileExists(uid);
  const customerId = sanitizeDocumentId(input.id, 'cust');
  const customerRecord: Customer = {
    id: customerId,
    ownerId: uid,
    name: input.name,
    phone: input.phone,
    area: input.area,
    address: input.address,
    equipmentSummary: input.equipmentSummary,
    notes: input.notes || '',
    totalJobs: input.totalJobs ?? 0,
    lastVisitDate: input.lastVisitDate || new Date().toISOString().split('T')[0],
    verificationState: input.verificationState || 'CONFIRMED',
    syncState: input.syncState || 'SYNCED',
  };
  const { error } = await sb.from('customers').upsert(toCustomerRow(uid, customerRecord));
  if (error) throw error;
  return customerRecord;
}

export async function updateCustomerTransaction(
  uid: string,
  customerId: string,
  patch: CustomerUpdatePatch
): Promise<Customer> {
  const sb = requireSupabase();
  const cleanId = sanitizeDocumentId(customerId, 'cust');
  const { data: existing, error: getErr } = await sb
    .from('customers')
    .select('*')
    .eq('owner_id', uid)
    .eq('id', cleanId)
    .single();
  if (getErr || !existing) throw getErr || new Error(`Customer ${cleanId} does not exist`);

  const merged: Customer = { ...fromCustomerRow(existing), ...patch, id: cleanId, ownerId: uid };
  const { error } = await sb
    .from('customers')
    .update(toCustomerRow(uid, merged))
    .eq('owner_id', uid)
    .eq('id', cleanId);
  if (error) throw error;
  return merged;
}

export async function deleteCustomerTransaction(uid: string, customerId: string): Promise<void> {
  const sb = requireSupabase();
  const cleanId = sanitizeDocumentId(customerId, 'cust');
  const { error } = await sb
    .from('customers')
    .delete()
    .eq('owner_id', uid)
    .eq('id', cleanId);
  if (error) throw error;
}

export async function createJobTransaction(
  uid: string,
  input: ServiceJobCreateInput
): Promise<ServiceJob> {
  const sb = requireSupabase();
  await ensureParentProfileExists(uid);
  const jobId = sanitizeDocumentId(input.id, 'job');
  const record: ServiceJob = {
    id: jobId,
    ownerId: uid,
    customerId: sanitizeDocumentId(input.customerId, 'cust'),
    customerName: input.customerName,
    customerArea: input.customerArea,
    equipment: input.equipment,
    complaint: input.complaint,
    diagnosis: input.diagnosis,
    repairDetails: input.repairDetails,
    partsSummary: input.partsSummary,
    partsTotal: input.partsTotal,
    labourCharge: input.labourCharge,
    otherCharges: input.otherCharges,
    discount: input.discount,
    grandTotal: input.grandTotal,
    warrantyDays: input.warrantyDays,
    warrantyExpiresAt: input.warrantyExpiresAt,
    status: input.status,
    verificationState: input.verificationState || 'CONFIRMED',
    sourceReference: input.sourceReference || 'Technician Record',
    syncState: input.syncState || 'SYNCED',
  };
  const { error } = await sb.from('service_jobs').upsert(toJobRow(uid, record));
  if (error) throw error;
  return record;
}

export async function updateJobTransaction(
  uid: string,
  jobId: string,
  patch: ServiceJobUpdatePatch
): Promise<ServiceJob> {
  const sb = requireSupabase();
  const cleanId = sanitizeDocumentId(jobId, 'job');
  const { data: existing, error: getErr } = await sb
    .from('service_jobs')
    .select('*')
    .eq('owner_id', uid)
    .eq('id', cleanId)
    .single();
  if (getErr || !existing) throw getErr || new Error(`ServiceJob ${cleanId} does not exist`);

  const merged: ServiceJob = { ...fromJobRow(existing), ...patch, id: cleanId, ownerId: uid };
  const { error } = await sb
    .from('service_jobs')
    .update(toJobRow(uid, merged))
    .eq('owner_id', uid)
    .eq('id', cleanId);
  if (error) throw error;
  return merged;
}

export async function deleteJobTransaction(uid: string, jobId: string): Promise<void> {
  const sb = requireSupabase();
  const cleanId = sanitizeDocumentId(jobId, 'job');
  const { error } = await sb
    .from('service_jobs')
    .delete()
    .eq('owner_id', uid)
    .eq('id', cleanId);
  if (error) throw error;
}

export async function saveConfirmedJobAtomicTransaction(
  uid: string,
  payload: AtomicJobSavePayload
): Promise<void> {
  const sb = requireSupabase();
  await ensureParentProfileExists(uid);

  // Use Postgres atomic SECURITY INVOKER RPC when deployed; fallback to sequential upserts if RPC absent
  const { error: rpcErr } = await sb.rpc('save_confirmed_job_atomic', { payload });
  if (!rpcErr) return;

  const { error: jobErr } = await sb.from('service_jobs').upsert(toJobRow(uid, payload.job));
  if (jobErr) throw jobErr;

  const { error: memErr } = await sb.from('memories').upsert(toMemoryRow(uid, payload.memory));
  if (memErr) throw memErr;

  const { error: actErr } = await sb
    .from('activity_logs')
    .insert(toActivityRow(uid, payload.activity));
  if (actErr) throw actErr;

  if (payload.followUp) {
    const { error: fuErr } = await sb.from('follow_ups').upsert(toFollowUpRow(uid, payload.followUp));
    if (fuErr) throw fuErr;
  }

  if (payload.updatedCustomer) {
    const { error: custErr } = await sb
      .from('customers')
      .upsert(toCustomerRow(uid, payload.updatedCustomer));
    if (custErr) throw custErr;
  }

  if (payload.recommendations && payload.recommendations.length > 0) {
    const { error: recErr } = await sb
      .from('recommendations')
      .upsert(payload.recommendations.map((r) => toRecommendationRow(uid, r)));
    if (recErr) throw recErr;
  }
}

export async function updateFollowUpTransaction(
  uid: string,
  followupId: string,
  patch: FollowUpUpdatePatch
): Promise<void> {
  const sb = requireSupabase();
  const cleanId = sanitizeDocumentId(followupId, 'fu');
  const updateFields: Record<string, unknown> = {};
  if (patch.reason !== undefined) updateFields.reason = patch.reason.slice(0, 400);
  if (patch.dueDate !== undefined) updateFields.due_date = patch.dueDate.slice(0, 64);
  if (patch.status !== undefined) updateFields.status = patch.status;
  if (patch.snoozedUntil !== undefined) updateFields.snoozed_until = patch.snoozedUntil;

  const { error } = await sb
    .from('follow_ups')
    .update(updateFields)
    .eq('owner_id', uid)
    .eq('id', cleanId);
  if (error) throw error;
}

export async function updateRecommendationTransaction(
  uid: string,
  recommendationId: string,
  patch: RecommendationUpdatePatch
): Promise<void> {
  const sb = requireSupabase();
  const cleanId = sanitizeDocumentId(recommendationId, 'rec');
  const updateFields: Record<string, unknown> = {};
  if (patch.state !== undefined) updateFields.state = patch.state;
  if (patch.priority !== undefined) updateFields.priority = patch.priority;
  if (patch.explanation !== undefined) updateFields.explanation = patch.explanation.slice(0, 600);
  if (patch.suggestedAction !== undefined)
    updateFields.suggested_action = patch.suggestedAction.slice(0, 300);
  if (patch.cooldownUntil !== undefined) updateFields.cooldown_until = patch.cooldownUntil;
  if (patch.resolvedAt !== undefined) updateFields.resolved_at = patch.resolvedAt;

  const { error } = await sb
    .from('recommendations')
    .update(updateFields)
    .eq('owner_id', uid)
    .eq('id', cleanId);
  if (error) throw error;
}

export async function resolveRecommendationAtomicTransaction(
  uid: string,
  recommendationId: string,
  activityLog: ActivityLog,
  patchedJob?: ServiceJob | null
): Promise<void> {
  const sb = requireSupabase();
  await ensureParentProfileExists(uid);

  await updateRecommendationTransaction(uid, recommendationId, {
    state: 'RESOLVED',
    resolvedAt: new Date().toISOString(),
  });

  if (patchedJob) {
    const { error: jobErr } = await sb
      .from('service_jobs')
      .update(toJobRow(uid, patchedJob))
      .eq('owner_id', uid)
      .eq('id', sanitizeDocumentId(patchedJob.id, 'job'));
    if (jobErr) throw jobErr;
  }

  const { error: actErr } = await sb.from('activity_logs').insert(toActivityRow(uid, activityLog));
  if (actErr) throw actErr;
}

export async function updateMemoryItemTransaction(
  uid: string,
  memoryId: string,
  patch: MemoryItemUpdatePatch
): Promise<void> {
  const sb = requireSupabase();
  const cleanId = sanitizeDocumentId(memoryId, 'mem');
  const updateFields: Record<string, unknown> = {};
  if (patch.title !== undefined) updateFields.title = patch.title.slice(0, 200);
  if (patch.content !== undefined) updateFields.content = patch.content.slice(0, 1000);
  if (patch.verificationState !== undefined)
    updateFields.verification_state = patch.verificationState;
  if (patch.confidence !== undefined)
    updateFields.confidence = Math.min(1, Math.max(0, Number(patch.confidence)));

  const { error } = await sb
    .from('memories')
    .update(updateFields)
    .eq('owner_id', uid)
    .eq('id', cleanId);
  if (error) throw error;
}

export async function bootstrapUserWorkspaceTransaction(
  uid: string,
  seed: {
    profile: UserProfile;
    customers: Customer[];
    jobs: ServiceJob[];
    followups: FollowUp[];
    recommendations: Recommendation[];
    memories: MemoryItem[];
    activity?: ActivityLog[];
  }
): Promise<void> {
  const sb = requireSupabase();
  const existingProfile = await getUserProfile(uid);
  if (existingProfile) return;

  const { error: profErr } = await sb.from('user_profiles').insert(toProfileRow(uid, seed.profile));
  if (profErr) throw profErr;

  if (seed.customers.length > 0) {
    await sb.from('customers').upsert(seed.customers.map((c) => toCustomerRow(uid, c)));
  }
  if (seed.jobs.length > 0) {
    await sb.from('service_jobs').upsert(seed.jobs.map((j) => toJobRow(uid, j)));
  }
  if (seed.followups.length > 0) {
    await sb.from('follow_ups').upsert(seed.followups.map((f) => toFollowUpRow(uid, f)));
  }
  if (seed.recommendations.length > 0) {
    await sb
      .from('recommendations')
      .upsert(seed.recommendations.map((r) => toRecommendationRow(uid, r)));
  }
  if (seed.memories.length > 0) {
    await sb.from('memories').upsert(seed.memories.map((m) => toMemoryRow(uid, m)));
  }
  if (seed.activity && seed.activity.length > 0) {
    await sb.from('activity_logs').upsert(seed.activity.map((a) => toActivityRow(uid, a)));
  }
}

export function subscribeToUserWorkspace(
  uid: string,
  handlers: WorkspaceSnapshotHandlers
): () => void {
  const sb = getSupabaseClient();
  if (!sb) return () => {};

  const fetchAll = async () => {
    const [profRes, custRes, jobsRes, fuRes, recRes, memRes, actRes] = await Promise.all([
      sb.from('user_profiles').select('*').eq('uid', uid).maybeSingle(),
      sb.from('customers').select('*').eq('owner_id', uid).order('updated_at', { ascending: false }),
      sb.from('service_jobs').select('*').eq('owner_id', uid).order('updated_at', { ascending: false }),
      sb.from('follow_ups').select('*').eq('owner_id', uid).order('due_date', { ascending: true }),
      sb.from('recommendations').select('*').eq('owner_id', uid).order('created_at', { ascending: false }),
      sb.from('memories').select('*').eq('owner_id', uid).order('created_at', { ascending: false }),
      sb.from('activity_logs').select('*').eq('owner_id', uid).order('created_at', { ascending: false }),
    ]);

    handlers.onProfile(profRes.data ? fromProfileRow(profRes.data) : null);
    if (custRes.data) handlers.onCustomers(custRes.data.map(fromCustomerRow));
    if (jobsRes.data) handlers.onJobs(jobsRes.data.map(fromJobRow));
    if (fuRes.data) handlers.onFollowUps(fuRes.data.map(fromFollowUpRow));
    if (recRes.data) handlers.onRecommendations(recRes.data.map(fromRecommendationRow));
    if (memRes.data) handlers.onMemories(memRes.data.map(fromMemoryRow));
    if (actRes.data) handlers.onActivity(actRes.data.map(fromActivityRow));
  };

  fetchAll().catch((err) => console.error('Supabase initial workspace sync error:', err));

  const channel = sb
    .channel(`kaamnote_workspace_${uid}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', filter: `owner_id=eq.${uid}` },
      () => {
        fetchAll().catch(() => {});
      }
    )
    .subscribe();

  return () => {
    sb.removeChannel(channel);
  };
}
