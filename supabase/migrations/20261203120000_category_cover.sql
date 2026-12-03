-- Category cover photos for the home page cards. Empty = the site uses a product photo from that category.
alter table public.categories add column if not exists image_key text;

create or replace function public.catalog_snapshot()
 returns jsonb
 language sql
 stable security definer
 set search_path to ''
as $function$
  select jsonb_build_object(
    'generated_at', now(),
    'categories', coalesce((
      select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'slug', c.slug, 'icon', c.icon,
                                          'description', c.description,
                                          'img', case when c.image_key is not null then jsonb_build_object('key', c.image_key, 'url', null) end)
                       order by c.sort_order, c.name)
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
$function$;
