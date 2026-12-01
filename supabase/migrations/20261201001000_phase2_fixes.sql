-- Lights Up Kochi — 0010: fixes found in Phase 2 testing
-- 1. CSV import only overwrites the columns present in the file.
-- 2. Changing a product's day rate clears the 'sample-price' review tag.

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
    -- only overwrite columns that are present in the file (a prices-only CSV must not wipe descriptions)
    on conflict (slug) do update set
      name = excluded.name,
      day_rate = excluded.day_rate,
      category_id = case when r ? 'category' then excluded.category_id else public.products.category_id end,
      brand = case when r ? 'brand' then excluded.brand else public.products.brand end,
      short_description = case when r ? 'short_description' then excluded.short_description else public.products.short_description end,
      description = case when r ? 'description' then excluded.description else public.products.description end,
      hourly_rate = case when r ? 'hourly_rate' then excluded.hourly_rate else public.products.hourly_rate end,
      deposit = case when r ? 'deposit' then excluded.deposit else public.products.deposit end,
      min_hours = case when r ? 'min_hours' then excluded.min_hours else public.products.min_hours end,
      tags = case when r ? 'tags' then excluded.tags else public.products.tags end,
      is_published = case when r ? 'is_published' then excluded.is_published else public.products.is_published end,
      is_featured = case when r ? 'is_featured' then excluded.is_featured else public.products.is_featured end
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

create or replace function private.clear_sample_price_tag()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.day_rate is distinct from old.day_rate then
    new.tags := array_remove(new.tags, 'sample-price');
  end if;
  return new;
end $$;

create trigger clear_sample_price_tag before update of day_rate on public.products
  for each row execute function private.clear_sample_price_tag();
