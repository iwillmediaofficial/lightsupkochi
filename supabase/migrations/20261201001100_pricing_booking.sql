-- Lights Up Kochi — 0011: Phase 3 pricing engine, availability, online booking
--
-- Pricing rule (shared by bookings, extensions and late fees):
--   billable hours = started hours (setting hour_rounding_minutes), at least the item's minimum
--   charge = full 24 h blocks × day rate + leftover hours × hourly rate (leftover capped at one day rate)
-- Discounts: the best non-stackable rule (or customer discount) + all stackable rules, then a coupon.
-- Availability: a unit is free if it is 'available', not allocated to an approved booking and not in
-- maintenance during the window (+ buffer). Units are allocated at approval (Phase 4).

-------------------------------------------------------------------------------
-- Pricing helpers
-------------------------------------------------------------------------------
create or replace function private.billable_hours(p_start timestamptz, p_end timestamptz)
returns int language sql stable security definer set search_path = '' as $$
  with m as (
    select ceil(extract(epoch from (p_end - p_start)) / 60)::int as mins,
           private.setting_num('hour_rounding_minutes', 0)::int as r
  )
  select greatest(0, (mins / 60) + case when mins % 60 > r then 1 else 0 end) from m
$$;

create or replace function private.rental_charge(p_day numeric, p_hour numeric, p_hours int)
returns numeric language sql stable security definer set search_path = '' as $$
  select (p_hours / 24) * p_day +
         case when (select (s.value #>> '{}')::boolean from public.settings s where s.key = 'cap_extra_hours_at_day_rate') is false
              then (p_hours % 24) * p_hour
              else least((p_hours % 24) * p_hour, p_day) end
$$;

create or replace function private.units_free(p_product uuid, p_start timestamptz, p_end timestamptz)
returns int language sql stable security definer set search_path = '' as $$
  with w as (
    select tstzrange(p_start - make_interval(mins => private.setting_num('buffer_minutes', 60)::int),
                     p_end + make_interval(mins => private.setting_num('buffer_minutes', 60)::int), '[)') as r
  )
  select count(*)::int
    from public.product_units u, w
   where u.product_id = p_product
     and u.status = 'available'
     and not exists (select 1 from public.booking_item_units a where a.unit_id = u.id and not a.released and a.period && w.r)
     and not exists (select 1 from public.maintenance_blocks m where m.unit_id = u.id and m.period && w.r)
$$;

-------------------------------------------------------------------------------
-- Public: quote a cart (also used to show availability in the cart)
-- p_items: [{type:'product'|'kit', id, qty}]
-------------------------------------------------------------------------------
create or replace function public.quote_price(
  p_items jsonb, p_start timestamptz, p_end timestamptz, p_coupon text default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_staff boolean := private.is_staff();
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

-------------------------------------------------------------------------------
-- Customer: create an online booking (status pending; staff approve in admin)
-------------------------------------------------------------------------------
create or replace function public.create_booking(
  p_items jsonb, p_start timestamptz, p_end timestamptz, p_note text default null, p_coupon text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_p public.profiles;
  v_q jsonb;
  v_line jsonb;
  v_booking uuid;
  v_ref text;
  v_item uuid;
  v_coupon_id uuid;
  v_cdisc numeric := 0;
  r record;
begin
  if v_uid is null then
    raise exception 'LOGIN_REQUIRED: Please log in to book' using errcode = '42501';
  end if;
  select * into v_p from public.profiles where id = v_uid;
  if not v_p.is_active or v_p.is_blacklisted then
    raise exception 'ACCOUNT_BLOCKED: Your account cannot place bookings. Please contact the shop.';
  end if;
  if v_p.full_name is null or v_p.phone is null or v_p.address_line is null or v_p.city is null or v_p.pincode is null then
    raise exception 'PROFILE_INCOMPLETE: Please complete your contact details';
  end if;
  if v_p.id_status not in ('pending', 'verified') then
    raise exception 'ID_REQUIRED: Please upload one government ID';
  end if;
  if v_p.terms_accepted_at is null then
    raise exception 'TERMS_REQUIRED: Please accept the rental terms';
  end if;
  if (select count(*) from public.bookings where customer_id = v_uid and status = 'pending')
     >= private.setting_num('max_pending_bookings', 3) then
    raise exception 'TOO_MANY_PENDING: You already have bookings waiting for approval. Please wait for them to be confirmed.';
  end if;
  if p_start < now() - interval '15 minutes' then
    raise exception 'BAD_TIME: Pickup time is in the past';
  end if;
  if p_start > now() + interval '180 days' then
    raise exception 'BAD_TIME: Bookings can be made up to 6 months ahead';
  end if;

  v_q := public.quote_price(p_items, p_start, p_end, p_coupon);
  if not (v_q ->> 'available')::boolean then
    raise exception 'NOT_AVAILABLE: Some items are not available for these times';
  end if;
  -- note: a missing coupon is JSON null, not SQL NULL, so test the JSON type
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
  values (v_ref, v_uid, 'online', 'pending', p_start, p_end, nullif(trim(p_note), ''),
          (v_q ->> 'subtotal')::numeric, (v_q ->> 'discount')::numeric + v_cdisc, (v_q ->> 'total')::numeric,
          (v_q ->> 'deposit')::numeric, v_coupon_id, v_uid)
  returning id into v_booking;

  for v_line in select * from jsonb_array_elements(v_q -> 'lines')
  loop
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
  values (v_booking, 'rental', format('Rental, %s billable hours', v_q ->> 'hours'), (v_q ->> 'subtotal')::numeric, v_uid);
  if (v_q ->> 'discount')::numeric > 0 then
    insert into public.charges (booking_id, type, description, amount, created_by)
    values (v_booking, 'discount', 'Discounts', -(v_q ->> 'discount')::numeric, v_uid);
  end if;
  if v_cdisc > 0 then
    insert into public.charges (booking_id, type, description, amount, created_by)
    values (v_booking, 'discount', 'Coupon ' || (v_q -> 'coupon' ->> 'code'), -v_cdisc, v_uid);
  end if;

  insert into public.booking_events (booking_id, event, data, created_by)
  values (v_booking, 'created', jsonb_build_object('source', 'online', 'quote', v_q), v_uid);

  return jsonb_build_object('id', v_booking, 'ref', v_ref, 'total', v_q -> 'total');
end $$;

-- Customer: cancel own booking while it is still pending
create or replace function public.cancel_my_booking(p_booking uuid, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_b public.bookings;
begin
  select * into v_b from public.bookings where id = p_booking and customer_id = auth.uid() for update;
  if v_b.id is null then
    raise exception 'Booking not found';
  end if;
  if v_b.status <> 'pending' then
    raise exception 'Only bookings waiting for approval can be cancelled online. Please call the shop.';
  end if;
  update public.bookings set status = 'cancelled', decision_reason = coalesce(nullif(trim(p_reason), ''), 'Cancelled by customer')
   where id = p_booking;
  update public.booking_items set status = 'cancelled' where booking_id = p_booking;
  if v_b.coupon_id is not null then
    update public.coupons set used_count = greatest(0, used_count - 1) where id = v_b.coupon_id;
  end if;
  insert into public.booking_events (booking_id, event, data, created_by)
  values (p_booking, 'cancelled', jsonb_build_object('by', 'customer', 'reason', p_reason), auth.uid());
end $$;

-------------------------------------------------------------------------------
-- Grants
-------------------------------------------------------------------------------
revoke all on function private.billable_hours(timestamptz, timestamptz), private.rental_charge(numeric, numeric, int),
  private.units_free(uuid, timestamptz, timestamptz) from public;
grant execute on function private.billable_hours(timestamptz, timestamptz), private.rental_charge(numeric, numeric, int),
  private.units_free(uuid, timestamptz, timestamptz) to anon, authenticated;

revoke all on function public.quote_price(jsonb, timestamptz, timestamptz, text) from public;
grant execute on function public.quote_price(jsonb, timestamptz, timestamptz, text) to anon, authenticated;

revoke all on function public.create_booking(jsonb, timestamptz, timestamptz, text, text),
  public.cancel_my_booking(uuid, text) from public, anon;
grant execute on function public.create_booking(jsonb, timestamptz, timestamptz, text, text),
  public.cancel_my_booking(uuid, text) to authenticated;
