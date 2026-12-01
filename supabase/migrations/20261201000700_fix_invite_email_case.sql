-- Lights Up Kochi — 0007: invite email matching must be case-insensitive.
-- With search_path = '' the citext "=" operator is not resolved, so compare lower(text) explicitly.
-- (Function bodies are also corrected in 0004 for fresh installs.)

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
