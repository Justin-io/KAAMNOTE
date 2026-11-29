import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
const rulesText = fs.readFileSync(rulesPath, 'utf-8');

test('Dirty Dozen #1 & #2: Requires authenticated user with verified email', () => {
  assert.ok(
    rulesText.includes('request.auth != null && request.auth.token.email_verified == true'),
    'Must enforce request.auth != null and email_verified == true'
  );
});

test('Dirty Dozen #3: Cross-tenant PII isolation enforced on all subcollections', () => {
  assert.ok(
    rulesText.includes('allow get: if isOwner(uid) && isValidId(uid) && isValidId(customerId) && existing().ownerId == request.auth.uid'),
    'Must enforce ownerId == request.auth.uid on customer get'
  );
  assert.ok(
    rulesText.includes('allow list: if isOwner(uid) && existing().ownerId == request.auth.uid;'),
    'Must enforce ownerId == request.auth.uid on list queries'
  );
});

test('Dirty Dozen #4 & #5: Strict schema keys and ownerId match prevent identity spoofing & shadow fields', () => {
  assert.ok(rulesText.includes('data.ownerId == uid'), 'Must validate data.ownerId == uid');
  assert.ok(rulesText.includes('data.keys().hasOnly(['), 'Must enforce strict key allowlist via hasOnly');
});

test('Dirty Dozen #6 & #7: Path variable ID poisoning guard and string size limits enforced', () => {
  assert.ok(
    rulesText.includes("id.matches('^[a-zA-Z0-9_\\\\-]+$')"),
    'Must enforce regex guard on IDs'
  );
  assert.ok(
    rulesText.includes('data.repairDetails.size() <= 800'),
    'Must enforce string length caps'
  );
});

test('Dirty Dozen #8 & #9: Server timestamps and immutable fields enforced', () => {
  assert.ok(
    rulesText.includes('incoming().createdAt == request.time'),
    'Must enforce request.time on create'
  );
  assert.ok(
    rulesText.includes('incoming().createdAt == existing().createdAt'),
    'Must enforce immutable createdAt on update'
  );
  assert.ok(
    rulesText.includes('incoming().ownerId == existing().ownerId'),
    'Must enforce immutable ownerId on update'
  );
});

test('Dirty Dozen #10, #11, #12: Status enums, Master Gate parent existence, and immutable audit log', () => {
  assert.ok(
    rulesText.includes("data.status in ['DRAFT', 'DIAGNOSIS', 'WORK_IN_PROGRESS', 'COMPLETED', 'FOLLOW_UP']"),
    'Must enforce job status enum'
  );
  assert.ok(
    rulesText.includes('exists(/databases/$(database)/documents/users/$(uid))'),
    'Must enforce Master Gate parent user existence'
  );
  assert.ok(
    rulesText.includes('match /activity/{activityId}') && rulesText.includes('allow update: if false;'),
    'Must enforce append-only activity log'
  );
});
