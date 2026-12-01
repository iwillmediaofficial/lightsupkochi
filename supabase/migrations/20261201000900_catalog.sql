-- Lights Up Kochi — 0009: Phase 2 catalog functions
-- Public pages read the catalog through these SECURITY DEFINER functions so they can show
-- unit counts without exposing the product_units table, in ONE round trip per page.

-- Images may be an R2 key (uploaded) or an external URL (sample data / migration).
alter table public.product_images alter column key drop not null;
alter table public.product_images add constraint image_source check (key is not null or url is not null);

-------------------------------------------------------------------------------
-- Settings helpers
-------------------------------------------------------------------------------
create or replace function private.setting_num(p_key text, p_default numeric)
returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce((select (s.value #>> '{}')::numeric from public.settings s where s.key = p_key), p_default)
$$;

create or replace function private.effective_hourly(p_day numeric, p_hourly numeric)
returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(p_hourly, round(p_day / nullif(private.setting_num('default_hourly_divisor', 10), 0)))
$$;

-------------------------------------------------------------------------------
-- Public: whole catalog as one compact JSON (cached at the edge, searched in the browser)
-------------------------------------------------------------------------------
create or replace function public.catalog_snapshot()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'generated_at', now(),
    'categories', coalesce((
      select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'slug', c.slug, 'icon', c.icon,
                                          'description', c.description) order by c.sort_order, c.name)
        from public.categories c where c.is_active), '[]'::jsonb),
    'products', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', p.id, 'slug', p.slug, 'name', p.name, 'category', c.slug, 'brand', p.brand,
               'summary', p.short_description,
               'day', p.day_rate, 'hour', private.effective_hourly(p.day_rate, p.hourly_rate),
               'deposit', p.deposit,
               'min_hours', coalesce(p.min_hours, private.setting_num('min_booking_hours', 4)),
               'tags', p.tags, 'featured', p.is_featured,
               'img', (select jsonb_build_object('key', i.key, 'url', i.url)
                         from public.product_images i where i.product_id = p.id
                        order by i.sort_order, i.created_at limit 1),
               'units', (select count(*) from public.product_units u where u.product_id = p.id and u.status = 'available'))
             order by p.is_featured desc, p.sort_order, p.name)
        from public.products p left join public.categories c on c.id = p.category_id
       where p.is_published), '[]'::jsonb),
    'kits', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', k.id, 'slug', k.slug, 'name', k.name, 'summary', k.short_description,
               'day', k.day_rate, 'hour', private.effective_hourly(k.day_rate, k.hourly_rate),
               'deposit', k.deposit,
               'img', case when k.image_key is not null or k.image_url is not null
                           then jsonb_build_object('key', k.image_key, 'url', k.image_url) end,
               'items', (select count(*) from public.kit_items ki where ki.kit_id = k.id))
             order by k.sort_order, k.name)
        from public.kits k where k.is_published), '[]'::jsonb)
  )
$$;

-- Public: one product page
create or replace function public.get_product(p_slug text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', p.id, 'slug', p.slug, 'name', p.name, 'brand', p.brand,
    'summary', p.short_description, 'description', p.description,
    'specs', p.specs, 'tags', p.tags,
    'day', p.day_rate, 'hour', private.effective_hourly(p.day_rate, p.hourly_rate),
    'deposit', p.deposit,
    'min_hours', coalesce(p.min_hours, private.setting_num('min_booking_hours', 4)),
    'category', case when c.id is not null then jsonb_build_object('name', c.name, 'slug', c.slug) end,
    'images', coalesce((select jsonb_agg(jsonb_build_object('key', i.key, 'url', i.url, 'alt', i.alt) order by i.sort_order, i.created_at)
                          from public.product_images i where i.product_id = p.id), '[]'::jsonb),
    'units', (select count(*) from public.product_units u where u.product_id = p.id and u.status = 'available'),
    'related', coalesce((
       select jsonb_agg(r) from (
         select jsonb_build_object('slug', x.slug, 'name', x.name, 'day', x.day_rate,
                  'img', (select jsonb_build_object('key', i.key, 'url', i.url) from public.product_images i
                           where i.product_id = x.id order by i.sort_order, i.created_at limit 1)) r
           from public.products x
          where x.is_published and x.id <> p.id and x.category_id is not distinct from p.category_id
          order by x.is_featured desc, x.sort_order, x.name limit 4) t), '[]'::jsonb),
    'kits', coalesce((
       select jsonb_agg(jsonb_build_object('slug', k.slug, 'name', k.name))
         from public.kit_items ki join public.kits k on k.id = ki.kit_id
        where ki.product_id = p.id and k.is_published), '[]'::jsonb)
  )
  from public.products p left join public.categories c on c.id = p.category_id
  where p.slug = p_slug and p.is_published
