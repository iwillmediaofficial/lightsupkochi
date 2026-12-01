-- Lights Up Kochi — 0004: triggers and Phase 1 RPCs (auth, roles, staff, ID verification)

-------------------------------------------------------------------------------
-- Audit trail
-------------------------------------------------------------------------------
create or replace function private.audit()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_row jsonb;
  v_old jsonb;
  v_data jsonb;
begin
  if tg_op = 'DELETE' then
    v_row := to_jsonb(old);
    v_data := v_row;
  elsif tg_op = 'INSERT' then
    v_row := to_jsonb(new);
    v_data := v_row;
  else
    v_row := to_jsonb(new);
    v_old := to_jsonb(old);
    -- store only the fields that changed
    select jsonb_object_agg(k, jsonb_build_object('from', v_old -> k, 'to', v_row -> k))
      into v_data
      from jsonb_object_keys(v_row) k
     where k <> 'updated_at' and (v_old -> k) is distinct from (v_row -> k);
    if v_data is null then
      return new;
    end if;
  end if;

  insert into public.audit_log (actor_id, action, entity, entity_id, data)
  values (auth.uid(), lower(tg_op), tg_table_name, coalesce(v_row ->> 'id', v_row ->> 'key', v_row ->> 'day'), v_data);
  return coalesce(new, old);
end $$;

do $$
declare t text;
begin
  foreach t in array array['profiles','categories','products','kits','kit_items','product_units',
                           'pricing_rules','coupons','settings','holidays','staff_invites','bookings',
                           'charges','deposits']
  loop
    execute format('create trigger audit after insert or update or delete on public.%I for each row execute function private.audit()', t);
  end loop;
end $$;

-------------------------------------------------------------------------------
-- New user → profile (+ apply pending staff invite)
-------------------------------------------------------------------------------
create or replace function private.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_invite public.staff_invites;
begin
  select * into v_invite
    from public.staff_invites i
   where lower(i.email::text) = lower(new.email)
     and i.accepted_at is null and i.revoked_at is null and i.expires_at > now()
   order by i.created_at desc
   limit 1;

  insert into public.profiles (id, email, full_name, phone, role)
  values (
    new.id,
    new.email,
    nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''),
    nullif(trim(new.raw_user_meta_data ->> 'phone'), ''),
    coalesce(v_invite.role, 'customer')
  );

  if v_invite.id is not null then
    update public.staff_invites set accepted_at = now(), accepted_by = new.id where id = v_invite.id;
  end if;
  return new;
end $$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();

-- keep profiles.email in sync if a user changes their login email
create or replace function private.sync_user_email()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.profiles set email = new.email where id = new.id;
  return new;
end $$;

create trigger on_auth_user_email_changed
  after update of email on auth.users
  for each row when (old.email is distinct from new.email)
  execute function private.sync_user_email();

