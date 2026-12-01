/**
 * Public runtime config. These values are PUBLIC by design (they ship to every browser);
 * the Supabase publishable key only allows what row-level security permits.
 * Override any of them with PUBLIC_* environment variables at build time.
 */
export const CONFIG = {
  supabaseUrl: import.meta.env.PUBLIC_SUPABASE_URL || 'https://njfskgryyqpopwfydejo.supabase.co',
  supabaseKey: import.meta.env.PUBLIC_SUPABASE_PUBLISHABLE_KEY || 'sb_publishable_nmZph4AYCK0SNiBX4QgdQg_oshHm85a',
  // Turnstile site key (public). Empty = bot check off. Set it BEFORE enabling CAPTCHA in Supabase Auth.
  turnstileSiteKey: import.meta.env.PUBLIC_TURNSTILE_SITE_KEY || '',
  mediaUrl: import.meta.env.PUBLIC_MEDIA_URL || 'https://pub-a844af9e6f854a87bba5a2a8d79425a2.r2.dev',
  apiUrl: import.meta.env.PUBLIC_API_URL || (import.meta.env.DEV ? 'http://localhost:8787' : 'https://lightsupkochi-api.iwillmediaofficial.workers.dev'),
} as const;