$$;

-- Public: one kit page
create or replace function public.get_kit(p_slug text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', k.id, 'slug', k.slug, 'name', k.name,
    'summary', k.short_description, 'description', k.description,
    'day', k.day_rate, 'hour', private.effective_hourly(k.day_rate, k.hourly_rate),
    'deposit', k.deposit,
    'min_hours', coalesce(k.min_hours, private.setting_num('min_booking_hours', 4)),
    'img', case when k.image_key is not null or k.image_url is not null
                then jsonb_build_object('key', k.image_key, 'url', k.image_url) end,
    'items', coalesce((
       select jsonb_agg(jsonb_build_object(
                'qty', ki.qty, 'slug', p.slug, 'name', p.name, 'published', p.is_published, 'day', p.day_rate,
                'img', (select jsonb_build_object('key', i.key, 'url', i.url) from public.product_images i
                         where i.product_id = p.id order by i.sort_order, i.created_at limit 1))
              order by p.name)
         from public.kit_items ki join public.products p on p.id = ki.product_id
        where ki.kit_id = k.id), '[]'::jsonb),
    'value', (select coalesce(sum(p.day_rate * ki.qty), 0) from public.kit_items ki
                join public.products p on p.id = ki.product_id where ki.kit_id = k.id)
  )
  from public.kits k
  where k.slug = p_slug and k.is_published
$$;

-------------------------------------------------------------------------------
-- Manager: asset tags, stock adjustments, CSV import
-------------------------------------------------------------------------------
create or replace function public.next_asset_tags(p_count int default 1)
returns text[] language plpgsql security definer set search_path = '' as $$
declare
  v_end int;
begin
  if not private.is_manager() then
    raise exception 'Manager or owner only' using errcode = '42501';
  end if;
  if p_count < 1 or p_count > 200 then
    raise exception 'Count must be between 1 and 200';
  end if;
  insert into public.counters (name, year, value) values ('asset', 0, p_count)
  on conflict (name, year) do update set value = public.counters.value + p_count
  returning value into v_end;
  return array(select 'LUK-' || lpad(g::text, 5, '0') from generate_series(v_end - p_count + 1, v_end) g);
end $$;

