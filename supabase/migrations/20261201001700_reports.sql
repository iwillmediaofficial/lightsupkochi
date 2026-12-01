-- Lights Up Kochi — 0017: reports (owner only)
-- Money is counted from charges (rent, discounts, late, damage …) created in the period;
-- utilisation = hours units were assigned inside the period ÷ (available units × hours in period).

create or replace function public.report_summary(p_from timestamptz, p_to timestamptz)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_range tstzrange := tstzrange(p_from, p_to, '[)');
  v_hours numeric := greatest(1, extract(epoch from (p_to - p_from)) / 3600);
  v_out jsonb;
begin
  if not private.is_owner() then raise exception 'Owner only' using errcode = '42501'; end if;
  if p_to <= p_from then raise exception 'End must be after start'; end if;

  with ch as (
    select c.type, c.amount, c.created_at from public.charges c
    join public.bookings b on b.id = c.booking_id
    where not c.waived and c.created_at <@ v_range and b.status not in ('cancelled', 'rejected')
  ),
  bk as (select * from public.bookings where created_at <@ v_range),
  items as (
    select coalesce(k.name, p.name) as name, coalesce(k.id, p.id) as id, case when k.id is not null then 'kit' else 'product' end as kind,
           i.qty, i.line_total, private.billable_hours(i.start_at, coalesce(i.returned_at, i.due_at)) * i.qty as hours
      from public.booking_items i
      join public.bookings b on b.id = i.booking_id
      left join public.products p on p.id = i.product_id
      left join public.kits k on k.id = i.kit_id
     where i.parent_item_id is null and i.start_at <@ v_range and b.status not in ('cancelled', 'rejected', 'pending') and i.status <> 'cancelled'
  ),
  util as (
    select p.id, p.name,
           (select count(*) from public.product_units u where u.product_id = p.id and u.status <> 'retired') as units,
           coalesce((select sum(extract(epoch from (upper(a.period * v_range) - lower(a.period * v_range))) / 3600)
                       from public.booking_item_units a join public.product_units u on u.id = a.unit_id
                      where u.product_id = p.id and not a.released and a.period && v_range), 0) as busy
      from public.products p
  )
  select jsonb_build_object(
    'from', p_from, 'to', p_to,
    'money', jsonb_build_object(
      'rent', coalesce((select sum(amount) from ch where type = 'rental'), 0),
      'discounts', coalesce((select -sum(amount) from ch where type in ('discount', 'adjustment') and amount < 0), 0),
      'late', coalesce((select sum(amount) from ch where type in ('late', 'penalty')), 0),
      'damage', coalesce((select sum(amount) from ch where type = 'damage'), 0),
      'net', coalesce((select sum(amount) from ch), 0),
      'waived', coalesce((select sum(c.amount) from public.charges c where c.waived and c.created_at <@ v_range), 0)),
    'payments', coalesce((select jsonb_object_agg(mode, amt) from (select mode, sum(amount) amt from public.offline_payments where received_at <@ v_range group by mode) x), '{}'::jsonb),
    'paid_total', coalesce((select sum(amount) from public.offline_payments where received_at <@ v_range), 0),
    'deposits_held', coalesce((select sum(amount) from public.deposits where refunded_at is null), 0),
    'bookings', jsonb_build_object(
      'total', (select count(*) from bk),
      'by_status', coalesce((select jsonb_object_agg(status, n) from (select status, count(*) n from bk group by status) x), '{}'::jsonb),
      'online', (select count(*) from bk where source = 'online'),
      'walk_in', (select count(*) from bk where source = 'walk_in'),
      'avg_value', coalesce((select round(avg(total)) from bk where status in ('approved', 'active', 'completed')), 0),
      'extensions', (select count(*) from public.extension_requests where created_at <@ v_range and status in ('approved', 'partially_approved'))),
    'customers', jsonb_build_object(
      'new', (select count(*) from public.profiles where role = 'customer' and created_at <@ v_range),
      'active', (select count(distinct customer_id) from bk where status in ('approved', 'active', 'completed')),
      'repeat', (select count(*) from (select customer_id from public.bookings where status in ('approved', 'active', 'completed') group by customer_id having count(*) > 1) r
                  where customer_id in (select customer_id from bk))),
    'top_items', coalesce((select jsonb_agg(x order by x.revenue desc) from (
        select name, kind, count(*) as rentals, sum(qty) as qty, sum(line_total) as revenue, sum(hours) as hours
          from items group by id, name, kind order by sum(line_total) desc limit 15) x), '[]'::jsonb),
    'utilisation', coalesce((select jsonb_agg(x order by x.pct desc) from (
        select name, units, round(busy) as busy_hours, round(100 * busy / (units * v_hours), 1) as pct
          from util where units > 0) x), '[]'::jsonb),
    'daily', coalesce((select jsonb_agg(x order by x.day) from (
        select d::date as day,
               coalesce((select sum(amount) from ch where (created_at at time zone 'Asia/Kolkata')::date = d::date), 0) as revenue,
               (select count(*) from bk where (created_at at time zone 'Asia/Kolkata')::date = d::date) as bookings
          from generate_series((p_from at time zone 'Asia/Kolkata')::date, ((p_to - interval '1 second') at time zone 'Asia/Kolkata')::date, interval '1 day') d) x), '[]'::jsonb)
  ) into v_out;
  return v_out;
end $$;

revoke all on function public.report_summary(timestamptz, timestamptz) from public, anon;
grant execute on function public.report_summary(timestamptz, timestamptz) to authenticated;
