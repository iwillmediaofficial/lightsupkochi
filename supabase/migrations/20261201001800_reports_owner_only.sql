-- Lights Up Kochi — 0018: reports are owner-only (as in the plan). 0017 is already corrected for fresh installs.
do $$
begin
  execute replace(replace(pg_get_functiondef('public.report_summary(timestamptz,timestamptz)'::regprocedure),
    'private.is_manager()', 'private.is_owner()'), 'Manager or owner only', 'Owner only');
end $$;