-- Change a unit's status/condition and record why (stock_adjustments + unit_history)
create or replace function public.adjust_unit(
  p_unit uuid, p_status public.unit_status, p_condition public.unit_condition, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_unit public.product_units;
begin
  if not private.is_manager() then
    raise exception 'Manager or owner only' using errcode = '42501';
  end if;
  if coalesce(trim(p_reason), '') = '' then
    raise exception 'Please give a reason';
  end if;
  select * into v_unit from public.product_units where id = p_unit for update;
  if v_unit.id is null then
    raise exception 'Unit not found';
  end if;

  update public.product_units set status = p_status, condition = p_condition where id = p_unit;

  if v_unit.status is distinct from p_status then
    insert into public.stock_adjustments (product_id, unit_id, change, reason, created_by)
    values (v_unit.product_id, p_unit, v_unit.status || ' → ' || p_status, p_reason, auth.uid());
  end if;
  insert into public.unit_history (unit_id, event, condition, notes, created_by)
  values (p_unit, 'adjusted: ' || p_status, p_condition, p_reason, auth.uid());
end $$;

-- Bulk upsert products by slug (CSV import). Creates missing categories and units.
-- rows: [{slug,name,category,brand,short_description,description,day_rate,hourly_rate,
--         deposit,min_hours,tags,is_published,is_featured,image_url,units}]
create or replace function public.import_products(p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r jsonb;
  v_cat uuid;
  v_cat_name text;
  v_cat_slug text;
  v_pid uuid;
  v_new boolean;
  v_want int;
  v_have int;
  v_tags text[];
  v_created int := 0;
  v_updated int := 0;
  v_units int := 0;
begin
  if not private.is_manager() then
    raise exception 'Manager or owner only' using errcode = '42501';
  end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 500 then
    raise exception 'Send between 1 and 500 rows at a time';
  end if;

  for r in select * from jsonb_array_elements(p_rows)
  loop
    if coalesce(r ->> 'slug', '') = '' or coalesce(r ->> 'name', '') = '' or (r ->> 'day_rate') is null then
      raise exception 'Row is missing slug, name or day_rate: %', r;
    end if;

    -- category by slug or name; create if new
    v_cat := null;
    v_cat_name := nullif(trim(r ->> 'category'), '');
    if v_cat_name is not null then
      v_cat_slug := trim(both '-' from regexp_replace(lower(v_cat_name), '[^a-z0-9]+', '-', 'g'));
      select id into v_cat from public.categories where slug = v_cat_slug or lower(name) = lower(v_cat_name) limit 1;
      if v_cat is null then
        insert into public.categories (name, slug, sort_order)
        values (v_cat_name, v_cat_slug, (select coalesce(max(sort_order), 0) + 1 from public.categories))
        returning id into v_cat;
      end if;
    end if;

    v_tags := case when jsonb_typeof(r -> 'tags') = 'array'
                   then array(select jsonb_array_elements_text(r -> 'tags'))
                   else coalesce(string_to_array(nullif(trim(r ->> 'tags'), ''), ','), '{}') end;
    v_tags := array(select trim(t) from unnest(v_tags) t where trim(t) <> '');

    insert into public.products (slug, name, category_id, brand, short_description, description,
                                 day_rate, hourly_rate, deposit, min_hours, tags, is_published, is_featured)
    values (r ->> 'slug', r ->> 'name', v_cat, nullif(r ->> 'brand', ''), nullif(r ->> 'short_description', ''),
            nullif(r ->> 'description', ''), (r ->> 'day_rate')::numeric, nullif(r ->> 'hourly_rate', '')::numeric,
            coalesce(nullif(r ->> 'deposit', '')::numeric, 0), nullif(r ->> 'min_hours', '')::int, v_tags,
            coalesce((r ->> 'is_published')::boolean, true), coalesce((r ->> 'is_featured')::boolean, false))
    on conflict (slug) do update set
      name = excluded.name, category_id = excluded.category_id, brand = excluded.brand,
      short_description = excluded.short_description, description = excluded.description,
      day_rate = excluded.day_rate, hourly_rate = excluded.hourly_rate, deposit = excluded.deposit,
      min_hours = excluded.min_hours, tags = excluded.tags, is_published = excluded.is_published,
      is_featured = excluded.is_featured
    returning id, (xmax = 0) into v_pid, v_new;

    if v_new then v_created := v_created + 1; else v_updated := v_updated + 1; end if;

    if nullif(r ->> 'image_url', '') is not null
       and not exists (select 1 from public.product_images where product_id = v_pid) then
      insert into public.product_images (product_id, url, alt) values (v_pid, r ->> 'image_url', r ->> 'name');
    end if;

    v_want := coalesce(nullif(r ->> 'units', '')::int, 0);
    select count(*) into v_have from public.product_units where product_id = v_pid and status <> 'retired';
    if v_want > v_have then
      insert into public.product_units (product_id, asset_tag)
      select v_pid, t from unnest(public.next_asset_tags(v_want - v_have)) t;
      v_units := v_units + (v_want - v_have);
    end if;
  end loop;

  return jsonb_build_object('created', v_created, 'updated', v_updated, 'units_added', v_units);
end $$;

-------------------------------------------------------------------------------
-- Grants
-------------------------------------------------------------------------------
revoke all on function private.setting_num(text, numeric), private.effective_hourly(numeric, numeric) from public;
grant execute on function private.setting_num(text, numeric), private.effective_hourly(numeric, numeric) to anon, authenticated;

revoke all on function public.catalog_snapshot(), public.get_product(text), public.get_kit(text) from public;
grant execute on function public.catalog_snapshot(), public.get_product(text), public.get_kit(text) to anon, authenticated;

revoke all on function public.next_asset_tags(int), public.adjust_unit(uuid, public.unit_status, public.unit_condition, text),
  public.import_products(jsonb) from public, anon;
grant execute on function public.next_asset_tags(int), public.adjust_unit(uuid, public.unit_status, public.unit_condition, text),
  public.import_products(jsonb) to authenticated;
