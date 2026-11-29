import Dexie, { type EntityTable } from 'dexie';
import {
  ActivityLog,
  Customer,
  FollowUp,
  MemoryItem,
  Recommendation,
  ServiceJob,
} from '../types/kaamnote';
import { getKeralaSeedData } from './seedData';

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
      updatedAt: new Date().toISOString(),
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

/**
 * Resets local IndexedDB records for the active owner back to clean Kerala seed data.
 */
export async function resetLocalDatabaseForOwner(ownerId: string) {
  const freshSeed = getKeralaSeedData(ownerId);
  await localDb.transaction(
    'rw',
    [
      localDb.customers,
      localDb.jobs,
      localDb.followups,
      localDb.recommendations,
      localDb.memories,
      localDb.activity,
      localDb.syncQueue,
      localDb.drafts,
    ],
    async () => {
      await localDb.customers.where('ownerId').equals(ownerId).delete();
      await localDb.jobs.where('ownerId').equals(ownerId).delete();
      await localDb.followups.where('ownerId').equals(ownerId).delete();
      await localDb.recommendations.where('ownerId').equals(ownerId).delete();
      await localDb.memories.where('ownerId').equals(ownerId).delete();
      await localDb.activity.where('ownerId').equals(ownerId).delete();
      await localDb.syncQueue.where('ownerId').equals(ownerId).delete();
      await localDb.drafts.where('ownerId').equals(ownerId).delete();

      await localDb.customers.bulkPut(freshSeed.customers);
      await localDb.jobs.bulkPut(freshSeed.jobs);
      await localDb.followups.bulkPut(freshSeed.followups);
      await localDb.recommendations.bulkPut(freshSeed.recommendations);
      await localDb.memories.bulkPut(freshSeed.memories);
      await localDb.activity.bulkPut(freshSeed.activity);
    }
  );
  return freshSeed;
}
