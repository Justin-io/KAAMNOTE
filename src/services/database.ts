import {
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  runTransaction,
  serverTimestamp,
  Transaction,
  Unsubscribe,
} from 'firebase/firestore';
import {
  db,
  handleFirestoreError,
  OperationType,
} from '../lib/firebase';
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

export type CollectionName =
  | 'users'
  | 'customers'
  | 'jobs'
  | 'followups'
  | 'activity'
  | 'recommendations'
  | 'memories';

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

export interface FollowUpCreateInput {
  id?: string;
  customerId: string;
  customerName: string;
  jobId: string;
  equipment: string;
  reason: string;
  dueDate: string;
  status?: FollowUpStatus;
}

export interface FollowUpUpdatePatch {
  reason?: string;
  dueDate?: string;
  status?: FollowUpStatus;
}

export interface RecommendationCreateInput {
  id?: string;
  triggerEvent: string;
  customerId: string;
  customerName: string;
  jobId: string;
  title: string;
  explanation: string;
  priority: RecommendationPriority;
  suggestedAction: string;
  requiresApproval: boolean;
  autonomyLevel: AutonomyLevel;
  state?: RecommendationState;
  dedupKey: string;
}

export interface RecommendationUpdatePatch {
  state?: RecommendationState;
  priority?: RecommendationPriority;
  explanation?: string;
  suggestedAction?: string;
}

export interface MemoryItemCreateInput {
  id?: string;
  category: MemoryCategory;
  customerId: string;
  jobId: string;
  title: string;
  content: string;
  source: string;
  verificationState?: VerificationState;
  confidence?: number;
}

export interface MemoryItemUpdatePatch {
  title?: string;
  content?: string;
  verificationState?: VerificationState;
  confidence?: number;
}

