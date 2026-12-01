/**
 * Public runtime config. These values are PUBLIC by design (they ship to every browser);
 * the Supabase publishable key only allows what row-level security permits.
 * Override any of them with PUBLIC_* environment variables at build time.
 */
export const CONFIG = {
  supabaseUrl: import.meta.env.PUBLIC_SUPABASE_URL || 'https://njfskgryyqpopwfydejo.supabase.co',
  supabaseKey: import.meta.env.PUBLIC_SUPABASE_PUBLISHABLE_KEY || 'sb_publishable_nmZph4AYCK0SNiBX4QgdQg_oshHm85a',
  apiUrl: import.meta.env.PUBLIC_API_URL || (import.meta.env.DEV ? 'http://localhost:8787' : 'https://lightsupkochi-api.iwillmediaofficial.workers.dev'),
} as const;
