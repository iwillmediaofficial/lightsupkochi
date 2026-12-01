-- Lights Up Kochi — 0008: ID document viewing goes through the API Worker, which calls this
-- with the viewer's own token. Staff-only, and every view is written to the audit log.
create or replace function public.authorize_id_view(p_key text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  v_doc uuid;
begin
  if not private.is_staff() then
    return false;
  end if;
  select id into v_doc from public.id_documents where front_key = p_key or back_key = p_key;
  if v_doc is null then
    return false;
  end if;
  insert into public.audit_log (actor_id, action, entity, entity_id, data)
  values (auth.uid(), 'view', 'id_documents', v_doc::text, jsonb_build_object('key', p_key));
  return true;
end $$;

revoke all on function public.authorize_id_view(text) from public, anon;
grant execute on function public.authorize_id_view(text) to authenticated;