export interface ActivityLogCreateInput {
  id?: string;
  actionType: string;
  summary: string;
  autonomyLevel: AutonomyLevel;
  approvedByUser: boolean;
  referenceId: string;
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

// ============================================================================
// Validation & Sanitization Helpers (Synchronized with firebase-blueprint.json & firestore.rules)
// ============================================================================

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

function sanitizeUserProfilePayload(uid: string, profile: UserProfile) {
  const cleanUid = sanitizeDocumentId(uid, 'usr');
  const base: Record<string, unknown> = {
    uid: cleanUid,
    displayName: clampString(profile.displayName, 120, 'Technician') || 'Technician',
    region: clampString(profile.region, 80, 'Kochi, Kerala'),
    primaryTrade: clampString(profile.primaryTrade, 80, 'AC & Electrical'),
    preferredLanguage: clampString(profile.preferredLanguage, 40, 'Malayalam & English'),
    wakeWordEnabled: Boolean(profile.wakeWordEnabled),
    wakeWordSensitivity: Math.min(1, Math.max(0, Number(profile.wakeWordSensitivity) || 0.72)),
    quietMode: Boolean(profile.quietMode),
    autonomyLevel: Math.min(3, Math.max(0, Number(profile.autonomyLevel) ?? 2)) as AutonomyLevel,
  };
  if (profile.email && typeof profile.email === 'string') {
    base.email = clampString(profile.email, 200);
  }
  return base;
}

function sanitizeCustomerPayload(uid: string, customerId: string, cust: Customer) {
  return {
    id: customerId,
    ownerId: uid,
    name: clampString(cust.name, 120, 'Customer') || 'Customer',
    phone: clampString(cust.phone, 40, ''),
    area: clampString(cust.area, 120, 'Kochi'),
    address: clampString(cust.address, 300, ''),
    equipmentSummary: clampString(cust.equipmentSummary, 300, ''),
    notes: clampString(cust.notes, 600, ''),
    totalJobs: clampNonNegativeNumber(cust.totalJobs, 0),
    lastVisitDate: clampString(cust.lastVisitDate, 64, new Date().toISOString().split('T')[0]),
    verificationState: cust.verificationState || 'CONFIRMED',
    syncState: cust.syncState || 'SYNCED',
  };
}

function sanitizeServiceJobPayload(uid: string, jobId: string, job: ServiceJob) {
  return {
    id: jobId,
    ownerId: uid,
    customerId: sanitizeDocumentId(job.customerId, 'cust'),
    customerName: clampString(job.customerName, 120, 'Walk-in Customer') || 'Walk-in Customer',
    customerArea: clampString(job.customerArea, 120, 'Kochi'),
    equipment: clampString(job.equipment, 160, 'Appliance'),
    complaint: clampString(job.complaint, 500, ''),
    diagnosis: clampString(job.diagnosis, 500, ''),
    repairDetails: clampString(job.repairDetails, 800, ''),
    partsSummary: clampString(job.partsSummary, 500, ''),
    partsTotal: clampNonNegativeNumber(job.partsTotal, 0),
    labourCharge: clampNonNegativeNumber(job.labourCharge, 0),
    otherCharges: clampNonNegativeNumber(job.otherCharges, 0),
    discount: clampNonNegativeNumber(job.discount, 0),
    grandTotal: clampNonNegativeNumber(job.grandTotal, 0),
    warrantyDays: clampNonNegativeNumber(job.warrantyDays, 0),
    warrantyExpiresAt: clampString(job.warrantyExpiresAt, 64, ''),
    status: job.status || 'DRAFT',
    verificationState: job.verificationState || 'CONFIRMED',
    sourceReference: clampString(job.sourceReference, 200, 'Technician Record'),
    syncState: job.syncState || 'SYNCED',
  };
}

function sanitizeFollowUpPayload(uid: string, followupId: string, followUp: FollowUp) {
  return {
    id: followupId,
    ownerId: uid,
    customerId: sanitizeDocumentId(followUp.customerId, 'cust'),
    customerName: clampString(followUp.customerName, 120, 'Customer'),
    jobId: sanitizeDocumentId(followUp.jobId, 'job'),
    equipment: clampString(followUp.equipment, 160, ''),
    reason: clampString(followUp.reason, 400, ''),
    dueDate: clampString(followUp.dueDate, 64, ''),
    status: followUp.status || 'PENDING',
  };
}

function sanitizeRecommendationPayload(uid: string, recId: string, rec: Recommendation) {
  return {
    id: recId,
    ownerId: uid,
    triggerEvent: clampString(rec.triggerEvent, 120, 'PROACTIVE_CHECK'),
    customerId: clampString(rec.customerId, 128, ''),
    customerName: clampString(rec.customerName, 120, ''),
    jobId: clampString(rec.jobId, 128, ''),
    title: clampString(rec.title, 200, 'Recommendation'),
    explanation: clampString(rec.explanation, 600, ''),
    priority: rec.priority || 'MEDIUM',
    suggestedAction: clampString(rec.suggestedAction, 300, ''),
    requiresApproval: Boolean(rec.requiresApproval),
    autonomyLevel: Math.min(3, Math.max(0, Number(rec.autonomyLevel) ?? 2)) as AutonomyLevel,
    state: rec.state || 'ACTIVE',
    dedupKey: clampString(rec.dedupKey, 180, recId),
  };
}

function sanitizeMemoryPayload(uid: string, memoryId: string, mem: MemoryItem) {
  return {
    id: memoryId,
    ownerId: uid,
    category: mem.category || 'EPISODIC',
    customerId: clampString(mem.customerId, 128, ''),
    jobId: clampString(mem.jobId, 128, ''),
    title: clampString(mem.title, 200, 'Memory Record'),
    content: clampString(mem.content, 1000, ''),
    source: clampString(mem.source, 160, 'Confirmed Record'),
    verificationState: mem.verificationState || 'CONFIRMED',
    confidence: Math.min(1, Math.max(0, Number(mem.confidence) ?? 1)),
  };
}

function sanitizeActivityPayload(uid: string, activityId: string, act: ActivityLog) {
  return {
    id: activityId,
    ownerId: uid,
    actionType: clampString(act.actionType, 120, 'ACTION_LOGGED'),
    summary: clampString(act.summary, 500, ''),
    autonomyLevel: Math.min(3, Math.max(0, Number(act.autonomyLevel) ?? 2)) as AutonomyLevel,
    approvedByUser: Boolean(act.approvedByUser),
    referenceId: clampString(act.referenceId, 128, ''),
  };
}

/**
 * Ensures the parent `/users/{uid}` document exists within a transaction
 * before mutating any subcollection (`hasParentUser(uid)` security rule requirement).
 */
async function ensureParentUserInTransaction(
  transaction: Transaction,
  uid: string
): Promise<void> {
  const userRef = doc(db, 'users', uid);
  const userSnap = await transaction.get(userRef);
  if (!userSnap.exists()) {
    const defaultProfile: UserProfile = {
      uid,
      displayName: 'Rajesh Nair',
      region: 'Ernakulam / Kochi, Kerala',
      primaryTrade: 'AC & Refrigeration + Electrical',
      preferredLanguage: 'Malayalam & English',
      wakeWordEnabled: true,
      wakeWordSensitivity: 0.72,
      quietMode: false,
      autonomyLevel: 2,
    };
    transaction.set(userRef, {
      ...sanitizeUserProfilePayload(uid, defaultProfile),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }
}

// ============================================================================
// 1. USERS COLLECTION (`/users/{uid}`) — Transaction-Safe CRUD
// ============================================================================

export async function getUserProfile(uid: string): Promise<UserProfile | null> {
  const path = `users/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    return snap.exists() ? (snap.data() as UserProfile) : null;
  } catch (error) {
    return handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function upsertUserProfile(uid: string, profile: UserProfile): Promise<UserProfile> {
  const path = `users/${uid}`;
  const ref = doc(db, 'users', uid);
  try {
    await runTransaction(db, async (transaction) => {
      const existingSnap = await transaction.get(ref);
      const sanitized = sanitizeUserProfilePayload(uid, profile);
      if (!existingSnap.exists()) {
        transaction.set(ref, {
          ...sanitized,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        const existingData = existingSnap.data();
        transaction.set(ref, {
          ...sanitized,
          uid: existingData.uid,
          createdAt: existingData.createdAt,
          updatedAt: serverTimestamp(),
        });
      }
    });
    return { ...profile, uid };
  } catch (error) {
    return handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateUserProfileTransaction(
  uid: string,
  patch: UserProfilePatch
): Promise<void> {
  const path = `users/${uid}`;
  const ref = doc(db, 'users', uid);
  try {
    await runTransaction(db, async (transaction) => {
      const existingSnap = await transaction.get(ref);
      if (!existingSnap.exists()) {
        const fallbackProfile: UserProfile = {
          uid,
          displayName: patch.displayName || 'Rajesh Nair',
          email: patch.email,
          region: patch.region || 'Ernakulam / Kochi, Kerala',
          primaryTrade: patch.primaryTrade || 'AC & Electrical',
          preferredLanguage: patch.preferredLanguage || 'Malayalam & English',
          wakeWordEnabled: patch.wakeWordEnabled ?? true,
          wakeWordSensitivity: patch.wakeWordSensitivity ?? 0.72,
          quietMode: patch.quietMode ?? false,
          autonomyLevel: patch.autonomyLevel ?? 2,
        };
        transaction.set(ref, {
          ...sanitizeUserProfilePayload(uid, fallbackProfile),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        return;
      }

      const current = existingSnap.data() as UserProfile;
      const merged: UserProfile = {
        ...current,
        ...patch,
        uid,
      };
      const sanitized = sanitizeUserProfilePayload(uid, merged);
      transaction.update(ref, {
        ...sanitized,
        uid: current.uid,
        createdAt: current.createdAt,
        updatedAt: serverTimestamp(),
      });
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// ============================================================================
// 2. CUSTOMERS COLLECTION (`/users/{uid}/customers/{customerId}`) — Transaction-Safe CRUD
// ============================================================================

export async function getCustomer(uid: string, customerId: string): Promise<Customer | null> {
  const path = `users/${uid}/customers/${customerId}`;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'customers', customerId));
    return snap.exists() ? (snap.data() as Customer) : null;
  } catch (error) {
    return handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function listCustomers(uid: string): Promise<Customer[]> {
  const path = `users/${uid}/customers`;
  try {
    const snap = await getDocs(collection(db, 'users', uid, 'customers'));
    return snap.docs.map((d) => d.data() as Customer);
  } catch (error) {
    return handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createCustomerTransaction(
  uid: string,
  input: CustomerCreateInput
): Promise<Customer> {
  const customerId = sanitizeDocumentId(input.id, 'cust');
  const path = `users/${uid}/customers/${customerId}`;
  const customerRef = doc(db, 'users', uid, 'customers', customerId);

  const customerRecord: Customer = {
    id: customerId,
    ownerId: uid,
    name: clampString(input.name, 120, 'Customer') || 'Customer',
    phone: clampString(input.phone, 40, ''),
    area: clampString(input.area, 120, 'Kochi'),
    address: clampString(input.address, 300, ''),
    equipmentSummary: clampString(input.equipmentSummary, 300, ''),
    notes: clampString(input.notes, 600, ''),
    totalJobs: clampNonNegativeNumber(input.totalJobs, 0),
    lastVisitDate: clampString(
      input.lastVisitDate,
      64,
      new Date().toISOString().split('T')[0]
    ),
    verificationState: input.verificationState || 'CONFIRMED',
    syncState: input.syncState || 'SYNCED',
  };

  try {
    await runTransaction(db, async (transaction) => {
      await ensureParentUserInTransaction(transaction, uid);
      const existingSnap = await transaction.get(customerRef);
      const sanitized = sanitizeCustomerPayload(uid, customerId, customerRecord);

      if (!existingSnap.exists()) {
        transaction.set(customerRef, {
          ...sanitized,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        const existing = existingSnap.data();
        transaction.update(customerRef, {
          ...sanitized,
          id: existing.id,
          ownerId: existing.ownerId,
          createdAt: existing.createdAt,
          updatedAt: serverTimestamp(),
        });
      }
    });
    return customerRecord;
  } catch (error) {
    return handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateCustomerTransaction(
  uid: string,
  customerId: string,
  patch: CustomerUpdatePatch
): Promise<Customer> {
  const cleanId = sanitizeDocumentId(customerId, 'cust');
  const path = `users/${uid}/customers/${cleanId}`;
  const customerRef = doc(db, 'users', uid, 'customers', cleanId);

  try {
    let updatedResult: Customer | null = null;
    await runTransaction(db, async (transaction) => {
      const userRef = doc(db, 'users', uid);
      const [userSnap, existingSnap] = await Promise.all([
        transaction.get(userRef),
        transaction.get(customerRef),
      ]);
      if (!userSnap.exists()) {
        await ensureParentUserInTransaction(transaction, uid);
      }
      if (!existingSnap.exists()) {
        throw new Error(`Customer ${cleanId} does not exist`);
      }
      const current = existingSnap.data() as Customer;
      const merged: Customer = {
        ...current,
        ...patch,
        id: cleanId,
        ownerId: uid,
      };
      const sanitized = sanitizeCustomerPayload(uid, cleanId, merged);
      transaction.update(customerRef, {
        ...sanitized,
        id: current.id,
        ownerId: current.ownerId,
        createdAt: current.createdAt,
        updatedAt: serverTimestamp(),
      });
      updatedResult = merged;
    });
    return updatedResult!;
  } catch (error) {
    return handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteCustomerTransaction(
  uid: string,
  customerId: string
): Promise<void> {
  const cleanId = sanitizeDocumentId(customerId, 'cust');
  const path = `users/${uid}/customers/${cleanId}`;
  const customerRef = doc(db, 'users', uid, 'customers', cleanId);

  try {
    await runTransaction(db, async (transaction) => {
      const existingSnap = await transaction.get(customerRef);
      if (!existingSnap.exists()) return;
      transaction.delete(customerRef);
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ============================================================================
// 3. JOBS COLLECTION (`/users/{uid}/jobs/{jobId}`) — Transaction-Safe CRUD
// ============================================================================

export async function getJob(uid: string, jobId: string): Promise<ServiceJob | null> {
  const path = `users/${uid}/jobs/${jobId}`;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'jobs', jobId));
    return snap.exists() ? (snap.data() as ServiceJob) : null;
  } catch (error) {
    return handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function listJobs(uid: string): Promise<ServiceJob[]> {
  const path = `users/${uid}/jobs`;
  try {
    const snap = await getDocs(collection(db, 'users', uid, 'jobs'));
    return snap.docs.map((d) => d.data() as ServiceJob);
  } catch (error) {
    return handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createJobTransaction(
  uid: string,
  input: ServiceJobCreateInput
): Promise<ServiceJob> {
  const jobId = sanitizeDocumentId(input.id, 'job');
  const path = `users/${uid}/jobs/${jobId}`;
  const jobRef = doc(db, 'users', uid, 'jobs', jobId);

  const jobRecord: ServiceJob = {
    id: jobId,
    ownerId: uid,
    customerId: sanitizeDocumentId(input.customerId, 'cust'),
    customerName: clampString(input.customerName, 120, 'Walk-in Customer') || 'Walk-in Customer',
    customerArea: clampString(input.customerArea, 120, 'Kochi'),
    equipment: clampString(input.equipment, 160, 'Appliance'),
    complaint: clampString(input.complaint, 500, ''),
    diagnosis: clampString(input.diagnosis, 500, ''),
    repairDetails: clampString(input.repairDetails, 800, ''),
    partsSummary: clampString(input.partsSummary, 500, ''),
    partsTotal: clampNonNegativeNumber(input.partsTotal, 0),
    labourCharge: clampNonNegativeNumber(input.labourCharge, 0),
    otherCharges: clampNonNegativeNumber(input.otherCharges, 0),
    discount: clampNonNegativeNumber(input.discount, 0),
    grandTotal: clampNonNegativeNumber(input.grandTotal, 0),
    warrantyDays: clampNonNegativeNumber(input.warrantyDays, 0),
    warrantyExpiresAt: clampString(input.warrantyExpiresAt, 64, ''),
    status: input.status || 'DRAFT',
    verificationState: input.verificationState || 'CONFIRMED',
    sourceReference: clampString(input.sourceReference, 200, 'Technician Record'),
    syncState: input.syncState || 'SYNCED',
  };

  try {
    await runTransaction(db, async (transaction) => {
      await ensureParentUserInTransaction(transaction, uid);
      const existingSnap = await transaction.get(jobRef);
      const sanitized = sanitizeServiceJobPayload(uid, jobId, jobRecord);

      if (!existingSnap.exists()) {
        transaction.set(jobRef, {
          ...sanitized,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        const existing = existingSnap.data();
        transaction.update(jobRef, {
          ...sanitized,
          id: existing.id,
          ownerId: existing.ownerId,
          createdAt: existing.createdAt,
          updatedAt: serverTimestamp(),
        });
      }
    });
    return jobRecord;
  } catch (error) {
    return handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateJobTransaction(
  uid: string,
  jobId: string,
  patch: ServiceJobUpdatePatch
): Promise<ServiceJob> {
  const cleanId = sanitizeDocumentId(jobId, 'job');
  const path = `users/${uid}/jobs/${cleanId}`;
  const jobRef = doc(db, 'users', uid, 'jobs', cleanId);

  try {
    let updatedResult: ServiceJob | null = null;
    await runTransaction(db, async (transaction) => {
      const existingSnap = await transaction.get(jobRef);
      if (!existingSnap.exists()) {
        throw new Error(`ServiceJob ${cleanId} does not exist`);
      }
      const current = existingSnap.data() as ServiceJob;
      const merged: ServiceJob = {
        ...current,
        ...patch,
        id: cleanId,
        ownerId: uid,
      };
      const sanitized = sanitizeServiceJobPayload(uid, cleanId, merged);
      transaction.update(jobRef, {
        ...sanitized,
        id: current.id,
        ownerId: current.ownerId,
        createdAt: current.createdAt,
        updatedAt: serverTimestamp(),
      });
      updatedResult = merged;
    });
    return updatedResult!;
  } catch (error) {
    return handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteJobTransaction(uid: string, jobId: string): Promise<void> {
  const cleanId = sanitizeDocumentId(jobId, 'job');
  const path = `users/${uid}/jobs/${cleanId}`;
  const jobRef = doc(db, 'users', uid, 'jobs', cleanId);

  try {
    await runTransaction(db, async (transaction) => {
      const existingSnap = await transaction.get(jobRef);
      if (!existingSnap.exists()) return;
      const current = existingSnap.data() as ServiceJob;
      if (current.status === 'COMPLETED') {
        throw new Error('Completed service jobs are locked and cannot be deleted.');
      }
      transaction.delete(jobRef);
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

/**
 * Atomically saves a confirmed ServiceJob, updates the Customer visit statistics,
 * creates an Episodic MemoryItem, logs an immutable ActivityLog, and writes any
 * associated warranty FollowUp and Proactive Recommendations inside a single
 * Firestore transaction (all reads executed prior to writes).
 */
export async function saveConfirmedJobAtomicTransaction(
  uid: string,
  payload: AtomicJobSavePayload
): Promise<void> {
  const jobId = sanitizeDocumentId(payload.job.id, 'job');
  const memId = sanitizeDocumentId(payload.memory.id, 'mem');
  const actId = sanitizeDocumentId(payload.activity.id, 'act');
  const path = `users/${uid}/jobs/${jobId}`;

  const userRef = doc(db, 'users', uid);
  const jobRef = doc(db, 'users', uid, 'jobs', jobId);
  const memRef = doc(db, 'users', uid, 'memories', memId);
  const actRef = doc(db, 'users', uid, 'activity', actId);
  const followUpRef = payload.followUp
    ? doc(db, 'users', uid, 'followups', sanitizeDocumentId(payload.followUp.id, 'fu'))
    : null;
  const custRef = payload.updatedCustomer
    ? doc(db, 'users', uid, 'customers', sanitizeDocumentId(payload.updatedCustomer.id, 'cust'))
    : null;
  const recRefs = (payload.recommendations || []).map((rec) => ({
    rec,
    cleanId: sanitizeDocumentId(rec.id, 'rec'),
    ref: doc(db, 'users', uid, 'recommendations', sanitizeDocumentId(rec.id, 'rec')),
  }));

  try {
    await runTransaction(db, async (transaction) => {
      // 1. Execute ALL reads first (Firestore transaction contract)
      const userSnap = await transaction.get(userRef);
      const jobSnap = await transaction.get(jobRef);
      const memSnap = await transaction.get(memRef);
      const followUpSnap = followUpRef ? await transaction.get(followUpRef) : null;
      const custSnap = custRef ? await transaction.get(custRef) : null;
      const recSnaps = await Promise.all(
        recRefs.map(async (item) => ({
          ...item,
          snap: await transaction.get(item.ref),
        }))
      );

      // 2. Ensure parent user exists
      if (!userSnap.exists()) {
        const defaultProfile: UserProfile = {
          uid,
          displayName: 'Rajesh Nair',
          region: 'Ernakulam / Kochi, Kerala',
          primaryTrade: 'AC & Refrigeration + Electrical',
          preferredLanguage: 'Malayalam & English',
          wakeWordEnabled: true,
          wakeWordSensitivity: 0.72,
          quietMode: false,
          autonomyLevel: 2,
        };
        transaction.set(userRef, {
          ...sanitizeUserProfilePayload(uid, defaultProfile),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      // 3. Upsert ServiceJob
      const sanitizedJob = sanitizeServiceJobPayload(uid, jobId, payload.job);
      if (!jobSnap.exists()) {
        transaction.set(jobRef, {
          ...sanitizedJob,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        const existingJob = jobSnap.data();
        transaction.update(jobRef, {
          ...sanitizedJob,
          id: existingJob.id,
          ownerId: existingJob.ownerId,
          createdAt: existingJob.createdAt,
          updatedAt: serverTimestamp(),
        });
      }

      // 4. Upsert Episodic MemoryItem
      const sanitizedMem = sanitizeMemoryPayload(uid, memId, payload.memory);
      if (!memSnap.exists()) {
        transaction.set(memRef, {
          ...sanitizedMem,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        const existingMem = memSnap.data();
        transaction.update(memRef, {
          title: sanitizedMem.title,
          content: sanitizedMem.content,
          verificationState: sanitizedMem.verificationState,
          confidence: sanitizedMem.confidence,
          id: existingMem.id,
          ownerId: existingMem.ownerId,
          createdAt: existingMem.createdAt,
          updatedAt: serverTimestamp(),
        });
      }

      // 5. Append immutable ActivityLog
      const sanitizedAct = sanitizeActivityPayload(uid, actId, payload.activity);
      transaction.set(actRef, {
        ...sanitizedAct,
        createdAt: serverTimestamp(),
      });

      // 6. Upsert Warranty FollowUp if requested
      if (payload.followUp && followUpRef && followUpSnap) {
        const cleanFuId = sanitizeDocumentId(payload.followUp.id, 'fu');
        const sanitizedFu = sanitizeFollowUpPayload(uid, cleanFuId, payload.followUp);
        if (!followUpSnap.exists()) {
          transaction.set(followUpRef, {
            ...sanitizedFu,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } else {
          const existingFu = followUpSnap.data();
          transaction.update(followUpRef, {
            reason: sanitizedFu.reason,
            dueDate: sanitizedFu.dueDate,
            status: sanitizedFu.status,
            id: existingFu.id,
            ownerId: existingFu.ownerId,
            createdAt: existingFu.createdAt,
            updatedAt: serverTimestamp(),
          });
        }
      }

      // 7. Update Customer statistics if customer exists
      if (payload.updatedCustomer && custRef && custSnap) {
        const cleanCustId = sanitizeDocumentId(payload.updatedCustomer.id, 'cust');
        const sanitizedCust = sanitizeCustomerPayload(uid, cleanCustId, payload.updatedCustomer);
        if (!custSnap.exists()) {
          transaction.set(custRef, {
            ...sanitizedCust,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } else {
          const existingCust = custSnap.data();
          transaction.update(custRef, {
            ...sanitizedCust,
            id: existingCust.id,
            ownerId: existingCust.ownerId,
            createdAt: existingCust.createdAt,
            updatedAt: serverTimestamp(),
          });
        }
      }

      // 8. Create any newly triggered Proactive Recommendations
      for (const item of recSnaps) {
        const sanitizedRec = sanitizeRecommendationPayload(uid, item.cleanId, item.rec);
        if (!item.snap.exists()) {
          transaction.set(item.ref, {
            ...sanitizedRec,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      }
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// ============================================================================
// 4. FOLLOWUPS COLLECTION (`/users/{uid}/followups/{followupId}`) — Transaction-Safe CRUD
// ============================================================================

export async function getFollowUp(uid: string, followupId: string): Promise<FollowUp | null> {
  const path = `users/${uid}/followups/${followupId}`;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'followups', followupId));
    return snap.exists() ? (snap.data() as FollowUp) : null;
  } catch (error) {
    return handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function listFollowUps(uid: string): Promise<FollowUp[]> {
  const path = `users/${uid}/followups`;
  try {
    const snap = await getDocs(collection(db, 'users', uid, 'followups'));
    return snap.docs.map((d) => d.data() as FollowUp);
  } catch (error) {
    return handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createFollowUpTransaction(
  uid: string,
  input: FollowUpCreateInput
): Promise<FollowUp> {
  const followupId = sanitizeDocumentId(input.id, 'fu');
  const path = `users/${uid}/followups/${followupId}`;
  const ref = doc(db, 'users', uid, 'followups', followupId);

  const followUpRecord: FollowUp = {
    id: followupId,
    ownerId: uid,
    customerId: sanitizeDocumentId(input.customerId, 'cust'),
    customerName: clampString(input.customerName, 120, 'Customer'),
    jobId: sanitizeDocumentId(input.jobId, 'job'),
    equipment: clampString(input.equipment, 160, ''),
    reason: clampString(input.reason, 400, ''),
    dueDate: clampString(input.dueDate, 64, ''),
    status: input.status || 'PENDING',
  };

  try {
    await runTransaction(db, async (transaction) => {
      await ensureParentUserInTransaction(transaction, uid);
      const existingSnap = await transaction.get(ref);
      const sanitized = sanitizeFollowUpPayload(uid, followupId, followUpRecord);
      if (!existingSnap.exists()) {
        transaction.set(ref, {
          ...sanitized,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        const existing = existingSnap.data();
        transaction.update(ref, {
          reason: sanitized.reason,
          dueDate: sanitized.dueDate,
          status: sanitized.status,
          id: existing.id,
          ownerId: existing.ownerId,
          createdAt: existing.createdAt,
          updatedAt: serverTimestamp(),
        });
      }
    });
    return followUpRecord;
  } catch (error) {
    return handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateFollowUpTransaction(
  uid: string,
  followupId: string,
  patch: FollowUpUpdatePatch
): Promise<FollowUp> {
  const cleanId = sanitizeDocumentId(followupId, 'fu');
  const path = `users/${uid}/followups/${cleanId}`;
  const ref = doc(db, 'users', uid, 'followups', cleanId);

  try {
    let updatedResult: FollowUp | null = null;
    await runTransaction(db, async (transaction) => {
      const existingSnap = await transaction.get(ref);
      if (!existingSnap.exists()) {
        throw new Error(`FollowUp ${cleanId} does not exist`);
      }
      const current = existingSnap.data() as FollowUp;
      const merged: FollowUp = {
        ...current,
        ...patch,
        id: cleanId,
        ownerId: uid,
      };
      const sanitized = sanitizeFollowUpPayload(uid, cleanId, merged);
      // firestore.rules allows updating only ['reason', 'dueDate', 'status', 'updatedAt']
      transaction.update(ref, {
        reason: sanitized.reason,
        dueDate: sanitized.dueDate,
        status: sanitized.status,
        updatedAt: serverTimestamp(),
      });
      updatedResult = merged;
    });
    return updatedResult!;
  } catch (error) {
    return handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteFollowUpTransaction(
  uid: string,
  followupId: string
): Promise<void> {
  const cleanId = sanitizeDocumentId(followupId, 'fu');
  const path = `users/${uid}/followups/${cleanId}`;
  const ref = doc(db, 'users', uid, 'followups', cleanId);

  try {
    await runTransaction(db, async (transaction) => {
      const existingSnap = await transaction.get(ref);
      if (!existingSnap.exists()) return;
      transaction.delete(ref);
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ============================================================================
// 5. RECOMMENDATIONS COLLECTION (`/users/{uid}/recommendations/{recommendationId}`) — Transaction-Safe CRUD
// ============================================================================

export async function getRecommendation(
  uid: string,
  recommendationId: string
): Promise<Recommendation | null> {
  const path = `users/${uid}/recommendations/${recommendationId}`;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'recommendations', recommendationId));
    return snap.exists() ? (snap.data() as Recommendation) : null;
  } catch (error) {
    return handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function listRecommendations(uid: string): Promise<Recommendation[]> {
  const path = `users/${uid}/recommendations`;
  try {
    const snap = await getDocs(collection(db, 'users', uid, 'recommendations'));
    return snap.docs.map((d) => d.data() as Recommendation);
  } catch (error) {
    return handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createRecommendationTransaction(
  uid: string,
  input: RecommendationCreateInput
): Promise<Recommendation> {
  const recId = sanitizeDocumentId(input.id, 'rec');
  const path = `users/${uid}/recommendations/${recId}`;
  const ref = doc(db, 'users', uid, 'recommendations', recId);

  const recRecord: Recommendation = {
    id: recId,
    ownerId: uid,
    triggerEvent: clampString(input.triggerEvent, 120, 'PROACTIVE_CHECK'),
    customerId: clampString(input.customerId, 128, ''),
    customerName: clampString(input.customerName, 120, ''),
    jobId: clampString(input.jobId, 128, ''),
    title: clampString(input.title, 200, 'Recommendation'),
    explanation: clampString(input.explanation, 600, ''),
    priority: input.priority || 'MEDIUM',
    suggestedAction: clampString(input.suggestedAction, 300, ''),
    requiresApproval: Boolean(input.requiresApproval),
    autonomyLevel: input.autonomyLevel ?? 2,
    state: input.state || 'ACTIVE',
    dedupKey: clampString(input.dedupKey, 180, recId),
  };

  try {
    await runTransaction(db, async (transaction) => {
      await ensureParentUserInTransaction(transaction, uid);
      const existingSnap = await transaction.get(ref);
      const sanitized = sanitizeRecommendationPayload(uid, recId, recRecord);
      if (!existingSnap.exists()) {
        transaction.set(ref, {
          ...sanitized,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        transaction.update(ref, {
          state: sanitized.state,
          priority: sanitized.priority,
          explanation: sanitized.explanation,
          suggestedAction: sanitized.suggestedAction,
          updatedAt: serverTimestamp(),
        });
      }
    });
    return recRecord;
  } catch (error) {
    return handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateRecommendationTransaction(
  uid: string,
  recommendationId: string,
  patch: RecommendationUpdatePatch
): Promise<Recommendation> {
  const cleanId = sanitizeDocumentId(recommendationId, 'rec');
  const path = `users/${uid}/recommendations/${cleanId}`;
  const ref = doc(db, 'users', uid, 'recommendations', cleanId);

  try {
    let updatedResult: Recommendation | null = null;
    await runTransaction(db, async (transaction) => {
      const existingSnap = await transaction.get(ref);
      if (!existingSnap.exists()) {
        throw new Error(`Recommendation ${cleanId} does not exist`);
      }
      const current = existingSnap.data() as Recommendation;
      const merged: Recommendation = {
        ...current,
        ...patch,
        id: cleanId,
        ownerId: uid,
      };
      const sanitized = sanitizeRecommendationPayload(uid, cleanId, merged);
      // firestore.rules allows updating only ['state', 'priority', 'explanation', 'suggestedAction', 'updatedAt']
      transaction.update(ref, {
        state: sanitized.state,
        priority: sanitized.priority,
        explanation: sanitized.explanation,
        suggestedAction: sanitized.suggestedAction,
        updatedAt: serverTimestamp(),
      });
      updatedResult = merged;
    });
    return updatedResult!;
  } catch (error) {
    return handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

/**
 * Atomically approves a recommendation, applies any associated job update
 * (e.g. adding a missing ₹500 labour charge), and records an immutable ActivityLog
 * inside a single Firestore transaction.
 */
export async function resolveRecommendationAtomicTransaction(
  uid: string,
  recommendationId: string,
  activityLog: ActivityLog,
  patchedJob?: ServiceJob | null
): Promise<void> {
  const cleanRecId = sanitizeDocumentId(recommendationId, 'rec');
  const cleanActId = sanitizeDocumentId(activityLog.id, 'act');
  const path = `users/${uid}/recommendations/${cleanRecId}`;

  const recRef = doc(db, 'users', uid, 'recommendations', cleanRecId);
  const actRef = doc(db, 'users', uid, 'activity', cleanActId);
  const jobRef = patchedJob
    ? doc(db, 'users', uid, 'jobs', sanitizeDocumentId(patchedJob.id, 'job'))
    : null;

  try {
    await runTransaction(db, async (transaction) => {
      const recSnap = await transaction.get(recRef);
      const jobSnap = jobRef ? await transaction.get(jobRef) : null;

      if (recSnap.exists()) {
        transaction.update(recRef, {
          state: 'APPROVED',
          updatedAt: serverTimestamp(),
        });
      }

      if (patchedJob && jobRef && jobSnap && jobSnap.exists()) {
        const cleanJobId = sanitizeDocumentId(patchedJob.id, 'job');
        const existingJob = jobSnap.data();
        const sanitizedJob = sanitizeServiceJobPayload(uid, cleanJobId, patchedJob);
        transaction.update(jobRef, {
          ...sanitizedJob,
          id: existingJob.id,
          ownerId: existingJob.ownerId,
          createdAt: existingJob.createdAt,
          updatedAt: serverTimestamp(),
        });
      }

      const sanitizedAct = sanitizeActivityPayload(uid, cleanActId, activityLog);
      transaction.set(actRef, {
        ...sanitizedAct,
        createdAt: serverTimestamp(),
      });
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteRecommendationTransaction(
  uid: string,
  recommendationId: string
): Promise<void> {
  const cleanId = sanitizeDocumentId(recommendationId, 'rec');
  const path = `users/${uid}/recommendations/${cleanId}`;
  const ref = doc(db, 'users', uid, 'recommendations', cleanId);

  try {
    await runTransaction(db, async (transaction) => {
      const existingSnap = await transaction.get(ref);
      if (!existingSnap.exists()) return;
      transaction.delete(ref);
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ============================================================================
// 6. MEMORIES COLLECTION (`/users/{uid}/memories/{memoryId}`) — Transaction-Safe CRUD
// ============================================================================

export async function getMemoryItem(uid: string, memoryId: string): Promise<MemoryItem | null> {
  const path = `users/${uid}/memories/${memoryId}`;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'memories', memoryId));
    return snap.exists() ? (snap.data() as MemoryItem) : null;
  } catch (error) {
    return handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function listMemories(uid: string): Promise<MemoryItem[]> {
  const path = `users/${uid}/memories`;
  try {
    const snap = await getDocs(collection(db, 'users', uid, 'memories'));
    return snap.docs.map((d) => d.data() as MemoryItem);
  } catch (error) {
    return handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createMemoryItemTransaction(
  uid: string,
  input: MemoryItemCreateInput
): Promise<MemoryItem> {
  const memoryId = sanitizeDocumentId(input.id, 'mem');
  const path = `users/${uid}/memories/${memoryId}`;
  const ref = doc(db, 'users', uid, 'memories', memoryId);

  const memRecord: MemoryItem = {
    id: memoryId,
    ownerId: uid,
    category: input.category || 'EPISODIC',
    customerId: clampString(input.customerId, 128, ''),
    jobId: clampString(input.jobId, 128, ''),
    title: clampString(input.title, 200, 'Memory Record'),
    content: clampString(input.content, 1000, ''),
    source: clampString(input.source, 160, 'Confirmed Record'),
    verificationState: input.verificationState || 'CONFIRMED',
    confidence: Math.min(1, Math.max(0, Number(input.confidence) ?? 1)),
  };

  try {
    await runTransaction(db, async (transaction) => {
      await ensureParentUserInTransaction(transaction, uid);
      const existingSnap = await transaction.get(ref);
      const sanitized = sanitizeMemoryPayload(uid, memoryId, memRecord);
      if (!existingSnap.exists()) {
        transaction.set(ref, {
          ...sanitized,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        transaction.update(ref, {
          title: sanitized.title,
          content: sanitized.content,
          verificationState: sanitized.verificationState,
          confidence: sanitized.confidence,
          updatedAt: serverTimestamp(),
        });
      }
    });
    return memRecord;
  } catch (error) {
    return handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateMemoryItemTransaction(
  uid: string,
  memoryId: string,
  patch: MemoryItemUpdatePatch
): Promise<MemoryItem> {
  const cleanId = sanitizeDocumentId(memoryId, 'mem');
  const path = `users/${uid}/memories/${cleanId}`;
  const ref = doc(db, 'users', uid, 'memories', cleanId);

  try {
    let updatedResult: MemoryItem | null = null;
    await runTransaction(db, async (transaction) => {
      const existingSnap = await transaction.get(ref);
      if (!existingSnap.exists()) {
        throw new Error(`MemoryItem ${cleanId} does not exist`);
      }
      const current = existingSnap.data() as MemoryItem;
      const merged: MemoryItem = {
        ...current,
        ...patch,
        id: cleanId,
        ownerId: uid,
      };
      const sanitized = sanitizeMemoryPayload(uid, cleanId, merged);
      // firestore.rules allows updating only ['title', 'content', 'verificationState', 'confidence', 'updatedAt']
      transaction.update(ref, {
        title: sanitized.title,
        content: sanitized.content,
        verificationState: sanitized.verificationState,
        confidence: sanitized.confidence,
        updatedAt: serverTimestamp(),
      });
      updatedResult = merged;
    });
    return updatedResult!;
  } catch (error) {
    return handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteMemoryItemTransaction(
  uid: string,
  memoryId: string
): Promise<void> {
  const cleanId = sanitizeDocumentId(memoryId, 'mem');
  const path = `users/${uid}/memories/${cleanId}`;
  const ref = doc(db, 'users', uid, 'memories', cleanId);

  try {
    await runTransaction(db, async (transaction) => {
      const existingSnap = await transaction.get(ref);
      if (!existingSnap.exists()) return;
      transaction.delete(ref);
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ============================================================================
// 7. ACTIVITY COLLECTION (`/users/{uid}/activity/{activityId}`) — Transaction-Safe Append-Only Audit Log
// ============================================================================

export async function getActivityLog(
  uid: string,
  activityId: string
): Promise<ActivityLog | null> {
  const path = `users/${uid}/activity/${activityId}`;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'activity', activityId));
    return snap.exists() ? (snap.data() as ActivityLog) : null;
  } catch (error) {
    return handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function listActivityLogs(uid: string): Promise<ActivityLog[]> {
  const path = `users/${uid}/activity`;
  try {
    const snap = await getDocs(collection(db, 'users', uid, 'activity'));
    return snap.docs.map((d) => d.data() as ActivityLog);
  } catch (error) {
    return handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createActivityLogTransaction(
  uid: string,
  input: ActivityLogCreateInput
): Promise<ActivityLog> {
  const activityId = sanitizeDocumentId(input.id, 'act');
  const path = `users/${uid}/activity/${activityId}`;
  const ref = doc(db, 'users', uid, 'activity', activityId);

  const actRecord: ActivityLog = {
    id: activityId,
    ownerId: uid,
    actionType: clampString(input.actionType, 120, 'ACTION_LOGGED'),
    summary: clampString(input.summary, 500, ''),
    autonomyLevel: input.autonomyLevel ?? 2,
    approvedByUser: Boolean(input.approvedByUser),
    referenceId: clampString(input.referenceId, 128, ''),
  };

  try {
    await runTransaction(db, async (transaction) => {
      await ensureParentUserInTransaction(transaction, uid);
      const existingSnap = await transaction.get(ref);
      // Activity logs are strictly append-only in firestore.rules (update: false, delete: false)
      if (!existingSnap.exists()) {
        const sanitized = sanitizeActivityPayload(uid, activityId, actRecord);
        transaction.set(ref, {
          ...sanitized,
          createdAt: serverTimestamp(),
        });
      }
    });
    return actRecord;
  } catch (error) {
    return handleFirestoreError(error, OperationType.CREATE, path);
  }
}

// ============================================================================
// 8. WORKSPACE BOOTSTRAP & REAL-TIME LISTENERS
// ============================================================================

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
  const path = `users/${uid}`;
  const userRef = doc(db, 'users', uid);

  try {
    await runTransaction(db, async (transaction) => {
      const userSnap = await transaction.get(userRef);
      if (userSnap.exists()) {
        return;
      }

      transaction.set(userRef, {
        ...sanitizeUserProfilePayload(uid, seed.profile),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      for (const c of seed.customers) {
        const cid = sanitizeDocumentId(c.id, 'cust');
        transaction.set(doc(db, 'users', uid, 'customers', cid), {
          ...sanitizeCustomerPayload(uid, cid, c),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      for (const j of seed.jobs) {
        const jid = sanitizeDocumentId(j.id, 'job');
        transaction.set(doc(db, 'users', uid, 'jobs', jid), {
          ...sanitizeServiceJobPayload(uid, jid, j),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      for (const f of seed.followups) {
        const fid = sanitizeDocumentId(f.id, 'fu');
        transaction.set(doc(db, 'users', uid, 'followups', fid), {
          ...sanitizeFollowUpPayload(uid, fid, f),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      for (const r of seed.recommendations) {
        const rid = sanitizeDocumentId(r.id, 'rec');
        transaction.set(doc(db, 'users', uid, 'recommendations', rid), {
          ...sanitizeRecommendationPayload(uid, rid, r),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      for (const m of seed.memories) {
        const mid = sanitizeDocumentId(m.id, 'mem');
        transaction.set(doc(db, 'users', uid, 'memories', mid), {
          ...sanitizeMemoryPayload(uid, mid, m),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      for (const a of seed.activity || []) {
        const aid = sanitizeDocumentId(a.id, 'act');
        transaction.set(doc(db, 'users', uid, 'activity', aid), {
          ...sanitizeActivityPayload(uid, aid, a),
          createdAt: serverTimestamp(),
        });
      }
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export function subscribeToUserWorkspace(
  uid: string,
  handlers: WorkspaceSnapshotHandlers
): Unsubscribe {
  const unsubProfile = onSnapshot(
    doc(db, 'users', uid),
    (snap) => {
      handlers.onProfile(snap.exists() ? (snap.data() as UserProfile) : null);
    },
    (error) => handleFirestoreError(error, OperationType.GET, `users/${uid}`)
  );

  const unsubCustomers = onSnapshot(
    collection(db, 'users', uid, 'customers'),
    (snap) => {
      handlers.onCustomers(snap.docs.map((d) => d.data() as Customer));
    },
    (error) => handleFirestoreError(error, OperationType.LIST, `users/${uid}/customers`)
  );

  const unsubJobs = onSnapshot(
    collection(db, 'users', uid, 'jobs'),
    (snap) => {
      handlers.onJobs(snap.docs.map((d) => d.data() as ServiceJob));
    },
    (error) => handleFirestoreError(error, OperationType.LIST, `users/${uid}/jobs`)
  );

  const unsubFollowUps = onSnapshot(
    collection(db, 'users', uid, 'followups'),
    (snap) => {
      handlers.onFollowUps(snap.docs.map((d) => d.data() as FollowUp));
    },
    (error) => handleFirestoreError(error, OperationType.LIST, `users/${uid}/followups`)
  );

  const unsubRecs = onSnapshot(
    collection(db, 'users', uid, 'recommendations'),
    (snap) => {
      handlers.onRecommendations(snap.docs.map((d) => d.data() as Recommendation));
    },
    (error) => handleFirestoreError(error, OperationType.LIST, `users/${uid}/recommendations`)
  );

  const unsubMemories = onSnapshot(
    collection(db, 'users', uid, 'memories'),
    (snap) => {
      handlers.onMemories(snap.docs.map((d) => d.data() as MemoryItem));
    },
    (error) => handleFirestoreError(error, OperationType.LIST, `users/${uid}/memories`)
  );

  const unsubActivity = onSnapshot(
    collection(db, 'users', uid, 'activity'),
    (snap) => {
      handlers.onActivity(snap.docs.map((d) => d.data() as ActivityLog));
    },
    (error) => handleFirestoreError(error, OperationType.LIST, `users/${uid}/activity`)
  );

  return () => {
    unsubProfile();
    unsubCustomers();
    unsubJobs();
    unsubFollowUps();
    unsubRecs();
    unsubMemories();
    unsubActivity();
  };
}
