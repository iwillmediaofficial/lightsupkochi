-- Lights Up Kochi — 0013: Phase 4 operations
-- approve / reject / cancel with unit allocation, walk-in customers and bookings, staff ID capture,
-- pickup (unit swaps, deposit, payment), returns (partial, late fee, damage, deposit refund), rental slips.

-- Quote engine now takes the customer explicitly so staff can quote for walk-in customers.
create or replace function private.quote_for(
  p_items jsonb, p_start timestamptz, p_end timestamptz, p_coupon text, p_customer uuid, p_staff boolean)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := p_customer;
  v_staff boolean := p_staff;
  v_hours int;
  it jsonb;
  r record;
  v_kind text; v_id uuid; v_qty int;
  v_name text; v_slug text; v_day numeric; v_hour numeric; v_dep numeric; v_min int; v_cat uuid;
  v_h int; v_base numeric; v_amt numeric; v_best numeric; v_best_name text; v_stack numeric; v_names text[];
  v_disc numeric;
  v_cust_pct numeric := 0;
  v_lines jsonb := '[]'::jsonb;
  v_out jsonb := '[]'::jsonb;
  v_demand jsonb := '{}'::jsonb;
  v_line jsonb;
  v_free int; v_ok boolean; v_all_ok boolean := true;
  v_sub numeric := 0; v_rules numeric := 0; v_dep_total numeric := 0;
  v_coupon public.coupons; v_cdisc numeric := 0; v_cmsg text; v_after numeric;
begin
  if p_start is null or p_end is null or p_end <= p_start then
    raise exception 'Return time must be after pickup time';
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 or jsonb_array_length(p_items) > 30 then
    raise exception 'Add between 1 and 30 items';
  end if;

  v_hours := private.billable_hours(p_start, p_end);
  if v_uid is not null then
    select coalesce(customer_discount_pct, 0) into v_cust_pct from public.profiles where id = v_uid;
  end if;

  -- 1) price every line and add up demand per product
  for it in select * from jsonb_array_elements(p_items)
  loop
    v_kind := coalesce(it ->> 'type', 'product');
    v_id := (it ->> 'id')::uuid;
    v_qty := greatest(1, least(coalesce((it ->> 'qty')::int, 1), 20));
    v_name := null;

    if v_kind = 'kit' then
      select k.name, k.slug, k.day_rate, private.effective_hourly(k.day_rate, k.hourly_rate), k.deposit,
             coalesce(k.min_hours, private.setting_num('min_booking_hours', 4)::int), k.category_id
        into v_name, v_slug, v_day, v_hour, v_dep, v_min, v_cat
        from public.kits k where k.id = v_id and (k.is_published or v_staff);
      for r in select ki.product_id, ki.qty from public.kit_items ki where ki.kit_id = v_id loop
        v_demand := jsonb_set(v_demand, array[r.product_id::text],
                              to_jsonb(coalesce((v_demand ->> r.product_id::text)::int, 0) + r.qty * v_qty));
      end loop;
    else
      v_kind := 'product';
      select p.name, p.slug, p.day_rate, private.effective_hourly(p.day_rate, p.hourly_rate), p.deposit,
             coalesce(p.min_hours, private.setting_num('min_booking_hours', 4)::int), p.category_id
        into v_name, v_slug, v_day, v_hour, v_dep, v_min, v_cat
        from public.products p where p.id = v_id and (p.is_published or v_staff);
      v_demand := jsonb_set(v_demand, array[v_id::text],
                            to_jsonb(coalesce((v_demand ->> v_id::text)::int, 0) + v_qty));
    end if;

    if v_name is null then
      raise exception 'An item in your booking is no longer available. Please remove it and try again.';
    end if;

    v_h := greatest(v_hours, v_min);
    v_base := private.rental_charge(v_day, v_hour, v_h) * v_qty;

    -- discounts: best single rule (or customer discount) + stackable rules
    v_best := case when v_cust_pct > 0 then round(v_base * v_cust_pct / 100, 2) else 0 end;
    v_best_name := case when v_cust_pct > 0 then 'Customer discount' end;
    v_stack := 0;
    v_names := '{}';
    for r in
      select pr.* from public.pricing_rules pr
       where pr.is_active and pr.min_hours <= v_h
         and (pr.valid_from is null or pr.valid_from <= p_start)
         and (pr.valid_to is null or pr.valid_to >= p_start)
         and (pr.scope = 'all'
              or (pr.scope = 'category' and pr.scope_id = v_cat)
              or (pr.scope = 'product' and v_kind = 'product' and pr.scope_id = v_id)
              or (pr.scope = 'kit' and v_kind = 'kit' and pr.scope_id = v_id)
              or (pr.scope = 'customer' and v_uid is not null and pr.scope_id = v_uid))
       order by pr.priority desc, pr.created_at
    loop
      v_amt := least(v_base, case when r.kind = 'percent' then round(v_base * r.value / 100, 2) else r.value * v_qty end);
      if r.stackable then
        v_stack := v_stack + v_amt;
        v_names := v_names || r.name;
      elsif v_amt > v_best then
        v_best := v_amt;
        v_best_name := r.name;
      end if;
    end loop;
    if v_best_name is not null then v_names := array[v_best_name] || v_names; end if;
    v_disc := least(v_base, v_best + v_stack);

    v_lines := v_lines || jsonb_build_object(
      'type', v_kind, 'id', v_id, 'name', v_name, 'slug', v_slug, 'qty', v_qty,
      'hours', v_h, 'day', v_day, 'hour', v_hour, 'min_hours', v_min,
      'base', v_base, 'discount', v_disc, 'net', v_base - v_disc, 'rules', to_jsonb(v_names),
      'deposit', v_dep * v_qty);
    v_sub := v_sub + v_base;
    v_rules := v_rules + v_disc;
    v_dep_total := v_dep_total + v_dep * v_qty;
  end loop;

  -- 2) availability (whole cart: a kit and a single item may need the same product)
  for v_line in select * from jsonb_array_elements(v_lines)
  loop
    v_ok := true;
    v_free := null;
    if v_line ->> 'type' = 'product' then
      v_free := private.units_free((v_line ->> 'id')::uuid, p_start, p_end);
      v_ok := v_free >= coalesce((v_demand ->> (v_line ->> 'id'))::int, 0);
    else
      for r in select ki.product_id from public.kit_items ki where ki.kit_id = (v_line ->> 'id')::uuid loop
        if private.units_free(r.product_id, p_start, p_end) < coalesce((v_demand ->> r.product_id::text)::int, 0) then
          v_ok := false;
        end if;
      end loop;
    end if;
    v_all_ok := v_all_ok and v_ok;
    v_out := v_out || (v_line || jsonb_build_object('available', v_ok, 'free', v_free));
  end loop;

  -- 3) coupon on the amount after rule discounts
  v_after := v_sub - v_rules;
  if nullif(trim(p_coupon), '') is not null then
    select * into v_coupon from public.coupons c where lower(c.code::text) = lower(trim(p_coupon));
    if v_coupon.id is null or not v_coupon.is_active then
      v_cmsg := 'This coupon code is not valid';
    elsif v_coupon.valid_from is not null and v_coupon.valid_from > now() then
      v_cmsg := 'This coupon is not active yet';
    elsif v_coupon.valid_to is not null and v_coupon.valid_to < now() then
      v_cmsg := 'This coupon has expired';
    elsif v_coupon.max_uses is not null and v_coupon.used_count >= v_coupon.max_uses then
      v_cmsg := 'This coupon has been fully used';
    elsif v_after < v_coupon.min_amount then
      v_cmsg := format('This coupon needs a booking of at least ₹%s', v_coupon.min_amount::int);
    else
      v_cdisc := least(v_after, case when v_coupon.kind = 'percent' then round(v_after * v_coupon.value / 100, 2) else v_coupon.value end);
      v_cmsg := null;
    end if;
  end if;

  return jsonb_build_object(
    'hours', v_hours,
    'start', p_start, 'end', p_end,
    'lines', v_out,
    'subtotal', v_sub,
    'discount', v_rules,
    'coupon', case when nullif(trim(p_coupon), '') is not null then
                jsonb_build_object('code', upper(trim(p_coupon)), 'valid', v_cmsg is null, 'discount', v_cdisc, 'message', v_cmsg) end,
    'total', v_after - v_cdisc,
    'deposit', v_dep_total,
    'available', v_all_ok
  );
