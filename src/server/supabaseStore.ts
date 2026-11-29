import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { getKeralaSeedData } from '../lib/seedData';
import {
  fromActivityRow,
  fromCustomerRow,
  fromFollowUpRow,
  fromJobRow,
  fromMemoryRow,
  fromRecommendationRow,
  toCustomerRow,
  toFollowUpRow,
  toJobRow,
  toMemoryRow,
  toProfileRow,
  toRecommendationRow,
} from '../lib/supabaseMappers';
import {
  ActivityLog,
  Customer,
  FollowUp,
  MemoryItem,
  Recommendation,
  ServiceJob,
} from '../types/kaamnote';

export interface UserBackendSnapshot {
  customers: Customer[];
  jobs: ServiceJob[];
  followups: FollowUp[];
  recommendations: Recommendation[];
  memories: MemoryItem[];
  activity: ActivityLog[];
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function getSupabaseServerEnv() {
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
  const anonKey = (process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '').trim();
  const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  return {
    url,
    anonKey,
    serviceRoleKey,
    isConfigured: Boolean(url && (anonKey || serviceRoleKey)),
    hasClientPublicConfig: Boolean(url && anonKey),
  };
}

let serverAnonClient: SupabaseClient | null = null;
let serverAdminClient: SupabaseClient | null = null;

export function getSupabaseAdminClient(): SupabaseClient | null {
  const { url, serviceRoleKey } = getSupabaseServerEnv();
  if (!url || !serviceRoleKey) return null;
  if (!serverAdminClient) {
    serverAdminClient = createClient(url, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
  }
  return serverAdminClient;
}

export function getSupabaseAuthVerifierClient(): SupabaseClient | null {
  const admin = getSupabaseAdminClient();
  if (admin) return admin;
  const { url, anonKey } = getSupabaseServerEnv();
  if (!url || !anonKey) return null;
  if (!serverAnonClient) {
    serverAnonClient = createClient(url, anonKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
  }
  return serverAnonClient;
}

export function createPerUserSupabaseClient(accessToken?: string): SupabaseClient | null {
  const admin = getSupabaseAdminClient();
  if (admin) return admin;
  const { url, anonKey } = getSupabaseServerEnv();
  if (!url || !anonKey) return null;
  return createClient(url, anonKey, {
    auth: { autoRefreshToken: false, persistSession: false },
    ...(accessToken
      ? { global: { headers: { Authorization: `Bearer ${accessToken}` } } }
      : {}),
  });
}

export async function verifySupabaseAccessToken(
  token: string
): Promise<{ uid: string; email?: string } | null> {
  const verifier = getSupabaseAuthVerifierClient();
  if (!verifier) return null;
  const { data, error } = await verifier.auth.getUser(token);
  if (error || !data.user) return null;
  return { uid: data.user.id, email: data.user.email };
}

// In-memory Demo fallback store when Supabase credentials are absent or Demo UID is active
const memoryStores = new Map<string, UserBackendSnapshot>();

export function getOrInitMemoryStore(uid: string): UserBackendSnapshot {
  let store = memoryStores.get(uid);
  if (!store) {
    const seed = getKeralaSeedData(uid);
    store = {
      customers: seed.customers,
      jobs: seed.jobs,
      followups: seed.followups,
      recommendations: seed.recommendations,
      memories: seed.memories,
      activity: seed.activity,
    };
    memoryStores.set(uid, store);
  }
  return store;
}

export function resetMemoryStore(uid: string): UserBackendSnapshot {
  const seed = getKeralaSeedData(uid);
  const fresh: UserBackendSnapshot = {
    customers: seed.customers,
    jobs: seed.jobs,
    followups: seed.followups,
    recommendations: seed.recommendations,
    memories: seed.memories,
    activity: seed.activity,
  };
  memoryStores.set(uid, fresh);
  return fresh;
}

function canUseSupabasePostgres(uid: string, accessToken?: string): SupabaseClient | null {
  if (!UUID_REGEX.test(uid)) return null;
  const env = getSupabaseServerEnv();
  if (!env.isConfigured) return null;
  if (!env.serviceRoleKey && !accessToken) return null;
  return createPerUserSupabaseClient(accessToken);
}

async function ensureSupabaseWorkspaceSeeded(sb: SupabaseClient, uid: string): Promise<void> {
  const { data } = await sb.from('user_profiles').select('uid').eq('uid', uid).maybeSingle();
  if (data) return;

  const seed = getKeralaSeedData(uid);
  await sb.from('user_profiles').upsert(toProfileRow(uid, seed.profile));
  if (seed.customers.length > 0) {
    await sb.from('customers').upsert(seed.customers.map((c) => toCustomerRow(uid, c)));
  }
  if (seed.jobs.length > 0) {
    await sb.from('service_jobs').upsert(seed.jobs.map((j) => toJobRow(uid, j)));
  }
  if (seed.followups.length > 0) {
    await sb.from('follow_ups').upsert(seed.followups.map((f) => toFollowUpRow(uid, f)));
  }
  if (seed.recommendations.length > 0) {
    await sb
      .from('recommendations')
      .upsert(seed.recommendations.map((r) => toRecommendationRow(uid, r)));
  }
  if (seed.memories.length > 0) {
    await sb.from('memories').upsert(seed.memories.map((m) => toMemoryRow(uid, m)));
  }
}

export async function loadUserBackendSnapshot(
  uid: string,
  accessToken?: string
): Promise<UserBackendSnapshot> {
  const sb = canUseSupabasePostgres(uid, accessToken);
  if (!sb) {
    return getOrInitMemoryStore(uid);
  }

  await ensureSupabaseWorkspaceSeeded(sb, uid);

  const [custRes, jobsRes, fuRes, recRes, memRes, actRes] = await Promise.all([
    sb.from('customers').select('*').eq('owner_id', uid).order('updated_at', { ascending: false }),
    sb.from('service_jobs').select('*').eq('owner_id', uid).order('updated_at', { ascending: false }),
    sb.from('follow_ups').select('*').eq('owner_id', uid).order('due_date', { ascending: true }),
    sb.from('recommendations').select('*').eq('owner_id', uid).order('created_at', { ascending: false }),
    sb.from('memories').select('*').eq('owner_id', uid).order('created_at', { ascending: false }),
    sb.from('activity_logs').select('*').eq('owner_id', uid).order('created_at', { ascending: false }),
  ]);

  return {
    customers: (custRes.data || []).map(fromCustomerRow),
    jobs: (jobsRes.data || []).map(fromJobRow),
    followups: (fuRes.data || []).map(fromFollowUpRow),
    recommendations: (recRes.data || []).map(fromRecommendationRow),
    memories: (memRes.data || []).map(fromMemoryRow),
    activity: (actRes.data || []).map(fromActivityRow),
  };
}

export async function persistJobAndRecommendationsBackend(
  uid: string,
  job: ServiceJob,
  newRecs: Recommendation[],
  accessToken?: string
): Promise<void> {
  const sb = canUseSupabasePostgres(uid, accessToken);
  if (!sb) {
    const store = getOrInitMemoryStore(uid);
    const idx = store.jobs.findIndex((j) => j.id === job.id);
    if (idx >= 0) store.jobs[idx] = job;
    else store.jobs.unshift(job);
    store.recommendations.unshift(...newRecs);
    return;
  }

  await ensureSupabaseWorkspaceSeeded(sb, uid);
  const { error } = await sb.from('service_jobs').upsert(toJobRow(uid, job));
  if (error) throw error;
  if (newRecs.length > 0) {
    await sb
      .from('recommendations')
      .upsert(newRecs.map((r) => toRecommendationRow(uid, r)), {
        onConflict: 'owner_id,dedup_key',
      });
  }
}

export async function updateJobBackend(
  uid: string,
  job: ServiceJob,
  accessToken?: string
): Promise<void> {
  const sb = canUseSupabasePostgres(uid, accessToken);
  if (!sb) {
    const store = getOrInitMemoryStore(uid);
    const idx = store.jobs.findIndex((j) => j.id === job.id);
    if (idx >= 0) store.jobs[idx] = job;
    return;
  }
  const { error } = await sb
    .from('service_jobs')
    .update(toJobRow(uid, job))
    .eq('owner_id', uid)
    .eq('id', job.id);
  if (error) throw error;
}

export async function createCustomerBackend(
  uid: string,
  customer: Customer,
  accessToken?: string
): Promise<void> {
  const sb = canUseSupabasePostgres(uid, accessToken);
  if (!sb) {
    getOrInitMemoryStore(uid).customers.unshift(customer);
    return;
  }
  await ensureSupabaseWorkspaceSeeded(sb, uid);
  const { error } = await sb.from('customers').upsert(toCustomerRow(uid, customer));
  if (error) throw error;
}

export async function updateFollowUpBackend(
  uid: string,
  followup: FollowUp,
  accessToken?: string
): Promise<void> {
  const sb = canUseSupabasePostgres(uid, accessToken);
  if (!sb) {
    const store = getOrInitMemoryStore(uid);
    const idx = store.followups.findIndex((f) => f.id === followup.id);
    if (idx >= 0) store.followups[idx] = followup;
    return;
  }
  const { error } = await sb
    .from('follow_ups')
    .update(toFollowUpRow(uid, followup))
    .eq('owner_id', uid)
    .eq('id', followup.id);
  if (error) throw error;
}

export async function updateRecommendationBackend(
  uid: string,
  rec: Recommendation,
  accessToken?: string
): Promise<void> {
  const sb = canUseSupabasePostgres(uid, accessToken);
  if (!sb) {
    const store = getOrInitMemoryStore(uid);
    const idx = store.recommendations.findIndex((r) => r.id === rec.id);
    if (idx >= 0) store.recommendations[idx] = rec;
    return;
  }
  const { error } = await sb
    .from('recommendations')
    .update(toRecommendationRow(uid, rec))
    .eq('owner_id', uid)
    .eq('id', rec.id);
  if (error) throw error;
}

export async function resetUserBackendStore(
  uid: string,
  accessToken?: string
): Promise<UserBackendSnapshot> {
  const sb = canUseSupabasePostgres(uid, accessToken);
  if (!sb) {
    return resetMemoryStore(uid);
  }

  await Promise.all([
    sb.from('recommendations').delete().eq('owner_id', uid),
    sb.from('follow_ups').delete().eq('owner_id', uid),
    sb.from('memories').delete().eq('owner_id', uid),
    sb.from('service_jobs').delete().eq('owner_id', uid),
    sb.from('customers').delete().eq('owner_id', uid),
  ]);

  const seed = getKeralaSeedData(uid);
  await sb.from('user_profiles').upsert(toProfileRow(uid, seed.profile));
  await sb.from('customers').upsert(seed.customers.map((c) => toCustomerRow(uid, c)));
  await sb.from('service_jobs').upsert(seed.jobs.map((j) => toJobRow(uid, j)));
  await sb.from('follow_ups').upsert(seed.followups.map((f) => toFollowUpRow(uid, f)));
  await sb
    .from('recommendations')
    .upsert(seed.recommendations.map((r) => toRecommendationRow(uid, r)));
  await sb.from('memories').upsert(seed.memories.map((m) => toMemoryRow(uid, m)));

  return loadUserBackendSnapshot(uid, accessToken);
}
