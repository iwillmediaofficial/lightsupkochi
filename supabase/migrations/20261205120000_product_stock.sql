-- Live unit count for one published product: product pages load it on open,
-- so availability is current even while the page itself is cached.
create or replace function public.product_stock(p_id uuid)
 returns integer
 language sql
 stable security definer
 set search_path to ''
as $$
  select count(*)::int
    from public.product_units u
    join public.products p on p.id = u.product_id
   where u.product_id = p_id and p.is_published and u.status = 'available'
$$;
revoke all on function public.product_stock(uuid) from public;
grant execute on function public.product_stock(uuid) to anon, authenticated;
