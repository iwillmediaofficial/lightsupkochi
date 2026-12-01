-- Lights Up Kochi — 0019: ID document retention (privacy / DPDP)
-- Owner sees IDs of customers inactive longer than `id_retention_months`, deletes the files from
-- the private R2 bucket (through the API worker), then removes the records here.

create or replace function public.id_retention_candidates()
returns table (doc_id uuid, user_id uuid, full_name text, phone text, last_activity timestamptz, front_key text, back_key text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_owner() then raise exception 'Owner only' using errcode = '42501'; end if;
  return query
  select d.id, p.id, p.full_name, p.phone,
         greatest(p.created_at, coalesce((select max(greatest(b.return_at, b.updated_at)) from public.bookings b where b.customer_id = p.id), p.created_at)) as last_activity,
         d.front_key, d.back_key
    from public.id_documents d join public.profiles p on p.id = d.user_id
   where p.role = 'customer'
     and not exists (select 1 from public.bookings b where b.customer_id = p.id and b.status in ('pending', 'approved', 'active'))
     and greatest(p.created_at, coalesce((select max(greatest(b.return_at, b.updated_at)) from public.bookings b where b.customer_id = p.id), p.created_at))
         < now() - make_interval(months => private.setting_num('id_retention_months', 24)::int)
   order by 5;
end $$;

-- Remove ID records after their files were deleted (also used for "delete my data" requests)
create or replace function public.purge_id_documents(p_docs uuid[])
returns int language plpgsql security definer set search_path = '' as $$
declare v_n int; v_users uuid[];
begin
  if not private.is_owner() then raise exception 'Owner only' using errcode = '42501'; end if;
  select array_agg(distinct user_id) into v_users from public.id_documents where id = any(p_docs);
  delete from public.id_documents where id = any(p_docs);
  get diagnostics v_n = row_count;
  update public.profiles p set id_status = 'none'
   where p.id = any(coalesce(v_users, '{}')) and not exists (select 1 from public.id_documents d where d.user_id = p.id);
  insert into public.audit_log (actor_id, action, entity, entity_id, data)
  values (auth.uid(), 'purge', 'id_documents', null, jsonb_build_object('documents', v_n, 'customers', coalesce(array_length(v_users, 1), 0)));
  return v_n;
end $$;

revoke all on function public.id_retention_candidates(), public.purge_id_documents(uuid[]) from public, anon;
grant execute on function public.id_retention_candidates(), public.purge_id_documents(uuid[]) to authenticated;