end $$;

-- public wrappers: customers quote for themselves; staff quote for any customer (walk-in)
create or replace function public.quote_price(
  p_items jsonb, p_start timestamptz, p_end timestamptz, p_coupon text default null)
returns jsonb language sql stable security definer set search_path = '' as $$
  select private.quote_for(p_items, p_start, p_end, p_coupon, auth.uid(), private.is_staff())
$$;

create or replace function public.staff_quote(
  p_customer uuid, p_items jsonb, p_start timestamptz, p_end timestamptz, p_coupon text default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_staff() then raise exception 'Staff only' using errcode = '42501'; end if;
  return private.quote_for(p_items, p_start, p_end, p_coupon, p_customer, true);
end $$;

-------------------------------------------------------------------------------
-- Walk-in customers: profiles that have no login yet.
-- profiles.id no longer has to be an auth user; deleting a login still deletes its profile.
-------------------------------------------------------------------------------
alter table public.profiles drop constraint profiles_id_fkey;
alter table public.profiles alter column id set default gen_random_uuid();
alter table public.profiles add column is_walkin boolean not null default false;

create or replace function private.delete_profile_on_user_delete()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  delete from public.profiles where id = old.id;
  return old;
end $$;
create trigger on_auth_user_deleted after delete on auth.users
  for each row execute function private.delete_profile_on_user_delete();

-- On sign-up, a walk-in profile with the same email is merged into the new account
create or replace function private.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_invite public.staff_invites;
  v_walkin public.profiles;
begin
  select * into v_invite
    from public.staff_invites i
   where lower(i.email::text) = lower(new.email)
     and i.accepted_at is null and i.revoked_at is null and i.expires_at > now()
   order by i.created_at desc
   limit 1;

  select * into v_walkin from public.profiles p
   where p.is_walkin and p.email is not null and lower(p.email::text) = lower(new.email)
   order by p.created_at limit 1;

  insert into public.profiles (id, email, full_name, phone, role, whatsapp, address_line, city, pincode,
                               id_status, customer_discount_pct, terms_accepted_at)
  values (
    new.id, new.email,
    coalesce(nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''), v_walkin.full_name),
    coalesce(nullif(trim(new.raw_user_meta_data ->> 'phone'), ''), v_walkin.phone),
    coalesce(v_invite.role, 'customer'),
    v_walkin.whatsapp, v_walkin.address_line, v_walkin.city, v_walkin.pincode,
    coalesce(v_walkin.id_status, 'none'), coalesce(v_walkin.customer_discount_pct, 0), v_walkin.terms_accepted_at
  );

  if v_walkin.id is not null then
    update public.bookings set customer_id = new.id where customer_id = v_walkin.id;
    update public.id_documents set user_id = new.id where user_id = v_walkin.id;
    update public.customer_notes set customer_id = new.id where customer_id = v_walkin.id;
    update public.pricing_rules set scope_id = new.id where scope = 'customer' and scope_id = v_walkin.id;
    delete from public.profiles where id = v_walkin.id;
  end if;

  if v_invite.id is not null then
    update public.staff_invites set accepted_at = now(), accepted_by = new.id where id = v_invite.id;
  end if;
  return new;
