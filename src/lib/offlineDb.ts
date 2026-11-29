import Dexie, { type EntityTable } from 'dexie';
import {
  ActivityLog,
  Customer,
  FollowUp,
  MemoryItem,
  Recommendation,
  ServiceJob,
} from '../types/kaamnote';

export type SyncCollectionName =
  | 'customers'
  | 'jobs'
  | 'followups'
  | 'recommendations'
  | 'memories'
  | 'activity';

export interface OfflineSyncMutation {
  id: string;
  ownerId: string;
  collection: SyncCollectionName;
  recordId: string;
  operation: 'CREATE' | 'UPDATE' | 'UPSERT' | 'DELETE';
  payload: unknown;
  createdAt: string;
  updatedAt: string;
  retryCount: number;
  lastError?: string;
}

export interface LocalJobDraftRecord {
  id: string;
  ownerId: string;
  draft: Partial<ServiceJob>;
  updatedAt: string;
}

class KaamnoteLocalDatabase extends Dexie {
  customers!: EntityTable<Customer, 'id'>;
  jobs!: EntityTable<ServiceJob, 'id'>;
  followups!: EntityTable<FollowUp, 'id'>;
  recommendations!: EntityTable<Recommendation, 'id'>;
  memories!: EntityTable<MemoryItem, 'id'>;
  activity!: EntityTable<ActivityLog, 'id'>;
  syncQueue!: EntityTable<OfflineSyncMutation, 'id'>;
  drafts!: EntityTable<LocalJobDraftRecord, 'id'>;

  constructor() {
    super('KaamnoteFieldIntelligenceDB');

    this.version(1).stores({
      customers: 'id, ownerId, name, area, syncState',
      jobs: 'id, ownerId, customerId, status, syncState',
      followups: 'id, ownerId, customerId, jobId, dueDate, status',
      recommendations: 'id, ownerId, customerId, jobId, state, priority, dedupKey',
      memories: 'id, ownerId, category, customerId, jobId',
      activity: 'id, ownerId, actionType, referenceId',
      syncQueue: 'id, collection, recordId, createdAt',
    });

    this.version(2).stores({
      customers: 'id, ownerId, name, area, syncState',
      jobs: 'id, ownerId, customerId, status, syncState',
      followups: 'id, ownerId, customerId, jobId, dueDate, status',
      recommendations: 'id, ownerId, customerId, jobId, state, priority, dedupKey',
      memories: 'id, ownerId, category, customerId, jobId',
      activity: 'id, ownerId, actionType, referenceId',
      syncQueue: 'id, ownerId, collection, recordId, operation, createdAt, updatedAt',
      drafts: 'id, ownerId, updatedAt',
    });
  }
}

export const localDb = new KaamnoteLocalDatabase();

/**
 * Enqueues or updates an offline sync mutation in Dexie IndexedDB.
 * Uses a deterministic ID (`sync_${collection}_${recordId}`) so rapid offline
 * edits to the same job or customer coalesce cleanly into the latest state.
 */
export async function enqueueOfflineSyncMutation(params: {
  ownerId: string;
  collection: SyncCollectionName;
  recordId: string;
  operation: 'CREATE' | 'UPDATE' | 'UPSERT' | 'DELETE';
  payload: unknown;
}): Promise<number> {
  const nowIso = new Date().toISOString();
  const mutationId = `sync_${params.collection}_${params.recordId}`;
  const existing = await localDb.syncQueue.get(mutationId);

  const nextOperation =
    existing?.operation === 'CREATE' && params.operation === 'UPDATE'
      ? 'CREATE'
      : params.operation;

  await localDb.syncQueue.put({
    id: mutationId,
    ownerId: params.ownerId,
    collection: params.collection,
    recordId: params.recordId,
    operation: nextOperation,
    payload: params.payload,
    createdAt: existing?.createdAt || nowIso,
    updatedAt: nowIso,
    retryCount: existing?.retryCount || 0,
  });

  return localDb.syncQueue.count();
}

