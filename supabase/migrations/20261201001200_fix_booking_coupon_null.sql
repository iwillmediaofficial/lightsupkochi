-- Lights Up Kochi — 0012: create_booking treated a missing coupon (JSON null) as present.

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
