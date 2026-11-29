import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateJobGrandTotal,
  calculatePartsTotal,
  calculateWarrantyExpiry,
  canTransitionJobStatus,
  detectWakePhraseInTranscript,
  evaluateActionPolicy,
  evaluateProactiveRules,
  matchCustomerByNameOrArea,
} from './domainEngines';
import { parseFieldUtteranceDeterministically } from './voice/deterministicVoiceParser';
import { queryGroundedMemory } from './memory/memoryEngine';
import { getKeralaSeedData } from '../lib/seedData';
import { Customer, Recommendation, ServiceJob } from '../types/kaamnote';

test('Financial Engine: calculates parts total and grand total deterministically in TypeScript', () => {
  const partsTotal = calculatePartsTotal([
    { name: 'Dual Run Capacitor 45/5 uF', quantity: 1, unitPrice: 420 },
  ]);
  assert.equal(partsTotal, 420);

  const totals = calculateJobGrandTotal({
    partsTotal,
    labourCharge: 500,
    otherCharges: 0,
    discount: 0,
  });
  assert.equal(totals.grandTotal, 920);

  const discounted = calculateJobGrandTotal({
    partsTotal: 420,
    labourCharge: 500,
    otherCharges: 80,
    discount: 100,
  });
  assert.equal(discounted.grandTotal, 900);
});

test('Warranty & Lifecycle Engine: calculates warranty expiry and locks completed jobs against silent edits', () => {
  const expiry = calculateWarrantyExpiry('2026-11-27T00:00:00.000Z', 90);
  assert.equal(expiry, '2027-02-25');

  assert.equal(canTransitionJobStatus('DRAFT', 'DIAGNOSIS'), true);
  assert.equal(canTransitionJobStatus('DIAGNOSIS', 'COMPLETED'), true);
  assert.equal(canTransitionJobStatus('COMPLETED', 'DRAFT', false), false);
  assert.equal(canTransitionJobStatus('COMPLETED', 'DRAFT', true), true);
});

test('Context Engine: disambiguates multiple customers named Anil unless area hint resolves uniquely', () => {
  const seed = getKeralaSeedData('u1');
  const ambiguous = matchCustomerByNameOrArea('Anil', seed.customers);
  assert.equal(ambiguous.status, 'AMBIGUOUS');
  assert.equal(ambiguous.matches.length, 2);
  assert.ok(ambiguous.disambiguationPrompt?.includes('I found 2 customers'));

  const resolved = matchCustomerByNameOrArea('Anil', seed.customers, 'Edappally');
  assert.equal(resolved.status, 'EXACT');
  assert.equal(resolved.matches[0].id, 'cust_anil_edappally');
});

test('Proactive Intelligence Engine: detects missing labour charge, repeat capacitor fault, and deduplicates', () => {
  const seed = getKeralaSeedData('u1');
  const anil = seed.customers[0];
  const prevJob = seed.jobs[0];

  const activeDraft: Partial<ServiceJob> = {
    id: 'job_active_2',
    customerId: anil.id,
    customerName: anil.name,
    equipment: 'Voltas 1.5T Inverter Split AC',
    complaint: 'AC not cooling',
    diagnosis: 'The capacitor is faulty',
    partsTotal: 420,
    labourCharge: 0,
    status: 'WORK_IN_PROGRESS',
  };

  const recs = evaluateProactiveRules({
    ownerId: 'u1',
    customer: anil,
    customerHistoryJobs: [prevJob],
    job: activeDraft,
  });

  assert.equal(recs.length, 2);
  assert.ok(recs.some((r) => r.triggerEvent === 'REPEAT_FAULT_DETECTED'));
  assert.ok(recs.some((r) => r.triggerEvent === 'MISSING_REQUIRED_FIELD'));

  const deduped = evaluateProactiveRules({
    ownerId: 'u1',
    customer: anil,
    customerHistoryJobs: [prevJob],
    job: activeDraft,
    existingRecommendations: recs,
  });
  assert.equal(deduped.length, 0);
});

