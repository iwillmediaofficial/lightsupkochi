-- Lights Up Kochi — 0014: per-item booking extensions (customer requests, staff confirm)
--
-- Extra cost = price for the new full duration − price for the current duration (same hourly rule).
-- Availability: the units already assigned must stay free until the new time (+ buffer).

-- latest time an item's assigned units are free until (null = no later booking / maintenance)
create or replace function private.item_free_until(p_item uuid)
returns timestamptz language sql stable security definer set search_path = '' as $$
  with ids as (select id from public.booking_items where id = p_item or parent_item_id = p_item),
  mine as (select a.unit_id, upper(a.period) as till from public.booking_item_units a where a.booking_item_id in (select id from ids) and not a.released),
  nxt as (
    select min(lower(o.period)) as t from public.booking_item_units o join mine m on m.unit_id = o.unit_id
     where not o.released and o.booking_item_id not in (select id from ids) and lower(o.period) >= m.till
    union all
    select min(lower(mb.period)) from public.maintenance_blocks mb join mine m on m.unit_id = mb.unit_id where lower(mb.period) >= m.till
  )
  select min(t) - make_interval(mins => private.setting_num('buffer_minutes', 60)::int) from nxt
$$;

create or replace function private.extension_line(p_item uuid, p_until timestamptz)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  it public.booking_items;
  v_name text;
  v_old int; v_new int; v_extra numeric; v_max timestamptz;
begin
  select * into it from public.booking_items where id = p_item;
  select coalesce(k.name, p.name) into v_name from public.booking_items i
    left join public.kits k on k.id = i.kit_id left join public.products p on p.id = i.product_id where i.id = p_item;
  v_old := private.billable_hours(it.start_at, it.due_at);
  v_new := private.billable_hours(it.start_at, p_until);
  v_extra := greatest(0, (private.rental_charge(it.day_rate, it.hourly_rate, v_new) - private.rental_charge(it.day_rate, it.hourly_rate, v_old)) * it.qty);
  v_max := private.item_free_until(p_item);
  return jsonb_build_object('item', it.id, 'name', v_name, 'qty', it.qty, 'current_due', it.due_at, 'until', p_until,
    'hours_added', greatest(0, v_new - v_old), 'extra', v_extra, 'max_until', v_max,
    'available', p_until > it.due_at and (v_max is null or p_until <= v_max));
end $$;

