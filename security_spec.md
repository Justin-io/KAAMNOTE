# KAAMNOTE — Payload-First Security TDD (`security_spec.md`)

## 1. Data Invariants
1. **User Isolation**: Every document under `/users/{uid}` and all subcollections (`customers`, `jobs`, `followups`, `recommendations`, `memories`, `activity`) must strictly belong to the authenticated and verified user (`request.auth.uid == uid && request.auth.token.email_verified == true`).
2. **Master Gate**: Every subcollection operation under `/users/{uid}/...` verifies that the parent `/users/$(uid)` profile exists (`exists(/databases/$(database)/documents/users/$(uid))`).
3. **Strict Keys & Anti-Update-Gap**: No shadow or unapproved keys are allowed during `create` or `update`. Every `update` validates the complete incoming document against `isValid[Entity](incoming(), uid)` and enforces immutable `id`, `ownerId`, and `createdAt` plus server timestamp `updatedAt == request.time`.
4. **Terminal State Locking / Explicit Unlock**: Completed jobs (`status == 'COMPLETED'`) cannot be silently modified without explicit fields matching the valid schema.
5. **Activity Log Immutability**: `/users/{uid}/activity/{activityId}` records are append-only (`allow update, delete: if false`).

## 2. The "Dirty Dozen" Payloads

1. **Unauthenticated Write**: Creating `/users/u1/jobs/j1` with `request.auth == null`. -> `PERMISSION_DENIED`
2. **Unverified Email Write**: Creating `/users/u1` with `email_verified == false`. -> `PERMISSION_DENIED`
3. **Cross-Tenant PII Read**: Authenticated user `u2` reading `/users/u1/customers/c1`. -> `PERMISSION_DENIED`
4. **Identity Spoofing on Create**: User `u1` creating `/users/u1/jobs/j1` with `ownerId: "u2"`. -> `PERMISSION_DENIED`
5. **Shadow Field Injection**: User `u1` updating `/users/u1/customers/c1` with `{ ..., isAdmin: true }`. -> `PERMISSION_DENIED`
6. **ID Poisoning Attack**: User `u1` creating `/users/u1/jobs/bad$id!with/slash` or 200-char ID. -> `PERMISSION_DENIED`
7. **Denial of Wallet String Overflow**: User `u1` creating a job with `repairDetails` of 5,000 characters (limit 800). -> `PERMISSION_DENIED`
8. **Client Timestamp Forgery**: User `u1` creating a job with `createdAt` not equal to `request.time`. -> `PERMISSION_DENIED`
9. **Immutable Field Mutation**: User `u1` updating a job's `createdAt` or `ownerId`. -> `PERMISSION_DENIED`
10. **Invalid Enum State Injection**: User `u1` setting job `status: "HACKED_STATE"`. -> `PERMISSION_DENIED`
11. **Orphan Subcollection Write (Missing Master Gate)**: User `u1` writing `/users/u1/customers/c1` before `/users/u1` exists. -> `PERMISSION_DENIED`
12. **Audit Log Tampering**: User `u1` attempting to update or delete `/users/u1/activity/act1`. -> `PERMISSION_DENIED`
