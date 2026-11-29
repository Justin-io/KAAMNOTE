-- ==============================================================================
-- KAAMNOTE — Supabase Postgres Schema & Row-Level Security (RLS) Migration
-- ==============================================================================
-- Enforces strict per-technician tenant isolation, non-negative financial
-- invariants, completed-job deletion protection, immutable audit logs, and
-- atomic multi-table job confirmation via SECURITY INVOKER RPC.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ------------------------------------------------------------------------------
-- 1. Trigger Helpers: Server Timestamps & Immutable Column Guard
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.kaamnote_set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := timezone('utc', now());
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.kaamnote_protect_immutable_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.id <> OLD.id THEN
    RAISE EXCEPTION 'Immutable column id cannot be modified';
  END IF;
  IF NEW.owner_id <> OLD.owner_id THEN
    RAISE EXCEPTION 'Immutable column owner_id cannot be modified';
  END IF;
  IF NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'Immutable column created_at cannot be modified';
  END IF;
  RETURN NEW;
END;
$$;

-- ------------------------------------------------------------------------------
-- 2. User Profiles (`public.user_profiles`)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.user_profiles (
  uid UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  display_name TEXT NOT NULL CHECK (char_length(display_name) BETWEEN 1 AND 120),
  email TEXT CHECK (email IS NULL OR char_length(email) <= 200),
  region TEXT NOT NULL DEFAULT 'Ernakulam / Kochi, Kerala' CHECK (char_length(region) <= 80),
  primary_trade TEXT NOT NULL DEFAULT 'AC & Refrigeration + Electrical' CHECK (char_length(primary_trade) <= 80),
  preferred_language TEXT NOT NULL DEFAULT 'Malayalam + English (Manglish)' CHECK (char_length(preferred_language) <= 60),
  wake_word_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  wake_word_sensitivity DOUBLE PRECISION NOT NULL DEFAULT 0.72 CHECK (wake_word_sensitivity >= 0 AND wake_word_sensitivity <= 1),
  quiet_mode BOOLEAN NOT NULL DEFAULT FALSE,
  autonomy_level SMALLINT NOT NULL DEFAULT 2 CHECK (autonomy_level BETWEEN 0 AND 3),
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

DROP TRIGGER IF EXISTS trg_user_profiles_updated_at ON public.user_profiles;
CREATE TRIGGER trg_user_profiles_updated_at
  BEFORE UPDATE ON public.user_profiles
  FOR EACH ROW EXECUTE FUNCTION public.kaamnote_set_updated_at();

-- ------------------------------------------------------------------------------
-- 3. Customers (`public.customers`)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.customers (
  id TEXT PRIMARY KEY CHECK (id ~ '^[a-zA-Z0-9_-]{1,128}$'),
  owner_id UUID NOT NULL REFERENCES public.user_profiles(uid) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  normalized_name TEXT NOT NULL DEFAULT '' CHECK (char_length(normalized_name) <= 120),
  phone TEXT NOT NULL DEFAULT '' CHECK (char_length(phone) <= 40),
  area TEXT NOT NULL DEFAULT 'Kochi, Kerala' CHECK (char_length(area) <= 120),
  address TEXT NOT NULL DEFAULT '' CHECK (char_length(address) <= 300),
  equipment_summary TEXT NOT NULL DEFAULT '' CHECK (char_length(equipment_summary) <= 300),
  equipment_refs JSONB NOT NULL DEFAULT '[]'::jsonb,
  notes TEXT NOT NULL DEFAULT '' CHECK (char_length(notes) <= 600),
  total_jobs INTEGER NOT NULL DEFAULT 0 CHECK (total_jobs >= 0),
  last_visit_date TEXT NOT NULL DEFAULT '' CHECK (char_length(last_visit_date) <= 64),
  verification_state TEXT NOT NULL DEFAULT 'CONFIRMED' CHECK (verification_state IN ('CONFIRMED', 'INFERRED', 'UNCERTAIN')),
  sync_state TEXT NOT NULL DEFAULT 'SYNCED' CHECK (sync_state IN ('SYNCED', 'PENDING_SYNC', 'CONFLICT')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX IF NOT EXISTS idx_customers_owner_id ON public.customers(owner_id);
CREATE INDEX IF NOT EXISTS idx_customers_normalized_name ON public.customers(owner_id, normalized_name);

DROP TRIGGER IF EXISTS trg_customers_updated_at ON public.customers;
CREATE TRIGGER trg_customers_updated_at
  BEFORE UPDATE ON public.customers
  FOR EACH ROW EXECUTE FUNCTION public.kaamnote_set_updated_at();

DROP TRIGGER IF EXISTS trg_customers_immutable ON public.customers;
CREATE TRIGGER trg_customers_immutable
  BEFORE UPDATE ON public.customers
  FOR EACH ROW EXECUTE FUNCTION public.kaamnote_protect_immutable_columns();

-- ------------------------------------------------------------------------------
-- 4. Service Jobs (`public.service_jobs`)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.service_jobs (
  id TEXT PRIMARY KEY CHECK (id ~ '^[a-zA-Z0-9_-]{1,128}$'),
  owner_id UUID NOT NULL REFERENCES public.user_profiles(uid) ON DELETE CASCADE,
  customer_id TEXT NOT NULL CHECK (customer_id ~ '^[a-zA-Z0-9_-]{1,128}$'),
  customer_name TEXT NOT NULL CHECK (char_length(customer_name) BETWEEN 1 AND 120),
  customer_area TEXT NOT NULL DEFAULT 'Kochi, Kerala' CHECK (char_length(customer_area) <= 120),
  equipment_id TEXT CHECK (equipment_id IS NULL OR char_length(equipment_id) <= 128),
  equipment TEXT NOT NULL DEFAULT '' CHECK (char_length(equipment) <= 160),
  complaint TEXT NOT NULL DEFAULT '' CHECK (char_length(complaint) <= 500),
  diagnosis TEXT NOT NULL DEFAULT '' CHECK (char_length(diagnosis) <= 500),
  repair_details TEXT NOT NULL DEFAULT '' CHECK (char_length(repair_details) <= 800),
  parts JSONB NOT NULL DEFAULT '[]'::jsonb,
  parts_summary TEXT NOT NULL DEFAULT '' CHECK (char_length(parts_summary) <= 500),
  parts_total NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (parts_total >= 0),
  labour_charge NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (labour_charge >= 0),
  other_charges NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (other_charges >= 0),
  discount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (discount >= 0),
  grand_total NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (grand_total >= 0),
  warranty_days INTEGER NOT NULL DEFAULT 0 CHECK (warranty_days >= 0 AND warranty_days <= 3650),
  warranty_expires_at TEXT NOT NULL DEFAULT '' CHECK (char_length(warranty_expires_at) <= 64),
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'DIAGNOSIS', 'WORK_IN_PROGRESS', 'COMPLETED', 'FOLLOW_UP')),
  verification_state TEXT NOT NULL DEFAULT 'INFERRED' CHECK (verification_state IN ('CONFIRMED', 'INFERRED', 'UNCERTAIN')),
  confirmation_status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (confirmation_status IN ('DRAFT', 'PENDING_CONFIRMATION', 'CONFIRMED')),
  source_transcript TEXT CHECK (source_transcript IS NULL OR char_length(source_transcript) <= 2000),
  source_language TEXT CHECK (source_language IS NULL OR source_language IN ('EN', 'ML', 'MANGLISH')),
  extraction_confidence DOUBLE PRECISION CHECK (extraction_confidence IS NULL OR (extraction_confidence >= 0 AND extraction_confidence <= 1)),
  source_reference TEXT NOT NULL DEFAULT 'Technician Record' CHECK (char_length(source_reference) <= 200),
  sync_state TEXT NOT NULL DEFAULT 'SYNCED' CHECK (sync_state IN ('SYNCED', 'PENDING_SYNC', 'CONFLICT')),
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX IF NOT EXISTS idx_service_jobs_owner_id ON public.service_jobs(owner_id);
CREATE INDEX IF NOT EXISTS idx_service_jobs_customer_id ON public.service_jobs(owner_id, customer_id);

DROP TRIGGER IF EXISTS trg_service_jobs_updated_at ON public.service_jobs;
CREATE TRIGGER trg_service_jobs_updated_at
  BEFORE UPDATE ON public.service_jobs
  FOR EACH ROW EXECUTE FUNCTION public.kaamnote_set_updated_at();

DROP TRIGGER IF EXISTS trg_service_jobs_immutable ON public.service_jobs;
CREATE TRIGGER trg_service_jobs_immutable
  BEFORE UPDATE ON public.service_jobs
  FOR EACH ROW EXECUTE FUNCTION public.kaamnote_protect_immutable_columns();

-- ------------------------------------------------------------------------------
-- 5. Follow-Ups (`public.follow_ups`)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.follow_ups (
  id TEXT PRIMARY KEY CHECK (id ~ '^[a-zA-Z0-9_-]{1,128}$'),
  owner_id UUID NOT NULL REFERENCES public.user_profiles(uid) ON DELETE CASCADE,
  customer_id TEXT NOT NULL CHECK (customer_id ~ '^[a-zA-Z0-9_-]{1,128}$'),
  customer_name TEXT NOT NULL CHECK (char_length(customer_name) <= 120),
  job_id TEXT NOT NULL CHECK (job_id ~ '^[a-zA-Z0-9_-]{1,128}$'),
  equipment TEXT NOT NULL DEFAULT '' CHECK (char_length(equipment) <= 160),
  title TEXT CHECK (title IS NULL OR char_length(title) <= 200),
  description TEXT CHECK (description IS NULL OR char_length(description) <= 600),
  reason TEXT NOT NULL DEFAULT '' CHECK (char_length(reason) <= 400),
  due_date TEXT NOT NULL DEFAULT '' CHECK (char_length(due_date) <= 64),
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'DUE_TODAY', 'OVERDUE', 'COMPLETED', 'SNOOZED', 'DISMISSED')),
  source TEXT CHECK (source IS NULL OR char_length(source) <= 160),
  snoozed_until TEXT CHECK (snoozed_until IS NULL OR char_length(snoozed_until) <= 64),
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX IF NOT EXISTS idx_follow_ups_owner_id ON public.follow_ups(owner_id);

DROP TRIGGER IF EXISTS trg_follow_ups_updated_at ON public.follow_ups;
CREATE TRIGGER trg_follow_ups_updated_at
  BEFORE UPDATE ON public.follow_ups
  FOR EACH ROW EXECUTE FUNCTION public.kaamnote_set_updated_at();

DROP TRIGGER IF EXISTS trg_follow_ups_immutable ON public.follow_ups;
CREATE TRIGGER trg_follow_ups_immutable
  BEFORE UPDATE ON public.follow_ups
  FOR EACH ROW EXECUTE FUNCTION public.kaamnote_protect_immutable_columns();

-- ------------------------------------------------------------------------------
-- 6. Proactive Recommendations (`public.recommendations`)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.recommendations (
  id TEXT PRIMARY KEY CHECK (id ~ '^[a-zA-Z0-9_-]{1,128}$'),
  owner_id UUID NOT NULL REFERENCES public.user_profiles(uid) ON DELETE CASCADE,
  trigger_event TEXT NOT NULL CHECK (char_length(trigger_event) <= 120),
  customer_id TEXT NOT NULL DEFAULT '' CHECK (char_length(customer_id) <= 128),
  customer_name TEXT NOT NULL DEFAULT '' CHECK (char_length(customer_name) <= 120),
  job_id TEXT NOT NULL DEFAULT '' CHECK (char_length(job_id) <= 128),
  title TEXT NOT NULL CHECK (char_length(title) <= 200),
  explanation TEXT NOT NULL DEFAULT '' CHECK (char_length(explanation) <= 600),
  priority TEXT NOT NULL DEFAULT 'MEDIUM' CHECK (priority IN ('HIGH', 'MEDIUM', 'LOW')),
  suggested_action TEXT NOT NULL DEFAULT '' CHECK (char_length(suggested_action) <= 300),
  requires_approval BOOLEAN NOT NULL DEFAULT TRUE,
  autonomy_level SMALLINT NOT NULL DEFAULT 2 CHECK (autonomy_level BETWEEN 0 AND 3),
  state TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (state IN ('ACTIVE', 'APPROVED', 'RESOLVED', 'DISMISSED', 'SNOOZED', 'EXPIRED')),
  dedup_key TEXT NOT NULL CHECK (char_length(dedup_key) <= 180),
  expires_at TIMESTAMPTZ,
  cooldown_until TIMESTAMPTZ,
  resolved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX IF NOT EXISTS idx_recommendations_owner_id ON public.recommendations(owner_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_recommendations_owner_dedup ON public.recommendations(owner_id, dedup_key);

DROP TRIGGER IF EXISTS trg_recommendations_updated_at ON public.recommendations;
CREATE TRIGGER trg_recommendations_updated_at
  BEFORE UPDATE ON public.recommendations
  FOR EACH ROW EXECUTE FUNCTION public.kaamnote_set_updated_at();

DROP TRIGGER IF EXISTS trg_recommendations_immutable ON public.recommendations;
CREATE TRIGGER trg_recommendations_immutable
  BEFORE UPDATE ON public.recommendations
  FOR EACH ROW EXECUTE FUNCTION public.kaamnote_protect_immutable_columns();

-- ------------------------------------------------------------------------------
-- 7. Grounded Memory Items (`public.memories`)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.memories (
  id TEXT PRIMARY KEY CHECK (id ~ '^[a-zA-Z0-9_-]{1,128}$'),
  owner_id UUID NOT NULL REFERENCES public.user_profiles(uid) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (category IN ('EPISODIC', 'SEMANTIC', 'PROCEDURAL')),
  customer_id TEXT NOT NULL DEFAULT '' CHECK (char_length(customer_id) <= 128),
  job_id TEXT NOT NULL DEFAULT '' CHECK (char_length(job_id) <= 128),
  title TEXT NOT NULL CHECK (char_length(title) <= 200),
  content TEXT NOT NULL DEFAULT '' CHECK (char_length(content) <= 1000),
  source TEXT NOT NULL DEFAULT '' CHECK (char_length(source) <= 160),
  verification_state TEXT NOT NULL DEFAULT 'CONFIRMED' CHECK (verification_state IN ('CONFIRMED', 'INFERRED', 'UNCERTAIN')),
  confidence DOUBLE PRECISION NOT NULL DEFAULT 1.0 CHECK (confidence >= 0 AND confidence <= 1),
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX IF NOT EXISTS idx_memories_owner_id ON public.memories(owner_id);

DROP TRIGGER IF EXISTS trg_memories_updated_at ON public.memories;
CREATE TRIGGER trg_memories_updated_at
  BEFORE UPDATE ON public.memories
  FOR EACH ROW EXECUTE FUNCTION public.kaamnote_set_updated_at();

DROP TRIGGER IF EXISTS trg_memories_immutable ON public.memories;
CREATE TRIGGER trg_memories_immutable
  BEFORE UPDATE ON public.memories
  FOR EACH ROW EXECUTE FUNCTION public.kaamnote_protect_immutable_columns();

-- ------------------------------------------------------------------------------
-- 8. Append-Only Consequential Activity Log (`public.activity_logs`)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.activity_logs (
  id TEXT PRIMARY KEY CHECK (id ~ '^[a-zA-Z0-9_-]{1,128}$'),
  owner_id UUID NOT NULL REFERENCES public.user_profiles(uid) ON DELETE CASCADE,
  action_type TEXT NOT NULL CHECK (char_length(action_type) <= 120),
  summary TEXT NOT NULL CHECK (char_length(summary) <= 500),
  autonomy_level SMALLINT NOT NULL DEFAULT 2 CHECK (autonomy_level BETWEEN 0 AND 3),
  approved_by_user BOOLEAN NOT NULL DEFAULT FALSE,
  reference_id TEXT NOT NULL DEFAULT '' CHECK (char_length(reference_id) <= 128),
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX IF NOT EXISTS idx_activity_logs_owner_id ON public.activity_logs(owner_id);

-- ------------------------------------------------------------------------------
-- 9. Strict Row-Level Security (RLS) Policies
-- ------------------------------------------------------------------------------
ALTER TABLE public.user_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.service_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.follow_ups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recommendations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.memories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.activity_logs ENABLE ROW LEVEL SECURITY;

-- User Profiles: strict owner read/create/update (no client delete)
DROP POLICY IF EXISTS user_profiles_select_own ON public.user_profiles;
CREATE POLICY user_profiles_select_own ON public.user_profiles
  FOR SELECT TO authenticated
  USING (auth.uid() = uid);

DROP POLICY IF EXISTS user_profiles_insert_own ON public.user_profiles;
CREATE POLICY user_profiles_insert_own ON public.user_profiles
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = uid);

DROP POLICY IF EXISTS user_profiles_update_own ON public.user_profiles;
CREATE POLICY user_profiles_update_own ON public.user_profiles
  FOR UPDATE TO authenticated
  USING (auth.uid() = uid)
  WITH CHECK (auth.uid() = uid);

-- Customers: strict owner isolation + parent user profile Master Gate
DROP POLICY IF EXISTS customers_owner_all ON public.customers;
CREATE POLICY customers_owner_all ON public.customers
  FOR ALL TO authenticated
  USING (
    auth.uid() = owner_id
    AND EXISTS (SELECT 1 FROM public.user_profiles p WHERE p.uid = auth.uid())
  )
  WITH CHECK (
    auth.uid() = owner_id
    AND EXISTS (SELECT 1 FROM public.user_profiles p WHERE p.uid = auth.uid())
  );

-- Service Jobs: strict owner isolation + parent gate + completed job delete guard
DROP POLICY IF EXISTS service_jobs_owner_select ON public.service_jobs;
CREATE POLICY service_jobs_owner_select ON public.service_jobs
  FOR SELECT TO authenticated
  USING (
    auth.uid() = owner_id
    AND EXISTS (SELECT 1 FROM public.user_profiles p WHERE p.uid = auth.uid())
  );

DROP POLICY IF EXISTS service_jobs_owner_insert ON public.service_jobs;
CREATE POLICY service_jobs_owner_insert ON public.service_jobs
  FOR INSERT TO authenticated
  WITH CHECK (
    auth.uid() = owner_id
    AND EXISTS (SELECT 1 FROM public.user_profiles p WHERE p.uid = auth.uid())
  );

DROP POLICY IF EXISTS service_jobs_owner_update ON public.service_jobs;
CREATE POLICY service_jobs_owner_update ON public.service_jobs
  FOR UPDATE TO authenticated
  USING (
    auth.uid() = owner_id
    AND EXISTS (SELECT 1 FROM public.user_profiles p WHERE p.uid = auth.uid())
  )
  WITH CHECK (
    auth.uid() = owner_id
    AND EXISTS (SELECT 1 FROM public.user_profiles p WHERE p.uid = auth.uid())
  );

DROP POLICY IF EXISTS service_jobs_owner_delete_non_completed ON public.service_jobs;
CREATE POLICY service_jobs_owner_delete_non_completed ON public.service_jobs
  FOR DELETE TO authenticated
  USING (
    auth.uid() = owner_id
    AND status <> 'COMPLETED'
    AND EXISTS (SELECT 1 FROM public.user_profiles p WHERE p.uid = auth.uid())
  );

-- Follow-Ups
DROP POLICY IF EXISTS follow_ups_owner_all ON public.follow_ups;
CREATE POLICY follow_ups_owner_all ON public.follow_ups
  FOR ALL TO authenticated
  USING (
    auth.uid() = owner_id
    AND EXISTS (SELECT 1 FROM public.user_profiles p WHERE p.uid = auth.uid())
  )
  WITH CHECK (
    auth.uid() = owner_id
    AND EXISTS (SELECT 1 FROM public.user_profiles p WHERE p.uid = auth.uid())
  );

-- Recommendations
DROP POLICY IF EXISTS recommendations_owner_all ON public.recommendations;
CREATE POLICY recommendations_owner_all ON public.recommendations
  FOR ALL TO authenticated
  USING (
    auth.uid() = owner_id
    AND EXISTS (SELECT 1 FROM public.user_profiles p WHERE p.uid = auth.uid())
  )
  WITH CHECK (
    auth.uid() = owner_id
    AND EXISTS (SELECT 1 FROM public.user_profiles p WHERE p.uid = auth.uid())
  );

-- Memories
DROP POLICY IF EXISTS memories_owner_all ON public.memories;
CREATE POLICY memories_owner_all ON public.memories
  FOR ALL TO authenticated
  USING (
    auth.uid() = owner_id
    AND EXISTS (SELECT 1 FROM public.user_profiles p WHERE p.uid = auth.uid())
  )
  WITH CHECK (
    auth.uid() = owner_id
    AND EXISTS (SELECT 1 FROM public.user_profiles p WHERE p.uid = auth.uid())
  );

-- Activity Logs: strictly append-only (SELECT + INSERT only; UPDATE and DELETE denied)
DROP POLICY IF EXISTS activity_logs_owner_select ON public.activity_logs;
CREATE POLICY activity_logs_owner_select ON public.activity_logs
  FOR SELECT TO authenticated
  USING (
    auth.uid() = owner_id
    AND EXISTS (SELECT 1 FROM public.user_profiles p WHERE p.uid = auth.uid())
  );

DROP POLICY IF EXISTS activity_logs_owner_insert ON public.activity_logs;
CREATE POLICY activity_logs_owner_insert ON public.activity_logs
  FOR INSERT TO authenticated
  WITH CHECK (
    auth.uid() = owner_id
    AND EXISTS (SELECT 1 FROM public.user_profiles p WHERE p.uid = auth.uid())
  );

-- ------------------------------------------------------------------------------
-- 10. Atomic Transactional RPC (`save_confirmed_job_atomic`)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.save_confirmed_job_atomic(payload JSONB)
RETURNS VOID
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_job JSONB := payload -> 'job';
  v_mem JSONB := payload -> 'memory';
  v_act JSONB := payload -> 'activity';
  v_fu JSONB := payload -> 'followUp';
  v_cust JSONB := payload -> 'updatedCustomer';
  v_rec JSONB;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authenticated Supabase session required';
  END IF;

  INSERT INTO public.user_profiles (uid, display_name)
  VALUES (v_uid, 'Technician')
  ON CONFLICT (uid) DO NOTHING;

  INSERT INTO public.service_jobs (
    id, owner_id, customer_id, customer_name, customer_area, equipment_id, equipment,
    complaint, diagnosis, repair_details, parts, parts_summary,
    parts_total, labour_charge, other_charges, discount, grand_total,
    warranty_days, warranty_expires_at, status, verification_state, confirmation_status,
    source_transcript, source_language, extraction_confidence, source_reference, sync_state, completed_at
  )
  VALUES (
    v_job->>'id',
    v_uid,
    v_job->>'customerId',
    v_job->>'customerName',
    COALESCE(v_job->>'customerArea', 'Kochi, Kerala'),
    v_job->>'equipmentId',
    COALESCE(v_job->>'equipment', ''),
    COALESCE(v_job->>'complaint', ''),
    COALESCE(v_job->>'diagnosis', ''),
    COALESCE(v_job->>'repairDetails', ''),
    COALESCE(v_job->'parts', '[]'::jsonb),
    COALESCE(v_job->>'partsSummary', ''),
    COALESCE((v_job->>'partsTotal')::numeric, 0),
    COALESCE((v_job->>'labourCharge')::numeric, 0),
    COALESCE((v_job->>'otherCharges')::numeric, 0),
    COALESCE((v_job->>'discount')::numeric, 0),
    COALESCE((v_job->>'grandTotal')::numeric, 0),
    COALESCE((v_job->>'warrantyDays')::integer, 0),
    COALESCE(v_job->>'warrantyExpiresAt', ''),
    COALESCE(v_job->>'status', 'COMPLETED'),
    COALESCE(v_job->>'verificationState', 'CONFIRMED'),
    COALESCE(v_job->>'confirmationStatus', 'CONFIRMED'),
    v_job->>'sourceTranscript',
    v_job->>'sourceLanguage',
    (v_job->>'extractionConfidence')::double precision,
    COALESCE(v_job->>'sourceReference', 'Technician Confirmed Record'),
    'SYNCED',
    NULLIF(v_job->>'completedAt', '')::timestamptz
  )
  ON CONFLICT (id) DO UPDATE SET
    customer_id = EXCLUDED.customer_id,
    customer_name = EXCLUDED.customer_name,
    customer_area = EXCLUDED.customer_area,
    equipment = EXCLUDED.equipment,
    complaint = EXCLUDED.complaint,
    diagnosis = EXCLUDED.diagnosis,
    repair_details = EXCLUDED.repair_details,
    parts = EXCLUDED.parts,
    parts_summary = EXCLUDED.parts_summary,
    parts_total = EXCLUDED.parts_total,
    labour_charge = EXCLUDED.labour_charge,
    other_charges = EXCLUDED.other_charges,
    discount = EXCLUDED.discount,
    grand_total = EXCLUDED.grand_total,
    warranty_days = EXCLUDED.warranty_days,
    warranty_expires_at = EXCLUDED.warranty_expires_at,
    status = EXCLUDED.status,
    verification_state = EXCLUDED.verification_state,
    confirmation_status = EXCLUDED.confirmation_status,
    source_reference = EXCLUDED.source_reference,
    sync_state = 'SYNCED',
    completed_at = EXCLUDED.completed_at;

  IF v_mem IS NOT NULL THEN
    INSERT INTO public.memories (
      id, owner_id, category, customer_id, job_id, title, content, source, verification_state, confidence
    )
    VALUES (
      v_mem->>'id',
      v_uid,
      COALESCE(v_mem->>'category', 'EPISODIC'),
      COALESCE(v_mem->>'customerId', ''),
      COALESCE(v_mem->>'jobId', ''),
      COALESCE(v_mem->>'title', 'Memory Record'),
      COALESCE(v_mem->>'content', ''),
      COALESCE(v_mem->>'source', 'Confirmed Record'),
      COALESCE(v_mem->>'verificationState', 'CONFIRMED'),
      COALESCE((v_mem->>'confidence')::double precision, 1.0)
    )
    ON CONFLICT (id) DO UPDATE SET
      title = EXCLUDED.title,
      content = EXCLUDED.content,
      verification_state = EXCLUDED.verification_state,
      confidence = EXCLUDED.confidence;
  END IF;

  IF v_act IS NOT NULL THEN
    INSERT INTO public.activity_logs (
      id, owner_id, action_type, summary, autonomy_level, approved_by_user, reference_id
    )
    VALUES (
      v_act->>'id',
      v_uid,
      COALESCE(v_act->>'actionType', 'JOB_CONFIRMED_AND_SAVED'),
      COALESCE(v_act->>'summary', ''),
      COALESCE((v_act->>'autonomyLevel')::smallint, 3),
      COALESCE((v_act->>'approvedByUser')::boolean, TRUE),
      COALESCE(v_act->>'referenceId', '')
    )
    ON CONFLICT (id) DO NOTHING;
  END IF;

  IF v_fu IS NOT NULL AND jsonb_typeof(v_fu) = 'object' THEN
    INSERT INTO public.follow_ups (
      id, owner_id, customer_id, customer_name, job_id, equipment, title, description, reason, due_date, status, source
    )
    VALUES (
      v_fu->>'id',
      v_uid,
      v_fu->>'customerId',
      COALESCE(v_fu->>'customerName', ''),
      v_fu->>'jobId',
      COALESCE(v_fu->>'equipment', ''),
      v_fu->>'title',
      v_fu->>'description',
      COALESCE(v_fu->>'reason', ''),
      COALESCE(v_fu->>'dueDate', ''),
      COALESCE(v_fu->>'status', 'PENDING'),
      v_fu->>'source'
    )
    ON CONFLICT (id) DO UPDATE SET
      reason = EXCLUDED.reason,
      due_date = EXCLUDED.due_date,
      status = EXCLUDED.status;
  END IF;

  IF v_cust IS NOT NULL AND jsonb_typeof(v_cust) = 'object' THEN
    INSERT INTO public.customers (
      id, owner_id, name, normalized_name, phone, area, address, equipment_summary,
      equipment_refs, notes, total_jobs, last_visit_date, verification_state, sync_state
    )
    VALUES (
      v_cust->>'id',
      v_uid,
      COALESCE(v_cust->>'name', 'Customer'),
      COALESCE(v_cust->>'normalizedName', lower(COALESCE(v_cust->>'name', ''))),
      COALESCE(v_cust->>'phone', ''),
      COALESCE(v_cust->>'area', 'Kochi, Kerala'),
      COALESCE(v_cust->>'address', ''),
      COALESCE(v_cust->>'equipmentSummary', ''),
      COALESCE(v_cust->'equipmentRefs', '[]'::jsonb),
      COALESCE(v_cust->>'notes', ''),
      COALESCE((v_cust->>'totalJobs')::integer, 0),
      COALESCE(v_cust->>'lastVisitDate', ''),
      COALESCE(v_cust->>'verificationState', 'CONFIRMED'),
      'SYNCED'
    )
    ON CONFLICT (id) DO UPDATE SET
      total_jobs = EXCLUDED.total_jobs,
      last_visit_date = EXCLUDED.last_visit_date,
      sync_state = 'SYNCED';
  END IF;

  IF jsonb_typeof(payload -> 'recommendations') = 'array' THEN
    FOR v_rec IN SELECT * FROM jsonb_array_elements(payload -> 'recommendations')
    LOOP
      INSERT INTO public.recommendations (
        id, owner_id, trigger_event, customer_id, customer_name, job_id,
        title, explanation, priority, suggested_action, requires_approval,
        autonomy_level, state, dedup_key
      )
      VALUES (
        v_rec->>'id',
        v_uid,
        COALESCE(v_rec->>'triggerEvent', 'PROACTIVE_CHECK'),
        COALESCE(v_rec->>'customerId', ''),
        COALESCE(v_rec->>'customerName', ''),
        COALESCE(v_rec->>'jobId', ''),
        COALESCE(v_rec->>'title', 'Recommendation'),
        COALESCE(v_rec->>'explanation', ''),
        COALESCE(v_rec->>'priority', 'MEDIUM'),
        COALESCE(v_rec->>'suggestedAction', ''),
        COALESCE((v_rec->>'requiresApproval')::boolean, TRUE),
        COALESCE((v_rec->>'autonomyLevel')::smallint, 2),
        COALESCE(v_rec->>'state', 'ACTIVE'),
        COALESCE(v_rec->>'dedupKey', v_rec->>'id')
      )
      ON CONFLICT (owner_id, dedup_key) DO NOTHING;
    END LOOP;
  END IF;
END;
$$;
