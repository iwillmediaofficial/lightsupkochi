-- Lights Up Kochi — 0006: hardening
-- Supabase's event-trigger helper does not need to be callable through the API.
revoke execute on function public.rls_auto_enable() from public, anon, authenticated;
-- public.counters intentionally has RLS on and no policies: only SECURITY DEFINER code touches it.
comment on table public.counters is 'Internal sequence counters (booking refs, slip numbers). No API access.';
