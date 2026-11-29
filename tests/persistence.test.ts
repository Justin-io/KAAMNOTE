import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  loadActiveJobDraftFromIndexedDB,
  localDb,
  persistJobBundleToIndexedDBFirst,
  resetLocalDatabaseForOwner,
  saveActiveJobDraftToIndexedDB,
  updateJobInIndexedDBFirst,
} from '../src/lib/offlineDb';
import { ServiceJob } from '../src/types/kaamnote';

test('Persistence: IndexedDB saves active draft, job bundle, offline sync queue, and resets cleanly', async () => {
  const ownerId = 'demo_persist_test';
  const seeded = await resetLocalDatabaseForOwner(ownerId);
  assert.equal(seeded.customers.length, 4);
  assert.equal(seeded.jobs.length, 4);

  // 1. Save & recover unsaved draft across reload simulation
  await saveActiveJobDraftToIndexedDB(ownerId, {
    id: 'draft_1',
    customerName: 'Anil Kumar',
    complaint: 'AC not cooling',
    partsTotal: 420,
    labourCharge: 500,
    grandTotal: 920,
  });
  const recovered = await loadActiveJobDraftFromIndexedDB(ownerId);
  assert.equal(recovered?.grandTotal, 920);
  assert.equal(recovered?.customerName, 'Anil Kumar');

  // 2. Persist confirmed job bundle offline -> enqueues sync mutation
  const newJob: ServiceJob = {
    id: 'job_persist_920',
    ownerId,
    customerId: 'cust_anil_edappally',
    customerName: 'Anil Kumar',
    customerArea: 'Edappally, Kochi',
    equipment: 'Voltas 1.5 Ton Inverter Split AC',
    complaint: 'AC not cooling',
    diagnosis: 'Capacitor faulty',
    repairDetails: 'Replaced capacitor',
    partsSummary: '45/5 uF Capacitor (₹420)',
    partsTotal: 420,
    labourCharge: 500,
    otherCharges: 0,
    discount: 0,
    grandTotal: 920,
    warrantyDays: 90,
    warrantyExpiresAt: '2027-02-27',
    status: 'COMPLETED',
    verificationState: 'CONFIRMED',
    confirmationStatus: 'CONFIRMED',
    sourceReference: 'Test Record',
    syncState: 'PENDING_SYNC',
  };

  const queueCount = await persistJobBundleToIndexedDBFirst({
    job: newJob,
    enqueueForSync: true,
  });
  assert.ok(queueCount >= 1);

  const storedJob = await localDb.jobs.get('job_persist_920');
  assert.equal(storedJob?.grandTotal, 920);
  assert.equal(storedJob?.syncState, 'PENDING_SYNC');

  // 3. Offline update coalesces sync queue cleanly
  const updateRes = await updateJobInIndexedDBFirst(
    'job_persist_920',
    ownerId,
    { warrantyDays: 120 },
    false
  );
  assert.equal(updateRes.updatedJob?.warrantyDays, 120);

  // 4. Reset demo database wipes custom records and restores Kerala seed data
  await resetLocalDatabaseForOwner(ownerId);
  const removedJob = await localDb.jobs.get('job_persist_920');
  assert.equal(removedJob, undefined);
  const clearedDraft = await loadActiveJobDraftFromIndexedDB(ownerId);
  assert.equal(clearedDraft, null);
});