/**
 * Local-First Job Save: Always writes the job (and optional companion records)
 * to Dexie IndexedDB inside a single local transaction first before any network
 * or Firestore sync is attempted.
 */
export async function persistJobBundleToIndexedDBFirst(params: {
  job: ServiceJob;
  memory?: MemoryItem;
  activity?: ActivityLog;
  followUp?: FollowUp | null;
  recommendations?: Recommendation[];
  updatedCustomer?: Customer | null;
  enqueueForSync: boolean;
}): Promise<number> {
  await localDb.transaction(
    'rw',
    [
      localDb.jobs,
      localDb.memories,
      localDb.activity,
      localDb.followups,
      localDb.recommendations,
      localDb.customers,
      localDb.syncQueue,
    ],
    async () => {
      await localDb.jobs.put(params.job);
      if (params.memory) {
        await localDb.memories.put(params.memory);
      }
      if (params.activity) {
        await localDb.activity.put(params.activity);
      }
      if (params.followUp) {
        await localDb.followups.put(params.followUp);
      }
      if (params.recommendations && params.recommendations.length > 0) {
        await localDb.recommendations.bulkPut(params.recommendations);
      }
      if (params.updatedCustomer) {
        await localDb.customers.put(params.updatedCustomer);
      }

      if (params.enqueueForSync) {
        await enqueueOfflineSyncMutation({
          ownerId: params.job.ownerId,
          collection: 'jobs',
          recordId: params.job.id,
          operation: 'UPSERT',
          payload: {
            job: params.job,
            memory: params.memory,
            activity: params.activity,
            followUp: params.followUp,
            recommendations: params.recommendations,
            updatedCustomer: params.updatedCustomer,
          },
        });
      }
    }
  );

  return localDb.syncQueue.count();
}

/**
 * Local-First Job Update: Updates the job in Dexie IndexedDB first, marks its
 * `syncState` appropriately, and enqueues an UPDATE mutation if offline.
 */
export async function updateJobInIndexedDBFirst(
  jobId: string,
  ownerId: string,
  patch: Partial<ServiceJob>,
  isOnline: boolean
): Promise<{ updatedJob: ServiceJob | null; pendingSyncCount: number }> {
  let updatedJob: ServiceJob | null = null;

  await localDb.transaction('rw', [localDb.jobs, localDb.syncQueue], async () => {
    const existing = await localDb.jobs.get(jobId);
    if (!existing) return;

    updatedJob = {
      ...existing,
      ...patch,
      id: existing.id,
      ownerId: existing.ownerId || ownerId,
      syncState: isOnline ? 'SYNCED' : 'PENDING_SYNC',
    };

    await localDb.jobs.put(updatedJob);

    if (!isOnline) {
      await enqueueOfflineSyncMutation({
        ownerId: updatedJob.ownerId,
        collection: 'jobs',
        recordId: updatedJob.id,
        operation: 'UPDATE',
        payload: updatedJob,
      });
    }
  });

  const pendingSyncCount = await localDb.syncQueue.count();
  return { updatedJob, pendingSyncCount };
}

/**
 * Saves the active in-progress voice/manual job draft to Dexie IndexedDB (`drafts` table)
 * so mid-repair refreshes or offline closures never lose technician work.
 */
export async function saveActiveJobDraftToIndexedDB(
  ownerId: string,
  draft: Partial<ServiceJob> | null
): Promise<void> {
  const draftKey = `active_draft_${ownerId}`;
  if (!draft) {
    await localDb.drafts.delete(draftKey);
    return;
  }
  await localDb.drafts.put({
    id: draftKey,
    ownerId,
    draft,
    updatedAt: new Date().toISOString(),
  });
}

export async function loadActiveJobDraftFromIndexedDB(
  ownerId: string
): Promise<Partial<ServiceJob> | null> {
  const draftKey = `active_draft_${ownerId}`;
  const record = await localDb.drafts.get(draftKey);
  return record?.draft || null;
}
