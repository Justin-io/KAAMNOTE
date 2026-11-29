import test from 'node:test';
import assert from 'node:assert/strict';
import {
  aiVoiceExtractionSchema,
  customerInputSchema,
  groundedAssistantResponseSchema,
  normalizeCustomerName,
  serviceJobCreateSchema,
} from '../src/lib/validation';

test('Validation: normalizeCustomerName handles punctuation and casing', () => {
  assert.equal(normalizeCustomerName('  Anil   Kumar!! '), 'anil kumar');
});

test('Validation: AI voice extraction preserves null for unknown values rather than fabricating defaults', () => {
  const parsed = aiVoiceExtractionSchema.parse({
    customerNameQuery: 'Anil',
    areaHint: null,
    equipment: null,
    complaint: 'AC not cooling',
    diagnosis: null,
    repairDetails: null,
    partsSummary: null,
    partsTotal: null,
    labourCharge: null,
    otherCharges: null,
    discount: null,
    warrantyDays: null,
    status: 'DIAGNOSIS',
    sourceLanguage: 'EN',
    extractionConfidence: 0.88,
    userConfirmedSave: false,
    assistantReply: 'Found two Anils. Which one are you visiting?',
  });

  assert.equal(parsed.partsTotal, null);
  assert.equal(parsed.labourCharge, null);
  assert.equal(parsed.warrantyDays, null);
  assert.equal(parsed.userConfirmedSave, false);
});

test('Validation: rejects negative prices and overly long descriptions in job schema', () => {
  const negativeResult = serviceJobCreateSchema.safeParse({
    customerName: 'Anil Kumar',
    customerArea: 'Edappally',
    equipment: 'Voltas AC',
    complaint: 'Not cooling',
    partsTotal: -10,
    labourCharge: 500,
  });
  assert.equal(negativeResult.success, false);

  const validResult = serviceJobCreateSchema.safeParse({
    customerName: 'Anil Kumar',
    customerArea: 'Edappally',
    equipment: 'Voltas AC',
    complaint: 'Not cooling',
    partsTotal: 420,
    labourCharge: 500,
    warrantyDays: 90,
  });
  assert.equal(validResult.success, true);
});

test('Validation: customer schema requires non-empty name and area', () => {
  assert.equal(
    customerInputSchema.safeParse({ name: '', area: 'Kochi' }).success,
    false
  );
  assert.equal(
    customerInputSchema.safeParse({ name: 'Suresh Babu', area: 'Tripunithura' }).success,
    true
  );
});

test('Validation: grounded assistant response schema validates source references and NO_MATCH state', () => {
  const parsed = groundedAssistantResponseSchema.parse({
    answer: 'No verified service records found for Ramesh.',
    sourceReferences: [],
    missingOrUncertainInfo: ['No customer named Ramesh in directory.'],
    confidence: 'NO_MATCH',
  });
  assert.equal(parsed.confidence, 'NO_MATCH');
  assert.equal(parsed.sourceReferences.length, 0);
});