test('Proactive Intelligence Engine: triggers expiring warranty, incomplete job, overdue follow-up, unsynced drafts & respects snooze cooldown', () => {
  const seed = getKeralaSeedData('u1');
  const nowIso = '2026-11-29T12:00:00.000Z';

  // Job with warranty expiring in 5 days (2026-12-04)
  const expiringJob: ServiceJob = {
    ...seed.jobs[0],
    id: 'job_expiring_soon',
    warrantyExpiresAt: '2026-12-04',
  };

  // Incomplete job with non-zero labour
  const incompleteJob: ServiceJob = {
    ...seed.jobs[3],
    id: 'job_incomplete_open',
    labourCharge: 500,
    grandTotal: 1040,
    status: 'DIAGNOSIS',
  };

  const snoozedRec: Recommendation = {
    id: 'rec_snoozed_test',
    ownerId: 'u1',
    triggerEvent: 'UNSYNCED_DRAFTS_PENDING',
    customerId: 'local_queue',
    customerName: 'Offline Queue',
    jobId: 'local_drafts',
    title: 'Local changes are waiting to sync (2)',
    explanation: 'Waiting',
    priority: 'MEDIUM',
    suggestedAction: 'Sync',
    requiresApproval: false,
    autonomyLevel: 1,
    state: 'SNOOZED',
    dedupKey: 'unsynced_drafts_2',
    cooldownUntil: '2026-12-01T00:00:00.000Z',
  };

  const recsDuringCooldown = evaluateProactiveRules({
    ownerId: 'u1',
    allJobs: [expiringJob, incompleteJob],
    followUps: seed.followups,
    unsyncedDraftCount: 2,
    existingRecommendations: [snoozedRec],
    nowIso,
  });

  assert.ok(recsDuringCooldown.some((r) => r.triggerEvent === 'WARRANTY_EXPIRING_SOON'));
  assert.ok(recsDuringCooldown.some((r) => r.triggerEvent === 'JOB_INCOMPLETE'));
  assert.ok(recsDuringCooldown.some((r) => r.triggerEvent === 'FOLLOWUP_OVERDUE'));
  assert.equal(
    recsDuringCooldown.some((r) => r.triggerEvent === 'UNSYNCED_DRAFTS_PENDING'),
    false,
    'Snoozed recommendation must remain suppressed during cooldown'
  );

  // After cooldown passes, unsynced drafts alert can surface again
  const recsAfterCooldown = evaluateProactiveRules({
    ownerId: 'u1',
    allJobs: [],
    followUps: [],
    unsyncedDraftCount: 2,
    existingRecommendations: [snoozedRec],
    nowIso: '2026-12-02T00:00:00.000Z',
  });
  assert.equal(recsAfterCooldown.length, 1);
  assert.equal(recsAfterCooldown[0].triggerEvent, 'UNSYNCED_DRAFTS_PENDING');
});

