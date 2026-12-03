import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { CONFIG } from './config';

/**
 * Browser Supabase client (singleton).
 * Uses the PUBLISHABLE key only — every table is protected by row-level security,
 * and privileged actions go through SECURITY DEFINER functions that check the role.
 */
let client: SupabaseClient | null = null;

export function supabase(): SupabaseClient {
  if (!client) {
    client = createClient(CONFIG.supabaseUrl, CONFIG.supabaseKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: 'luk-auth' },
    });
  }
  return client;
}

export type AppRole = 'customer' | 'staff' | 'manager' | 'owner';
export type IdStatus = 'none' | 'pending' | 'verified' | 'rejected';

export interface Me {
  id: string;
  email: string;
  full_name: string | null;
  phone: string | null;
  role: AppRole;
  is_active: boolean;
  id_status: IdStatus;
  profile_complete: boolean;
}

const RANK: Record<AppRole, number> = { customer: 0, staff: 1, manager: 2, owner: 3 };
export const atLeast = (role: AppRole | undefined, min: AppRole) => !!role && RANK[role] >= RANK[min];

export async function fetchMe(): Promise<Me | null> {
  const sb = supabase();
  const { data: s } = await sb.auth.getSession();
  if (!s.session) return null;
  const { data, error } = await sb.rpc('me');
  if (error) throw error;
  return (Array.isArray(data) ? data[0] : data) ?? null;
}

/** Turn Supabase / Postgres errors into short, human messages. */
export function friendlyError(e: unknown): string {
  const msg = (e as { message?: string })?.message ?? String(e);
  if (/Invalid login credentials/i.test(msg)) return 'Email or password is incorrect.';
  if (/User already registered/i.test(msg)) return 'An account with this email already exists. Try logging in.';
  if (/Password should be at least/i.test(msg)) return 'Password must be at least 8 characters.';
  if (/rate limit/i.test(msg)) return 'Too many attempts. Please wait a minute and try again.';
  if (/captcha/i.test(msg)) return 'The security check failed. Please try again.';
  if (/phone_format/i.test(msg)) return 'Enter a valid 10-digit phone number.';
  if (/pincode_format/i.test(msg)) return 'Enter a valid 6-digit PIN code.';
  if (/permission denied|42501/i.test(msg)) return 'You do not have permission to do that.';
  if (/Failed to fetch|NetworkError/i.test(msg)) return 'Network problem. Check your connection and try again.';
  return msg;
}

/** Google One Tap signs a returning user in by itself; after a log-out it must wait for a tap instead. */
export const NO_AUTO_KEY = 'luk-google-noauto';
export function markGoogleSignedOut() {
  try { localStorage.setItem(NO_AUTO_KEY, '1'); } catch {}
  (window as { google?: any }).google?.accounts?.id?.disableAutoSelect?.();
}
