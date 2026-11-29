# KAAMNOTE — Supabase Postgres Security & RLS Invariants (`supabase/security_spec.md`)

## 1. Data & Row-Level Security Invariants
1. **Strict Tenant Isolation**: Every row in `user_profiles`, `customers`, `service_jobs`, `follow_ups`, `recommendations`, `memories`, and `activity_logs` requires `auth.uid()` (`authenticated` role) matching `owner_id` (or `uid` on `user_profiles`).
2. **Master Gate**: Every child table RLS policy verifies the parent `public.user_profiles` row exists for `auth.uid()`.
3. **Immutable Ownership & Timestamps**: Database triggers (`kaamnote_protect_immutable_columns` and `kaamnote_set_updated_at`) prevent changing `id`, `owner_id`, or `created_at` and enforce server UTC `updated_at`.
4. **Completed Job Deletion Protection**: `service_jobs_owner_delete_non_completed` blocks deleting `COMPLETED` jobs (`status <> 'COMPLETED'`).
5. **Append-Only Activity Logs**: `public.activity_logs` permits only `SELECT` and `INSERT` policies; `UPDATE` and `DELETE` are denied by Postgres RLS.
6. **Input Validation & Bounds**: Postgres `CHECK` constraints mirror Zod schemas (ID regex `^[a-zA-Z0-9_-]{1,128}$`, string length caps, non-negative monetary values, and strict status/priority/category enums).
7. **Atomic Transactions with Caller Privilege**: `save_confirmed_job_atomic` uses `SECURITY INVOKER` so all writes run inside caller RLS boundaries without privilege escalation.