create or replace function private.can_see_booking(p_booking uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.is_staff() or exists (select 1 from public.bookings where id = p_booking and customer_id = auth.uid())
$$;

-- Price + availability preview. p_items: [{item, until}]
create or replace function public.extension_quote(p_booking uuid, p_items jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare x jsonb; v_lines jsonb := '[]'::jsonb; v_line jsonb; v_total numeric := 0; v_ok boolean := true;
begin
  if not private.can_see_booking(p_booking) then raise exception 'Booking not found'; end if;
  for x in select * from jsonb_array_elements(p_items) loop
    if not exists (select 1 from public.booking_items where id = (x ->> 'item')::uuid and booking_id = p_booking and parent_item_id is null) then
      raise exception 'Item not in this booking';
    end if;
    v_line := private.extension_line((x ->> 'item')::uuid, (x ->> 'until')::timestamptz);
    v_lines := v_lines || v_line;
    v_total := v_total + (v_line ->> 'extra')::numeric;
    v_ok := v_ok and (v_line ->> 'available')::boolean;
  end loop;
  return jsonb_build_object('lines', v_lines, 'extra', v_total, 'available', v_ok);
end $$;

-- Customer: request an extension for some or all items
create or replace function public.request_extension(p_booking uuid, p_items jsonb, p_note text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_b public.bookings; v_q jsonb; v_line jsonb; v_req uuid;
  v_cut interval := make_interval(mins => private.setting_num('extension_cutoff_minutes', 120)::int);
  v_staff boolean := private.is_staff();
begin
  select * into v_b from public.bookings where id = p_booking for update;
  if v_b.id is null or (v_b.customer_id <> auth.uid() and not v_staff) then raise exception 'Booking not found'; end if;
  if v_b.status not in ('approved', 'active') then raise exception 'Only confirmed or active bookings can be extended'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'Choose at least one item'; end if;
  if exists (select 1 from public.extension_requests where booking_id = p_booking and status = 'pending') then
    raise exception 'There is already an extension request waiting for approval';
  end if;

  v_q := public.extension_quote(p_booking, p_items);
  for v_line in select * from jsonb_array_elements(v_q -> 'lines') loop
    if not v_staff and now() > (v_line ->> 'current_due')::timestamptz - v_cut then
      raise exception 'TOO_LATE: Extensions must be requested at least % minutes before the return time. Please call the shop.', private.setting_num('extension_cutoff_minutes', 120);
    end if;
    if (v_line ->> 'until')::timestamptz <= (v_line ->> 'current_due')::timestamptz then
      raise exception 'The new return time must be later than the current one';
    end if;
    if not (v_line ->> 'available')::boolean then
      raise exception 'NOT_AVAILABLE: % is booked by someone else from %', v_line ->> 'name',
        to_char(((v_line ->> 'max_until')::timestamptz) at time zone 'Asia/Kolkata', 'DD Mon HH12:MI AM');
    end if;
  end loop;

  insert into public.extension_requests (booking_id, requested_by, customer_note, extra_amount)
  values (p_booking, auth.uid(), nullif(trim(p_note), ''), (v_q ->> 'extra')::numeric)
  returning id into v_req;
  insert into public.extension_items (request_id, booking_item_id, current_due_at, requested_due_at)
  select v_req, (l ->> 'item')::uuid, (l ->> 'current_due')::timestamptz, (l ->> 'until')::timestamptz
    from jsonb_array_elements(v_q -> 'lines') l;
  insert into public.booking_events (booking_id, event, data, created_by)
  values (p_booking, 'extension_requested', jsonb_build_object('request', v_req, 'extra', v_q -> 'extra'), auth.uid());
  return v_req;
end $$;

create or replace function public.cancel_extension(p_request uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_r public.extension_requests;
begin
  select * into v_r from public.extension_requests where id = p_request for update;
  if v_r.id is null or not private.can_see_booking(v_r.booking_id) then raise exception 'Request not found'; end if;
  if v_r.status <> 'pending' then raise exception 'This request was already decided'; end if;
  update public.extension_requests set status = 'cancelled', decided_at = now() where id = p_request;
end $$;

-- apply one approved item: move due time, extend unit periods, add the charge
create or replace function private.apply_extension_item(p_booking uuid, p_item uuid, p_until timestamptz)
returns numeric language plpgsql security definer set search_path = '' as $$
declare v_line jsonb; v_ids uuid[];
begin
  v_line := private.extension_line(p_item, p_until);
  if not (v_line ->> 'available')::boolean then
    raise exception 'NOT_AVAILABLE: % is not free until then (free until %)', v_line ->> 'name',
      coalesce(to_char(((v_line ->> 'max_until')::timestamptz) at time zone 'Asia/Kolkata', 'DD Mon HH12:MI AM'), 'n/a');
  end if;
  v_ids := array(select id from public.booking_items where id = p_item or parent_item_id = p_item);
  update public.booking_item_units set period = tstzrange(lower(period), p_until, '[)')
   where booking_item_id = any(v_ids) and not released;
  update public.booking_items set due_at = p_until where id = any(v_ids);
  update public.booking_items set line_total = line_total + (v_line ->> 'extra')::numeric where id = p_item;
  if (v_line ->> 'extra')::numeric > 0 then
    insert into public.charges (booking_id, booking_item_id, type, description, amount, created_by)
    values (p_booking, p_item, 'rental', format('Extension: %s +%s h', v_line ->> 'name', v_line ->> 'hours_added'), (v_line ->> 'extra')::numeric, auth.uid());
  end if;
  return (v_line ->> 'extra')::numeric;
end $$;

-- Staff: approve (fully or partly, optionally with different times) or reject
-- p_items: [{item, until}] to approve; null = approve everything as requested
create or replace function public.decide_extension(p_request uuid, p_approve boolean, p_items jsonb default null, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_r public.extension_requests; v_extra numeric := 0; x record; v_until timestamptz; v_n int := 0; v_all int;
begin
  if not private.can_approve() then raise exception 'You are not allowed to decide extensions' using errcode = '42501'; end if;
  select * into v_r from public.extension_requests where id = p_request for update;
  if v_r.id is null then raise exception 'Request not found'; end if;
  if v_r.status <> 'pending' then raise exception 'This request was already decided'; end if;
  perform 1 from public.bookings where id = v_r.booking_id for update;

  if not p_approve then
    if coalesce(trim(p_reason), '') = '' then raise exception 'Please give a reason (the customer sees it)'; end if;
    update public.extension_requests set status = 'rejected', decision_reason = trim(p_reason), decided_by = auth.uid(), decided_at = now() where id = p_request;
    insert into public.booking_events (booking_id, event, data, created_by) values (v_r.booking_id, 'extension_rejected', jsonb_build_object('reason', p_reason), auth.uid());
    return;
  end if;

  select count(*) into v_all from public.extension_items where request_id = p_request;
  for x in select * from public.extension_items where request_id = p_request loop
    v_until := case when p_items is null then x.requested_due_at
                    else (select (e ->> 'until')::timestamptz from jsonb_array_elements(p_items) e where (e ->> 'item')::uuid = x.booking_item_id) end;
    if v_until is not null then
      v_extra := v_extra + private.apply_extension_item(v_r.booking_id, x.booking_item_id, v_until);
      update public.extension_items set approved_due_at = v_until where id = x.id;
      v_n := v_n + 1;
    end if;
  end loop;
  if v_n = 0 then raise exception 'Choose at least one item to approve, or reject the request'; end if;

  update public.bookings set
    return_at = (select max(due_at) from public.booking_items where booking_id = v_r.booking_id and status <> 'cancelled'),
    total = total + v_extra, subtotal = subtotal + v_extra
   where id = v_r.booking_id;
  update public.extension_requests set
    status = case when v_n = v_all and not exists (select 1 from public.extension_items where request_id = p_request and approved_due_at < requested_due_at)
                  then 'approved'::public.extension_status else 'partially_approved'::public.extension_status end,
    extra_amount = v_extra, decision_reason = nullif(trim(p_reason), ''), decided_by = auth.uid(), decided_at = now()
   where id = p_request;
  insert into public.booking_events (booking_id, event, data, created_by)
  values (v_r.booking_id, 'extension_approved', jsonb_build_object('request', p_request, 'extra', v_extra, 'items', v_n), auth.uid());
  perform public.create_slip(v_r.booking_id, 'extension');
end $$;

-- Staff: extend directly (phone / counter), no request needed
create or replace function public.staff_extend(p_booking uuid, p_items jsonb, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v_req uuid;
begin
  if not private.can_approve() then raise exception 'You are not allowed to extend bookings' using errcode = '42501'; end if;
  v_req := public.request_extension(p_booking, p_items, coalesce(p_note, 'Extended by staff'));
  perform public.decide_extension(v_req, true, null, p_note);
end $$;

revoke all on function private.item_free_until(uuid), private.extension_line(uuid, timestamptz), private.can_see_booking(uuid),
  private.apply_extension_item(uuid, uuid, timestamptz) from public, anon, authenticated;

do $$
declare f text;
begin
  foreach f in array array[
    'public.extension_quote(uuid, jsonb)', 'public.request_extension(uuid, jsonb, text)', 'public.cancel_extension(uuid)',
    'public.decide_extension(uuid, boolean, jsonb, text)', 'public.staff_extend(uuid, jsonb, text)']
  loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