-------------------------------------------------------------------------------
-- Booking reference numbers: LUK-2026-00001
-------------------------------------------------------------------------------
create or replace function private.next_ref(p_name text, p_prefix text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_year int := extract(year from (now() at time zone 'Asia/Kolkata'))::int;
  v_val int;
begin
  insert into public.counters (name, year, value) values (p_name, v_year, 1)
  on conflict (name, year) do update set value = public.counters.value + 1
  returning value into v_val;
  return format('%s-%s-%s', p_prefix, v_year, lpad(v_val::text, 5, '0'));
end $$;

-------------------------------------------------------------------------------
-- Phase 1 RPCs
-------------------------------------------------------------------------------

-- Current user's profile with role (used by the app shell)
create or replace function public.me()
returns table (id uuid, email text, full_name text, phone text, role public.app_role,
               is_active boolean, id_status public.id_status, profile_complete boolean)
language sql stable security definer set search_path = '' as $$
  select p.id, p.email::text, p.full_name, p.phone, p.role, p.is_active, p.id_status,
         (p.full_name is not null and p.phone is not null and p.address_line is not null
          and p.city is not null and p.pincode is not null)
    from public.profiles p
   where p.id = auth.uid()
$$;

-- Owner: invite staff by email. If the account already exists, the role is applied now.
create or replace function public.invite_staff(p_email text, p_role public.app_role)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_email extensions.citext := lower(trim(p_email));
  v_user uuid;
  v_invite uuid;
begin
  if not private.is_owner() then
    raise exception 'Only the owner can invite staff' using errcode = '42501';
  end if;
  if p_role not in ('staff', 'manager', 'owner') then
    raise exception 'Invalid staff role';
  end if;
  if v_email::text !~'^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Invalid email address';
  end if;

  select id into v_user from public.profiles where lower(email::text) = lower(v_email::text);
  if v_user is not null then
    update public.profiles set role = p_role, is_active = true where id = v_user;
    insert into public.staff_invites (email, role, invited_by, accepted_by, accepted_at)
    values (v_email, p_role, auth.uid(), v_user, now()) returning id into v_invite;
    return jsonb_build_object('invite_id', v_invite, 'applied', true);
  end if;

  update public.staff_invites set revoked_at = now()
   where lower(email::text) = lower(v_email::text) and accepted_at is null and revoked_at is null;
  insert into public.staff_invites (email, role, invited_by)
  values (v_email, p_role, auth.uid()) returning id into v_invite;
  return jsonb_build_object('invite_id', v_invite, 'applied', false);
end $$;

create or replace function public.revoke_staff_invite(p_invite uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_owner() then
    raise exception 'Only the owner can revoke invites' using errcode = '42501';
  end if;
  update public.staff_invites set revoked_at = now()
   where id = p_invite and accepted_at is null and revoked_at is null;
end $$;

-- Owner: change a user's role (cannot demote the last active owner)
create or replace function public.set_user_role(p_user uuid, p_role public.app_role)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_owner() then
    raise exception 'Only the owner can change roles' using errcode = '42501';
  end if;
  if p_role <> 'owner' and exists (select 1 from public.profiles where id = p_user and role = 'owner')
     and (select count(*) from public.profiles where role = 'owner' and is_active) <= 1 then
    raise exception 'Cannot remove the last owner';
  end if;
  update public.profiles set role = p_role where id = p_user;
end $$;

-- Owner: activate / deactivate a staff account (takes effect on the next request)
create or replace function public.set_user_active(p_user uuid, p_active boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_owner() then
    raise exception 'Only the owner can deactivate accounts' using errcode = '42501';
  end if;
  if p_user = auth.uid() and not p_active then
    raise exception 'You cannot deactivate your own account';
  end if;
  update public.profiles set is_active = p_active where id = p_user;
end $$;

-- Customer: register an uploaded ID (files already in R2 under kyc/<uid>/…)
create or replace function public.submit_id_document(
  p_doc_type public.id_doc_type, p_last4 text, p_front_key text, p_back_key text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_prefix text := 'kyc/' || auth.uid()::text || '/';
  v_id uuid;
begin
  if v_uid is null then
    raise exception 'Not signed in' using errcode = '42501';
  end if;
  if left(p_front_key, length(v_prefix)) <> v_prefix
     or (p_back_key is not null and left(p_back_key, length(v_prefix)) <> v_prefix) then
    raise exception 'Invalid document key';
  end if;
  if (select id_status from public.profiles where id = v_uid) = 'verified' then
    raise exception 'Your ID is already verified';
  end if;

  insert into public.id_documents (user_id, doc_type, number_last4, front_key, back_key)
  values (v_uid, p_doc_type, nullif(upper(trim(p_last4)), ''), p_front_key, p_back_key)
  returning id into v_id;

  update public.profiles set id_status = 'pending' where id = v_uid;
  return v_id;
end $$;

-- Staff: verify or reject an ID document
create or replace function public.review_id_document(p_doc uuid, p_approve boolean, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid;
begin
  if not private.is_staff() then
    raise exception 'Staff only' using errcode = '42501';
  end if;
  if not p_approve and coalesce(trim(p_reason), '') = '' then
    raise exception 'A reason is required to reject an ID';
  end if;

  update public.id_documents
     set status = case when p_approve then 'verified'::public.id_status else 'rejected'::public.id_status end,
         reviewed_by = auth.uid(), reviewed_at = now(),
         reject_reason = case when p_approve then null else p_reason end
   where id = p_doc and status = 'pending'
  returning user_id into v_user;

  if v_user is null then
    raise exception 'Document not found or already reviewed';
  end if;

  update public.profiles
     set id_status = case when p_approve then 'verified'::public.id_status else 'rejected'::public.id_status end
   where id = v_user;
end $$;

-- Manager: blacklist / un-blacklist a customer
create or replace function public.set_blacklist(p_user uuid, p_blacklisted boolean, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_manager() then
    raise exception 'Manager or owner only' using errcode = '42501';
  end if;
  if p_blacklisted and coalesce(trim(p_reason), '') = '' then
    raise exception 'A reason is required';
  end if;
  update public.profiles
     set is_blacklisted = p_blacklisted,
         blacklist_reason = case when p_blacklisted then p_reason else null end
   where id = p_user and role = 'customer';
end $$;

-- Manager: per-customer discount
create or replace function public.set_customer_discount(p_user uuid, p_pct numeric)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_manager() then
    raise exception 'Manager or owner only' using errcode = '42501';
  end if;
  update public.profiles set customer_discount_pct = p_pct where id = p_user;
end $$;

-- Customer: accept rental terms
create or replace function public.accept_terms()
returns void language sql security definer set search_path = '' as $$
  update public.profiles set terms_accepted_at = now() where id = auth.uid();
$$;

revoke all on function public.me(), public.invite_staff(text, public.app_role),
  public.revoke_staff_invite(uuid), public.set_user_role(uuid, public.app_role),
  public.set_user_active(uuid, boolean),
  public.submit_id_document(public.id_doc_type, text, text, text),
  public.review_id_document(uuid, boolean, text), public.set_blacklist(uuid, boolean, text),
  public.set_customer_discount(uuid, numeric), public.accept_terms() from public, anon;

grant execute on function public.me(), public.invite_staff(text, public.app_role),
  public.revoke_staff_invite(uuid), public.set_user_role(uuid, public.app_role),
  public.set_user_active(uuid, boolean),
  public.submit_id_document(public.id_doc_type, text, text, text),
  public.review_id_document(uuid, boolean, text), public.set_blacklist(uuid, boolean, text),
  public.set_customer_discount(uuid, numeric), public.accept_terms() to authenticated;

revoke all on function private.audit(), private.handle_new_user(), private.sync_user_email(),
  private.next_ref(text, text), private.touch_updated_at() from public, anon, authenticated;
