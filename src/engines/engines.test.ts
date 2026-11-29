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
import { Customer, ServiceJob } from '../types/kaamnote';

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
  // Completed job cannot silently revert to DRAFT without explicit user unlock
  assert.equal(canTransitionJobStatus('COMPLETED', 'DRAFT', false), false);
  assert.equal(canTransitionJobStatus('COMPLETED', 'DRAFT', true), true);
});

test('Context Engine: disambiguates multiple customers named Anil unless area hint resolves uniquely', () => {
  const customers: Customer[] = [
    {
      id: 'cust_anil_edappally',
      ownerId: 'u1',
      name: 'Anil Kumar',
      phone: '+91 98470 11223',
      area: 'Edappally, Kochi',
      address: '14/B Changampuzha Nagar, Edappally',
      equipmentSummary: 'Voltas 1.5T Inverter Split AC',
      notes: 'Dog in yard',
      totalJobs: 2,
      lastVisitDate: '2026-10-14',
      verificationState: 'CONFIRMED',
      syncState: 'SYNCED',
    },
    {
      id: 'cust_anil_kakkanad',
      ownerId: 'u1',
      name: 'Anil Menon',
      phone: '+91 94471 88990',
      area: 'Kakkanad, Kochi',
      address: 'Flat 8C Skyline Ivy, Kakkanad',
      equipmentSummary: 'LG 1.5T Dual Inverter AC',
      notes: 'Weekend visits preferred',
      totalJobs: 1,
      lastVisitDate: '2026-08-20',
      verificationState: 'CONFIRMED',
      syncState: 'SYNCED',
    },
  ];

  const ambiguous = matchCustomerByNameOrArea('Anil', customers);
  assert.equal(ambiguous.status, 'AMBIGUOUS');
  assert.equal(ambiguous.matches.length, 2);
  assert.ok(ambiguous.disambiguationPrompt?.includes('I found 2 customers'));

  const resolved = matchCustomerByNameOrArea('Anil', customers, 'Edappally');
  assert.equal(resolved.status, 'EXACT');
  assert.equal(resolved.matches[0].id, 'cust_anil_edappally');
});

test('Proactive Intelligence Engine: detects missing labour charge, repeat capacitor fault, and deduplicates', () => {
  const anil: Customer = {
    id: 'cust_anil_edappally',
    ownerId: 'u1',
    name: 'Anil Kumar',
    phone: '+91 98470 11223',
    area: 'Edappally, Kochi',
    address: '14/B Changampuzha Nagar, Edappally',
    equipmentSummary: 'Voltas 1.5T Inverter Split AC',
    notes: '',
    totalJobs: 1,
    lastVisitDate: '2026-10-14',
    verificationState: 'CONFIRMED',
    syncState: 'SYNCED',
  };

  const prevJob: ServiceJob = {
    id: 'job_prev_1',
    ownerId: 'u1',
    customerId: anil.id,
    customerName: anil.name,
    customerArea: anil.area,
    equipment: 'Voltas 1.5T Inverter Split AC',
    complaint: 'AC not cooling properly',
    diagnosis: 'Outdoor capacitor weak / replaced capacitor',
    repairDetails: 'Replaced 45uF capacitor',
    partsSummary: '45uF Capacitor (₹400)',
    partsTotal: 400,
    labourCharge: 450,
    otherCharges: 0,
    discount: 0,
    grandTotal: 850,
    warrantyDays: 90,
    warrantyExpiresAt: '2027-01-12',
    status: 'COMPLETED',
    verificationState: 'CONFIRMED',
    sourceReference: 'Voice session',
    syncState: 'SYNCED',
  };

  const activeDraft: Partial<ServiceJob> = {
    id: 'job_active_2',
    customerId: anil.id,
    customerName: anil.name,
    equipment: 'Voltas 1.5T Inverter Split AC',
    complaint: 'AC not cooling',
    diagnosis: 'The capacitor is faulty',
    partsTotal: 420,
    labourCharge: 0, // Missing labour charge!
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

  // Re-evaluating with existing recommendations must deduplicate
  const deduped = evaluateProactiveRules({
    ownerId: 'u1',
    customer: anil,
    customerHistoryJobs: [prevJob],
    job: activeDraft,
    existingRecommendations: recs,
  });
  assert.equal(deduped.length, 0);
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