end $$;

-- Staff: find-or-create a walk-in customer (matched by phone)
create or replace function public.staff_upsert_customer(
  p_name text, p_phone text, p_email text default null, p_address text default null,
  p_city text default null, p_pincode text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_phone text := right(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 10);
  v_id uuid;
begin
  if not private.is_staff() then raise exception 'Staff only' using errcode = '42501'; end if;
  if length(v_phone) <> 10 then raise exception 'Enter a valid 10-digit mobile number'; end if;
  if coalesce(trim(p_name), '') = '' then raise exception 'Enter the customer name'; end if;

  select id into v_id from public.profiles where phone = v_phone and role = 'customer' order by is_walkin, created_at limit 1;
  if v_id is not null then
    update public.profiles set
      full_name = coalesce(full_name, trim(p_name)),
      address_line = coalesce(address_line, nullif(trim(p_address), '')),
      city = coalesce(city, nullif(trim(p_city), '')),
      pincode = coalesce(pincode, nullif(trim(p_pincode), '')),
      email = coalesce(email, nullif(lower(trim(p_email)), '')::extensions.citext)
    where id = v_id;
    return v_id;
  end if;

  insert into public.profiles (full_name, phone, email, address_line, city, pincode, is_walkin)
  values (trim(p_name), v_phone, nullif(lower(trim(p_email)), '')::extensions.citext,
          nullif(trim(p_address), ''), nullif(trim(p_city), ''), nullif(trim(p_pincode), ''), true)
  returning id into v_id;
  return v_id;
end $$;

-- Staff: register an ID photographed at the counter (verified immediately: staff saw the original)
create or replace function public.staff_submit_id(
  p_customer uuid, p_doc_type public.id_doc_type, p_last4 text, p_front_key text, p_back_key text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_prefix text := 'kyc/' || p_customer::text || '/';
  v_id uuid;
begin
  if not private.is_staff() then raise exception 'Staff only' using errcode = '42501'; end if;
  if left(p_front_key, length(v_prefix)) <> v_prefix
     or (p_back_key is not null and left(p_back_key, length(v_prefix)) <> v_prefix) then
    raise exception 'Invalid document key';
  end if;
  insert into public.id_documents (user_id, doc_type, number_last4, front_key, back_key, status, reviewed_by, reviewed_at)
  values (p_customer, p_doc_type, nullif(upper(trim(p_last4)), ''), p_front_key, p_back_key, 'verified', auth.uid(), now())
  returning id into v_id;
  update public.profiles set id_status = 'verified' where id = p_customer;
  return v_id;
end $$;

-------------------------------------------------------------------------------
-- Unit allocation
-------------------------------------------------------------------------------
create or replace function private.allocate_item(p_item uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  it public.booking_items;
  v_buf interval := make_interval(mins => private.setting_num('buffer_minutes', 60)::int);
  v_need int;
  v_got int := 0;
  v_unit uuid;
  v_name text;
begin
  select * into it from public.booking_items where id = p_item;
  if it.product_id is null then return; end if;
  v_need := it.qty - (select count(*) from public.booking_item_units where booking_item_id = p_item and not released);
  if v_need <= 0 then return; end if;

  for v_unit in
    select u.id from public.product_units u
     where u.product_id = it.product_id and u.status = 'available'
       and not exists (select 1 from public.booking_item_units a
                        where a.unit_id = u.id and not a.released
                          and a.period && tstzrange(it.start_at - v_buf, it.due_at + v_buf, '[)'))
       and not exists (select 1 from public.maintenance_blocks m
                        where m.unit_id = u.id and m.period && tstzrange(it.start_at - v_buf, it.due_at + v_buf, '[)'))
     order by u.asset_tag
     limit v_need
     for update
  loop
    insert into public.booking_item_units (booking_item_id, unit_id, period)
    values (p_item, v_unit, tstzrange(it.start_at, it.due_at, '[)'));
    v_got := v_got + 1;
  end loop;

  if v_got < v_need then
    select name into v_name from public.products where id = it.product_id;
    raise exception 'NOT_AVAILABLE: Not enough free units of % for these times', v_name;
  end if;
end $$;

create or replace function private.can_approve()
returns boolean language sql stable security definer set search_path = '' as $$
  select private.is_manager()
      or (private.is_staff() and coalesce((select (value #>> '{}')::boolean from public.settings where key = 'staff_can_approve'), true))
$$;

-------------------------------------------------------------------------------
-- Approve / reject / cancel
-------------------------------------------------------------------------------
create or replace function public.approve_booking(p_booking uuid, p_verify_id boolean default false)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_b public.bookings;
  v_status public.id_status;
  v_doc uuid;
  r record;
begin
  if not private.can_approve() then raise exception 'You are not allowed to approve bookings' using errcode = '42501'; end if;
  select * into v_b from public.bookings where id = p_booking for update;
  if v_b.id is null then raise exception 'Booking not found'; end if;
  if v_b.status <> 'pending' then raise exception 'Only pending bookings can be approved'; end if;

  select id_status into v_status from public.profiles where id = v_b.customer_id;
  if v_status <> 'verified' then
    if not p_verify_id then
      raise exception 'ID_NOT_VERIFIED: Verify the customer''s ID before approving';
    end if;
    select id into v_doc from public.id_documents where user_id = v_b.customer_id and status = 'pending' order by created_at desc limit 1;
    if v_doc is null then raise exception 'ID_NOT_VERIFIED: The customer has no ID to verify'; end if;
    perform public.review_id_document(v_doc, true, null);
  end if;

  for r in select id from public.booking_items where booking_id = p_booking and product_id is not null and status = 'reserved' loop
    perform private.allocate_item(r.id);
  end loop;

  update public.bookings set status = 'approved', decided_by = auth.uid(), decided_at = now(), decision_reason = null where id = p_booking;
  insert into public.booking_events (booking_id, event, created_by) values (p_booking, 'approved', auth.uid());
end $$;

create or replace function public.reject_booking(p_booking uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_b public.bookings;
begin
  if not private.can_approve() then raise exception 'You are not allowed to reject bookings' using errcode = '42501'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Please give a reason (the customer sees it)'; end if;
  select * into v_b from public.bookings where id = p_booking for update;
  if v_b.status <> 'pending' then raise exception 'Only pending bookings can be rejected'; end if;
  update public.bookings set status = 'rejected', decided_by = auth.uid(), decided_at = now(), decision_reason = trim(p_reason) where id = p_booking;
  update public.booking_items set status = 'cancelled' where booking_id = p_booking;
  if v_b.coupon_id is not null then update public.coupons set used_count = greatest(0, used_count - 1) where id = v_b.coupon_id; end if;
  insert into public.booking_events (booking_id, event, data, created_by) values (p_booking, 'rejected', jsonb_build_object('reason', p_reason), auth.uid());
end $$;

create or replace function public.staff_cancel_booking(p_booking uuid, p_reason text, p_no_show boolean default false)
returns void language plpgsql security definer set search_path = '' as $$
declare v_b public.bookings;
begin
  if not private.is_staff() then raise exception 'Staff only' using errcode = '42501'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Please give a reason'; end if;
  select * into v_b from public.bookings where id = p_booking for update;
  if v_b.status not in ('pending', 'approved') then raise exception 'Only pending or confirmed bookings can be cancelled'; end if;
  update public.booking_item_units set released = true
   where booking_item_id in (select id from public.booking_items where booking_id = p_booking);
  update public.booking_items set status = 'cancelled' where booking_id = p_booking;
  update public.bookings set status = case when p_no_show then 'no_show'::public.booking_status else 'cancelled'::public.booking_status end,
         decided_by = auth.uid(), decided_at = now(), decision_reason = trim(p_reason) where id = p_booking;
  if v_b.coupon_id is not null then update public.coupons set used_count = greatest(0, used_count - 1) where id = v_b.coupon_id; end if;
  insert into public.booking_events (booking_id, event, data, created_by)
  values (p_booking, case when p_no_show then 'no_show' else 'cancelled' end, jsonb_build_object('by', 'staff', 'reason', p_reason), auth.uid());
end $$;

-------------------------------------------------------------------------------
-- Walk-in / phone booking created by staff (approved straight away)
-------------------------------------------------------------------------------
create or replace function public.staff_create_booking(
  p_customer uuid, p_items jsonb, p_start timestamptz, p_end timestamptz,
  p_note text default null, p_coupon text default null, p_discount numeric default 0, p_discount_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_q jsonb; v_line jsonb; v_booking uuid; v_ref text; v_item uuid; v_coupon_id uuid; v_cdisc numeric := 0; r record;
  v_p public.profiles;
begin
  if not private.is_staff() then raise exception 'Staff only' using errcode = '42501'; end if;
  select * into v_p from public.profiles where id = p_customer;
  if v_p.id is null then raise exception 'Customer not found'; end if;
  if v_p.is_blacklisted then raise exception 'BLACKLISTED: This customer is blacklisted (%)', coalesce(v_p.blacklist_reason, 'no reason'); end if;
  if coalesce(p_discount, 0) > 0 and not private.is_manager() then raise exception 'Only a manager or owner can give a manual discount'; end if;
  if coalesce(p_discount, 0) > 0 and coalesce(trim(p_discount_reason), '') = '' then raise exception 'Give a reason for the manual discount'; end if;

  v_q := private.quote_for(p_items, p_start, p_end, p_coupon, p_customer, true);
  if not (v_q ->> 'available')::boolean then raise exception 'NOT_AVAILABLE: Some items are not available for these times'; end if;
  if jsonb_typeof(v_q -> 'coupon') = 'object' and not (v_q -> 'coupon' ->> 'valid')::boolean then
    raise exception 'BAD_COUPON: %', v_q -> 'coupon' ->> 'message';
  end if;
  if jsonb_typeof(v_q -> 'coupon') = 'object' then
    select id into v_coupon_id from public.coupons where lower(code::text) = lower(trim(p_coupon));
    v_cdisc := (v_q -> 'coupon' ->> 'discount')::numeric;
    update public.coupons set used_count = used_count + 1 where id = v_coupon_id;
  end if;

  v_ref := private.next_ref('booking', 'LUK');
  insert into public.bookings (ref, customer_id, source, status, pickup_at, return_at, customer_note,
                               subtotal, discount_total, total, deposit_total, coupon_id, created_by)
  values (v_ref, p_customer, 'walk_in', 'pending', p_start, p_end, nullif(trim(p_note), ''),
          (v_q ->> 'subtotal')::numeric, (v_q ->> 'discount')::numeric + v_cdisc + coalesce(p_discount, 0),
          greatest(0, (v_q ->> 'total')::numeric - coalesce(p_discount, 0)),
          (v_q ->> 'deposit')::numeric, v_coupon_id, auth.uid())
  returning id into v_booking;

  for v_line in select * from jsonb_array_elements(v_q -> 'lines') loop
    insert into public.booking_items (booking_id, product_id, kit_id, qty, start_at, due_at, day_rate, hourly_rate, line_total)
    values (v_booking,
            case when v_line ->> 'type' = 'product' then (v_line ->> 'id')::uuid end,
            case when v_line ->> 'type' = 'kit' then (v_line ->> 'id')::uuid end,
            (v_line ->> 'qty')::int, p_start, p_end,
            (v_line ->> 'day')::numeric, (v_line ->> 'hour')::numeric, (v_line ->> 'net')::numeric)
    returning id into v_item;
    if v_line ->> 'type' = 'kit' then
      for r in select ki.product_id, ki.qty from public.kit_items ki where ki.kit_id = (v_line ->> 'id')::uuid loop
        insert into public.booking_items (booking_id, product_id, parent_item_id, qty, start_at, due_at)
        values (v_booking, r.product_id, v_item, r.qty * (v_line ->> 'qty')::int, p_start, p_end);
      end loop;
    end if;
  end loop;

  insert into public.charges (booking_id, type, description, amount, created_by)
  values (v_booking, 'rental', format('Rental, %s billable hours', v_q ->> 'hours'), (v_q ->> 'subtotal')::numeric, auth.uid());
  if (v_q ->> 'discount')::numeric > 0 then
    insert into public.charges (booking_id, type, description, amount, created_by) values (v_booking, 'discount', 'Discounts', -(v_q ->> 'discount')::numeric, auth.uid());
  end if;
  if v_cdisc > 0 then
    insert into public.charges (booking_id, type, description, amount, created_by) values (v_booking, 'discount', 'Coupon ' || (v_q -> 'coupon' ->> 'code'), -v_cdisc, auth.uid());
  end if;
  if coalesce(p_discount, 0) > 0 then
    insert into public.charges (booking_id, type, description, amount, created_by) values (v_booking, 'adjustment', 'Manual discount: ' || trim(p_discount_reason), -p_discount, auth.uid());
  end if;
  insert into public.booking_events (booking_id, event, data, created_by)
  values (v_booking, 'created', jsonb_build_object('source', 'walk_in', 'quote', v_q), auth.uid());

  -- staff saw the customer in person: approve now (allocates units). Requires a verified ID.
  perform public.approve_booking(v_booking, false);
  return jsonb_build_object('id', v_booking, 'ref', v_ref);
end $$;

-------------------------------------------------------------------------------
-- Rental slips (frozen snapshot the printable slip is rendered from)
-------------------------------------------------------------------------------
create or replace function private.slip_snapshot(p_booking uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'shop', (select value from public.settings where key = 'shop'),
    'terms', (select value #>> '{}' from public.settings where key = 'slip_terms'),
    'booking', jsonb_build_object('id', b.id, 'ref', b.ref, 'status', b.status, 'source', b.source,
                 'pickup_at', b.pickup_at, 'return_at', b.return_at, 'created_at', b.created_at,
                 'subtotal', b.subtotal, 'discount_total', b.discount_total, 'total', b.total,
                 'deposit_total', b.deposit_total, 'note', b.customer_note),
    'customer', jsonb_build_object('name', c.full_name, 'phone', c.phone, 'email', c.email,
                 'address', concat_ws(', ', c.address_line, c.city, c.pincode),
                 'id_type', (select d.doc_type from public.id_documents d where d.user_id = c.id and d.status = 'verified' order by d.created_at desc limit 1),
                 'id_last4', (select d.number_last4 from public.id_documents d where d.user_id = c.id and d.status = 'verified' order by d.created_at desc limit 1)),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
               'name', coalesce(k.name, p.name), 'kit', k.id is not null, 'qty', i.qty,
               'start_at', i.start_at, 'due_at', i.due_at, 'returned_at', i.returned_at, 'status', i.status,
               'day_rate', i.day_rate, 'hourly_rate', i.hourly_rate, 'line_total', i.line_total,
               'units', coalesce((select jsonb_agg(jsonb_build_object('tag', u.asset_tag, 'serial', u.serial_no, 'condition', u.condition) order by u.asset_tag)
                                    from public.booking_item_units a join public.product_units u on u.id = a.unit_id
                                   where a.booking_item_id = i.id and not a.released), '[]'::jsonb),
               'components', coalesce((select jsonb_agg(jsonb_build_object('name', cp.name, 'qty', ci.qty,
                                   'units', coalesce((select jsonb_agg(jsonb_build_object('tag', u.asset_tag, 'serial', u.serial_no) order by u.asset_tag)
                                                        from public.booking_item_units a join public.product_units u on u.id = a.unit_id
                                                       where a.booking_item_id = ci.id and not a.released), '[]'::jsonb)) order by cp.name)
                                    from public.booking_items ci join public.products cp on cp.id = ci.product_id
                                   where ci.parent_item_id = i.id), '[]'::jsonb)
             ) order by i.created_at)
        from public.booking_items i
        left join public.products p on p.id = i.product_id
        left join public.kits k on k.id = i.kit_id
       where i.booking_id = b.id and i.parent_item_id is null and i.status <> 'cancelled'), '[]'::jsonb),
    'charges', coalesce((select jsonb_agg(jsonb_build_object('type', ch.type, 'description', ch.description, 'amount', ch.amount,
                          'waived', ch.waived, 'waive_reason', ch.waive_reason) order by ch.created_at)
                         from public.charges ch where ch.booking_id = b.id), '[]'::jsonb),
    'deposits', coalesce((select jsonb_agg(jsonb_build_object('amount', d.amount, 'mode', d.mode, 'collected_at', d.collected_at,
                          'deduction_amount', d.deduction_amount, 'deduction_reason', d.deduction_reason,
                          'refunded_amount', d.refunded_amount, 'refunded_at', d.refunded_at) order by d.collected_at)
                         from public.deposits d where d.booking_id = b.id), '[]'::jsonb),
    'payments', coalesce((select jsonb_agg(jsonb_build_object('amount', op.amount, 'mode', op.mode, 'reference', op.reference, 'received_at', op.received_at) order by op.received_at)
                         from public.offline_payments op where op.booking_id = b.id), '[]'::jsonb),
    'staff', (select full_name from public.profiles where id = auth.uid()),
    'generated_at', now()
  )
  from public.bookings b join public.profiles c on c.id = b.customer_id
  where b.id = p_booking
$$;

create or replace function public.create_slip(p_booking uuid, p_kind public.slip_kind)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_ver int;
begin
  if not private.is_staff() then raise exception 'Staff only' using errcode = '42501'; end if;
  select coalesce(max(version), 0) + 1 into v_ver from public.rental_slips where booking_id = p_booking and kind = p_kind;
  insert into public.rental_slips (booking_id, kind, version, snapshot, created_by)
  values (p_booking, p_kind, v_ver, private.slip_snapshot(p_booking), auth.uid())
  returning id into v_id;
  return v_id;
end $$;

-------------------------------------------------------------------------------
-- Pickup
-- p_swaps: [{item_unit_id, unit_id}] to hand over a different unit than auto-assigned
-------------------------------------------------------------------------------
create or replace function public.mark_pickup(
  p_booking uuid, p_swaps jsonb default '[]'::jsonb,
  p_deposit numeric default 0, p_deposit_mode public.payment_mode default 'cash',
  p_paid numeric default 0, p_paid_mode public.payment_mode default 'cash', p_note text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_b public.bookings; s jsonb; v_old public.booking_item_units; v_prod uuid; v_new_prod uuid; v_status public.unit_status; r record;
begin
  if not private.is_staff() then raise exception 'Staff only' using errcode = '42501'; end if;
  select * into v_b from public.bookings where id = p_booking for update;
  if v_b.status <> 'approved' then raise exception 'Only confirmed bookings can be picked up'; end if;

  for s in select * from jsonb_array_elements(coalesce(p_swaps, '[]'::jsonb)) loop
    select * into v_old from public.booking_item_units where id = (s ->> 'item_unit_id')::uuid;
    select i.product_id into v_prod from public.booking_items i where i.id = v_old.booking_item_id and i.booking_id = p_booking;
    select product_id, status into v_new_prod, v_status from public.product_units where id = (s ->> 'unit_id')::uuid;
    if v_prod is null or v_new_prod is distinct from v_prod then raise exception 'That unit is a different product'; end if;
    if v_status <> 'available' then raise exception 'That unit is not available (status %)', v_status; end if;
    update public.booking_item_units set unit_id = (s ->> 'unit_id')::uuid where id = v_old.id;
  end loop;

  -- every product line must have its units
  for r in select id, qty from public.booking_items where booking_id = p_booking and product_id is not null and status = 'reserved' loop
    if (select count(*) from public.booking_item_units where booking_item_id = r.id and not released) < r.qty then
      perform private.allocate_item(r.id);
    end if;
  end loop;

  update public.booking_items set status = 'out' where booking_id = p_booking and status = 'reserved';
  update public.bookings set status = 'active' where id = p_booking;

  insert into public.unit_history (unit_id, booking_id, event, condition, created_by)
  select a.unit_id, p_booking, 'picked up', u.condition, auth.uid()
    from public.booking_item_units a join public.booking_items i on i.id = a.booking_item_id
    join public.product_units u on u.id = a.unit_id
   where i.booking_id = p_booking and not a.released;

  if coalesce(p_deposit, 0) > 0 then
    insert into public.deposits (booking_id, amount, mode, collected_by) values (p_booking, p_deposit, p_deposit_mode, auth.uid());
  end if;
  if coalesce(p_paid, 0) > 0 then
    insert into public.offline_payments (booking_id, amount, mode, notes, received_by) values (p_booking, p_paid, p_paid_mode, 'At pickup', auth.uid());
  end if;
  insert into public.booking_events (booking_id, event, data, created_by)
  values (p_booking, 'picked_up', jsonb_build_object('note', p_note, 'deposit', p_deposit, 'paid', p_paid), auth.uid());

  return public.create_slip(p_booking, 'pickup');
end $$;

-------------------------------------------------------------------------------
-- Late fee for one top-level item returned at p_at (same hourly rule as rent)
-------------------------------------------------------------------------------
create or replace function private.late_fee(p_item uuid, p_at timestamptz)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  it public.booking_items;
  v_grace interval := make_interval(mins => private.setting_num('late_grace_minutes', 0)::int);
  v_hours int;
begin
  select * into it from public.booking_items where id = p_item;
  if p_at <= it.due_at + v_grace then
    return jsonb_build_object('hours', 0, 'amount', 0);
  end if;
  v_hours := private.billable_hours(it.due_at, p_at);
  return jsonb_build_object('hours', v_hours,
    'amount', private.rental_charge(it.day_rate, it.hourly_rate, v_hours) * it.qty + private.setting_num('late_penalty_fixed', 0));
end $$;

-- Staff preview of what a return would cost right now
create or replace function public.return_preview(p_booking uuid, p_at timestamptz default now())
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_staff() then raise exception 'Staff only' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('item', i.id, 'late', private.late_fee(i.id, p_at)))
                     from public.booking_items i
                    where i.booking_id = p_booking and i.parent_item_id is null and i.status = 'out'), '[]'::jsonb);
end $$;

-------------------------------------------------------------------------------
-- Return (whole booking or some items)
-- p_items: [{item, condition, notes, damage}]  (top-level items; kit contents follow the kit)
-------------------------------------------------------------------------------
create or replace function public.mark_return(
  p_booking uuid, p_items jsonb, p_at timestamptz default now(),
  p_waive_late boolean default false, p_waive_reason text default null,
  p_refund numeric default null, p_refund_mode public.payment_mode default 'cash',
  p_deduction numeric default 0, p_deduction_reason text default null,
  p_paid numeric default 0, p_paid_mode public.payment_mode default 'cash')
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_b public.bookings; x jsonb; it public.booking_items; v_late jsonb; v_cond public.unit_condition; v_ids uuid[];
  v_dep public.deposits; v_name text;
begin
  if not private.is_staff() then raise exception 'Staff only' using errcode = '42501'; end if;
  if p_waive_late and not private.is_manager() then raise exception 'Only a manager or owner can waive late fees'; end if;
  if p_waive_late and coalesce(trim(p_waive_reason), '') = '' then raise exception 'Give a reason for waiving the late fee'; end if;
  if coalesce(p_deduction, 0) > 0 and coalesce(trim(p_deduction_reason), '') = '' then raise exception 'Give a reason for the deposit deduction'; end if;
  select * into v_b from public.bookings where id = p_booking for update;
  if v_b.status <> 'active' then raise exception 'Only bookings that are out can be returned'; end if;
  if p_at > now() + interval '5 minutes' then raise exception 'Return time cannot be in the future'; end if;

  for x in select * from jsonb_array_elements(p_items) loop
    select * into it from public.booking_items where id = (x ->> 'item')::uuid and booking_id = p_booking and parent_item_id is null;
    if it.id is null or it.status <> 'out' then raise exception 'Item is not out'; end if;
    v_cond := coalesce(nullif(x ->> 'condition', ''), 'good')::public.unit_condition;
    v_ids := array(select id from public.booking_items where id = it.id or parent_item_id = it.id);
    select coalesce(k.name, p.name) into v_name from public.booking_items i left join public.kits k on k.id = i.kit_id left join public.products p on p.id = i.product_id where i.id = it.id;

    -- free the units from the return time onwards; record condition
    update public.booking_item_units set period = tstzrange(lower(period), greatest(lower(period) + interval '1 minute', p_at), '[)')
     where booking_item_id = any(v_ids) and not released;
    update public.product_units u set condition = v_cond
      from public.booking_item_units a where a.unit_id = u.id and a.booking_item_id = any(v_ids) and not a.released;
    insert into public.unit_history (unit_id, booking_id, event, condition, notes, created_by)
    select a.unit_id, p_booking, 'returned', v_cond, nullif(x ->> 'notes', ''), auth.uid()
      from public.booking_item_units a where a.booking_item_id = any(v_ids) and not a.released;
    update public.booking_items set status = 'returned', returned_at = p_at where id = any(v_ids);

    v_late := private.late_fee(it.id, p_at);
    if (v_late ->> 'amount')::numeric > 0 then
      insert into public.charges (booking_id, booking_item_id, type, description, amount, waived, waive_reason, created_by)
      values (p_booking, it.id, 'late', format('Late return: %s (%s h)', v_name, v_late ->> 'hours'), (v_late ->> 'amount')::numeric,
              p_waive_late, case when p_waive_late then trim(p_waive_reason) end, auth.uid());
    end if;
    if coalesce((x ->> 'damage')::numeric, 0) > 0 then
      insert into public.charges (booking_id, booking_item_id, type, description, amount, created_by)
      values (p_booking, it.id, 'damage', format('Damage: %s. %s', v_name, coalesce(x ->> 'notes', '')), (x ->> 'damage')::numeric, auth.uid());
    end if;
  end loop;

  if p_refund is not null or coalesce(p_deduction, 0) > 0 then
    select * into v_dep from public.deposits where booking_id = p_booking and refunded_at is null order by collected_at desc limit 1;
    if v_dep.id is not null then
      update public.deposits set refunded_amount = coalesce(p_refund, greatest(0, amount - coalesce(p_deduction, 0))),
             refund_mode = p_refund_mode, deduction_amount = coalesce(p_deduction, 0),
             deduction_reason = nullif(trim(p_deduction_reason), ''), refunded_by = auth.uid(), refunded_at = now()
       where id = v_dep.id;
    end if;
  end if;
  if coalesce(p_paid, 0) > 0 then
    insert into public.offline_payments (booking_id, amount, mode, notes, received_by) values (p_booking, p_paid, p_paid_mode, 'At return', auth.uid());
  end if;

  if not exists (select 1 from public.booking_items where booking_id = p_booking and status in ('reserved', 'out')) then
    update public.bookings set status = 'completed' where id = p_booking;
  end if;
  insert into public.booking_events (booking_id, event, data, created_by)
  values (p_booking, 'returned', jsonb_build_object('items', p_items, 'at', p_at, 'waived', p_waive_late), auth.uid());

  return public.create_slip(p_booking, 'return');
end $$;

-- Manager: waive (or un-waive) an existing charge
create or replace function public.waive_charge(p_charge uuid, p_waive boolean, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_manager() then raise exception 'Only a manager or owner can waive charges' using errcode = '42501'; end if;
  if p_waive and coalesce(trim(p_reason), '') = '' then raise exception 'Give a reason'; end if;
  update public.charges set waived = p_waive, waive_reason = case when p_waive then trim(p_reason) end where id = p_charge;
end $$;

-- Staff: record a payment received any time
create or replace function public.record_payment(p_booking uuid, p_amount numeric, p_mode public.payment_mode, p_reference text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_staff() then raise exception 'Staff only' using errcode = '42501'; end if;
  insert into public.offline_payments (booking_id, amount, mode, reference, received_by) values (p_booking, p_amount, p_mode, nullif(trim(p_reference), ''), auth.uid());
  insert into public.booking_events (booking_id, event, data, created_by) values (p_booking, 'payment', jsonb_build_object('amount', p_amount, 'mode', p_mode), auth.uid());
end $$;

-------------------------------------------------------------------------------
-- Staff: customer notes need created_by = caller (policy) — helper for the UI
-------------------------------------------------------------------------------
create or replace function public.add_customer_note(p_customer uuid, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_staff() then raise exception 'Staff only' using errcode = '42501'; end if;
  insert into public.customer_notes (customer_id, note, created_by) values (p_customer, trim(p_note), auth.uid());
end $$;

-------------------------------------------------------------------------------
-- Grants
-------------------------------------------------------------------------------
revoke all on function private.quote_for(jsonb, timestamptz, timestamptz, text, uuid, boolean), private.allocate_item(uuid),
  private.can_approve(), private.slip_snapshot(uuid), private.late_fee(uuid, timestamptz),
  private.delete_profile_on_user_delete() from public, anon, authenticated;

revoke all on function public.quote_price(jsonb, timestamptz, timestamptz, text) from public;
grant execute on function public.quote_price(jsonb, timestamptz, timestamptz, text) to anon, authenticated;

do $$
declare f text;
begin
  foreach f in array array[
    'public.staff_quote(uuid, jsonb, timestamptz, timestamptz, text)',
    'public.staff_upsert_customer(text, text, text, text, text, text)',
    'public.staff_submit_id(uuid, public.id_doc_type, text, text, text)',
    'public.approve_booking(uuid, boolean)',
    'public.reject_booking(uuid, text)',
    'public.staff_cancel_booking(uuid, text, boolean)',
    'public.staff_create_booking(uuid, jsonb, timestamptz, timestamptz, text, text, numeric, text)',
    'public.create_slip(uuid, public.slip_kind)',
    'public.mark_pickup(uuid, jsonb, numeric, public.payment_mode, numeric, public.payment_mode, text)',
    'public.return_preview(uuid, timestamptz)',
    'public.mark_return(uuid, jsonb, timestamptz, boolean, text, numeric, public.payment_mode, numeric, text, numeric, public.payment_mode)',
    'public.waive_charge(uuid, boolean, text)',
    'public.record_payment(uuid, numeric, public.payment_mode, text)',
    'public.add_customer_note(uuid, text)']
  loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
