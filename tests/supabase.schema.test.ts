import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const sqlPath = path.resolve(process.cwd(), 'supabase/migrations/001_kaamnote_schema.sql');
const sqlText = fs.readFileSync(sqlPath, 'utf-8');

test('Supabase Schema: enables Row-Level Security on all 7 KAAMNOTE tables', () => {
  const tables = [
    'user_profiles',
    'customers',
    'service_jobs',
    'follow_ups',
    'recommendations',
    'memories',
    'activity_logs',
  ];
  for (const table of tables) {
    assert.ok(
      sqlText.includes(`ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY;`),
      `RLS must be enabled on ${table}`
    );
  }
});

test('Supabase Schema: enforces authenticated tenant isolation and parent profile gate', () => {
  assert.ok(sqlText.includes('USING (auth.uid() = uid)'));
  assert.ok(sqlText.includes('auth.uid() = owner_id'));
  assert.ok(
    sqlText.includes('EXISTS (SELECT 1 FROM public.user_profiles p WHERE p.uid = auth.uid())'),
    'Policies must enforce parent profile existence'
  );
});

test('Supabase Schema: enforces non-negative money constraints, status enums, and ID regex', () => {
  assert.ok(sqlText.includes("id ~ '^[a-zA-Z0-9_-]{1,128}$'"));
  assert.ok(sqlText.includes('CHECK (parts_total >= 0)'));
  assert.ok(sqlText.includes('CHECK (labour_charge >= 0)'));
  assert.ok(sqlText.includes('CHECK (grand_total >= 0)'));
  assert.ok(
    sqlText.includes("status IN ('DRAFT', 'DIAGNOSIS', 'WORK_IN_PROGRESS', 'COMPLETED', 'FOLLOW_UP')")
  );
});

test('Supabase Schema: protects immutable columns, completed job deletion, and append-only activity logs', () => {
  assert.ok(sqlText.includes('kaamnote_protect_immutable_columns'));
  assert.ok(sqlText.includes("status <> 'COMPLETED'"));
  assert.ok(sqlText.includes('CREATE POLICY activity_logs_owner_select'));
  assert.ok(sqlText.includes('CREATE POLICY activity_logs_owner_insert'));
  assert.equal(sqlText.includes('FOR UPDATE ON public.activity_logs'), false);
  assert.equal(sqlText.includes('FOR DELETE ON public.activity_logs'), false);
});

test('Supabase Schema: defines SECURITY INVOKER atomic job confirmation RPC', () => {
  assert.ok(sqlText.includes('CREATE OR REPLACE FUNCTION public.save_confirmed_job_atomic'));
  assert.ok(sqlText.includes('SECURITY INVOKER'));
});