test('Voice Parser: executes full Manglish technician workflow and dynamically matches custom customers', () => {
  const seed = getKeralaSeedData('u1');
  const customCustomer: Customer = {
    id: 'cust_suresh_1',
    ownerId: 'u1',
    name: 'Suresh Babu',
    normalizedName: 'suresh babu',
    phone: '+91 98470 55667',
    area: 'Tripunithura, Kochi',
    address: 'Hill Palace Road, Tripunithura',
    equipmentSummary: 'BlueStar 1.5T Inverter AC',
    notes: '',
    totalJobs: 0,
    lastVisitDate: '2026-11-29',
    verificationState: 'CONFIRMED',
    syncState: 'SYNCED',
  };

  // Step 1: Ambiguous Anil + Manglish
  const step1 = parseFieldUtteranceDeterministically({
    uid: 'u1',
    transcript: 'Anil AC thanda kuravanu',
    customers: [...seed.customers, customCustomer],
    jobs: seed.jobs,
  });
  assert.equal(step1.customerMatch?.status, 'AMBIGUOUS');
  assert.equal(step1.sourceLanguage, 'MANGLISH');
  assert.equal(step1.draft.customerName, '');

  // Step 2: After selecting Anil Kumar, add diagnosis
  const step2 = parseFieldUtteranceDeterministically({
    uid: 'u1',
    transcript: 'The capacitor is faulty',
    currentDraft: {
      ...step1.draft,
      customerId: 'cust_anil_edappally',
      customerName: 'Anil Kumar',
      customerArea: 'Edappally, Kochi',
      equipment: 'Voltas 1.5 Ton Inverter Split AC',
    },
    activeCustomerId: 'cust_anil_edappally',
    customers: seed.customers,
    jobs: seed.jobs,
  });
  assert.ok(step2.draft.diagnosis?.toLowerCase().includes('capacitor'));

  // Step 3: Parts 420, labour 500 -> deterministic ₹920
  const step3 = parseFieldUtteranceDeterministically({
    uid: 'u1',
    transcript: 'Completed. Parts 420, labour 500',
    currentDraft: step2.draft,
    activeCustomerId: 'cust_anil_edappally',
    customers: seed.customers,
    jobs: seed.jobs,
  });
  assert.equal(step3.draft.partsTotal, 420);
  assert.equal(step3.draft.labourCharge, 500);
  assert.equal(step3.draft.grandTotal, 920);
  assert.equal(step3.draft.status, 'COMPLETED');

  // Step 4: 90 days warranty
  const step4 = parseFieldUtteranceDeterministically({
    uid: 'u1',
    transcript: '90 days warranty',
    currentDraft: step3.draft,
    activeCustomerId: 'cust_anil_edappally',
    customers: seed.customers,
    jobs: seed.jobs,
    nowIso: '2026-11-29T00:00:00.000Z',
  });
  assert.equal(step4.draft.warrantyDays, 90);
  assert.equal(step4.draft.warrantyExpiresAt, '2027-02-27');

  // Step 5: Dynamic matching of newly added customer Suresh
  const customMatch = parseFieldUtteranceDeterministically({
    uid: 'u1',
    transcript: 'Suresh AC not cooling',
    customers: [...seed.customers, customCustomer],
    jobs: seed.jobs,
  });
  assert.equal(customMatch.selectedCustomer?.id, 'cust_suresh_1');
  assert.equal(customMatch.draft.customerName, 'Suresh Babu');
});

test('Memory Engine: retrieves verified records for any customer and refuses to fabricate missing records', () => {
  const seed = getKeralaSeedData('u1');

  const anilAns = queryGroundedMemory({
    question: "What did I repair at Anil Kumar's house last time?",
    customers: seed.customers,
    jobs: seed.jobs,
    followups: seed.followups,
    memories: seed.memories,
  });
  assert.equal(anilAns.confidence, 'CONFIRMED');
  assert.ok(anilAns.answer.includes('45/5 uF'));
  assert.ok(anilAns.sourceReferences.some((r) => r.recordId === 'job_anil_prev_cap'));

  const fathimaAns = queryGroundedMemory({
    question: 'What was repaired on Fathima fridge?',
    customers: seed.customers,
    jobs: seed.jobs,
    followups: seed.followups,
    memories: seed.memories,
  });
  assert.equal(fathimaAns.confidence, 'CONFIRMED');
  assert.ok(fathimaAns.answer.includes('Defrost bimodal sensor'));

  const unknownAns = queryGroundedMemory({
    question: 'What did I repair at Ramesh house last month?',
    customers: seed.customers,
    jobs: seed.jobs,
    followups: seed.followups,
    memories: seed.memories,
  });
  assert.equal(unknownAns.confidence, 'NO_MATCH');
  assert.equal(unknownAns.sourceReferences.length, 0);
});

test('Policy & Autonomy Engine: blocks consequential actions without explicit user authorization', () => {
  const blocked = evaluateActionPolicy('ISSUE_WARRANTY_COMMITMENT', 3, false);
  assert.equal(blocked.permitted, false);
  assert.equal(blocked.requiresExplicitApproval, true);

  const approved = evaluateActionPolicy('ISSUE_WARRANTY_COMMITMENT', 2, true);
  assert.equal(approved.permitted, true);
});

test('Perception Wake-Word Engine: detects Hey KAAMNOTE and respects cooldown window', () => {
  const first = detectWakePhraseInTranscript('Hey KAAMNOTE Anil AC is not cooling', 0, 10000, 4000);
  assert.equal(first.detected, true);
  assert.equal(first.remainderCommand, 'anil ac is not cooling');

  const duringCooldown = detectWakePhraseInTranscript('Hey KAAMNOTE', 10000, 12000, 4000);
  assert.equal(duringCooldown.detected, false);
  assert.equal(duringCooldown.inCooldown, true);
});
