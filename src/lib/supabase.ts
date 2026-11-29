import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';

export interface AuthUser {
  uid: string;
  email?: string;
  displayName?: string;
}

const buildTimeUrl =
  typeof import.meta !== 'undefined' && (import.meta as { env?: Record<string, string> }).env
    ? (import.meta as { env: Record<string, string> }).env.VITE_SUPABASE_URL || ''
    : '';
const buildTimeAnonKey =
  typeof import.meta !== 'undefined' && (import.meta as { env?: Record<string, string> }).env
    ? (import.meta as { env: Record<string, string> }).env.VITE_SUPABASE_ANON_KEY || ''
    : '';

let runtimeUrl = buildTimeUrl.trim();
let runtimeAnonKey = buildTimeAnonKey.trim();
let clientInstance: SupabaseClient | null = null;
const authListeners = new Set<(user: AuthUser | null) => void>();
let supabaseAuthUnsub: (() => void) | null = null;

function mapSupabaseUser(user: User | null): AuthUser | null {
  if (!user) return null;
  const meta = (user.user_metadata || {}) as Record<string, unknown>;
  return {
    uid: user.id,
    email: user.email || undefined,
    displayName:
      (typeof meta.full_name === 'string' && meta.full_name) ||
      (typeof meta.name === 'string' && meta.name) ||
      user.email?.split('@')[0] ||
      undefined,
  };
}

export function isSupabaseClientConfigured(): boolean {
  return Boolean(runtimeUrl && runtimeAnonKey);
}

export function configureSupabaseClient(url?: string, anonKey?: string): SupabaseClient | null {
  const nextUrl = (url || runtimeUrl).trim();
  const nextKey = (anonKey || runtimeAnonKey).trim();
  if (!nextUrl || !nextKey) return null;

  if (clientInstance && nextUrl === runtimeUrl && nextKey === runtimeAnonKey) {
    return clientInstance;
  }

  runtimeUrl = nextUrl;
  runtimeAnonKey = nextKey;
  clientInstance = createClient(runtimeUrl, runtimeAnonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  });

  if (supabaseAuthUnsub) {
    supabaseAuthUnsub();
    supabaseAuthUnsub = null;
  }

  const { data } = clientInstance.auth.onAuthStateChange((_event, session) => {
    const mapped = mapSupabaseUser(session?.user ?? null);
    for (const listener of authListeners) {
      listener(mapped);
    }
  });
  supabaseAuthUnsub = () => data.subscription.unsubscribe();

  clientInstance.auth.getSession().then(({ data: sessionData }) => {
    const mapped = mapSupabaseUser(sessionData.session?.user ?? null);
    for (const listener of authListeners) {
      listener(mapped);
    }
  });

  return clientInstance;
}

export function getSupabaseClient(): SupabaseClient | null {
  if (clientInstance) return clientInstance;
  return configureSupabaseClient();
}

export function subscribeSupabaseAuth(listener: (user: AuthUser | null) => void): () => void {
  authListeners.add(listener);
  const client = getSupabaseClient();
  if (!client) {
    queueMicrotask(() => listener(null));
  } else {
    client.auth.getSession().then(({ data }) => {
      listener(mapSupabaseUser(data.session?.user ?? null));
    });
  }
  return () => {
    authListeners.delete(listener);
  };
}

export async function testSupabaseConnection(): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client) return false;
  try {
    const { error } = await client.from('user_profiles').select('uid').limit(1);
    return !error;
  } catch {
    return false;
  }
}

export async function signInWithGoogle(): Promise<void> {
  const client = getSupabaseClient();
  if (!client) {
    throw new Error(
      'Supabase credentials not configured — configure SUPABASE_URL and SUPABASE_ANON_KEY to enable cloud authentication.'
    );
  }
  const { error } = await client.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: typeof window !== 'undefined' ? window.location.origin : undefined,
    },
  });
  if (error) throw error;
}

export async function signInWithEmailOtp(email: string): Promise<void> {
  const client = getSupabaseClient();
  if (!client) {
    throw new Error(
      'Supabase credentials not configured — running locally with IndexedDB in Demo Mode.'
    );
  }
  const { error } = await client.auth.signInWithOtp({
    email,
    options: {
      emailRedirectTo: typeof window !== 'undefined' ? window.location.origin : undefined,
    },
  });
  if (error) throw error;
}

export async function signOutUser(): Promise<void> {
  const client = getSupabaseClient();
  if (!client) return;
  await client.auth.signOut();
  for (const listener of authListeners) {
    listener(null);
  }
}

export async function getAuthTokenHeader(): Promise<Record<string, string>> {
  const client = getSupabaseClient();
  if (!client) {
    return { 'X-Kaamnote-Demo-Uid': 'demo_technician_kerala' };
  }
  try {
    const { data } = await client.auth.getSession();
    const token = data.session?.access_token;
    if (token) {
      return { Authorization: `Bearer ${token}` };
    }
    const userId = data.session?.user?.id;
    return { 'X-Kaamnote-Demo-Uid': userId || 'demo_technician_kerala' };
  } catch {
    return { 'X-Kaamnote-Demo-Uid': 'demo_technician_kerala' };
  }
}

export async function getAccessToken(): Promise<string | null> {
  const client = getSupabaseClient();
  if (!client) return null;
  try {
    const { data } = await client.auth.getSession();
    return data.session?.access_token || null;
  } catch {
    return null;
  }
}
