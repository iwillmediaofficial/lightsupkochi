-- Lights Up Kochi — 0003: role helpers, grants, row-level security
--
-- Access model
--   anon       : published catalog + public settings only
--   customer   : the above + own profile / ID docs / bookings (read). Writes go through RPCs.
--   staff      : read everything operational; operations through RPCs
--   manager    : + catalog, inventory, pricing writes
--   owner      : + settings, staff, audit log

-------------------------------------------------------------------------------
-- Helpers (SECURITY DEFINER, non-exposed schema)
-------------------------------------------------------------------------------
create or replace function private.user_role()
returns public.app_role language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select p.role from public.profiles p where p.id = auth.uid() and p.is_active),
    'customer'::public.app_role)
$$;

create or replace function private.is_staff() returns boolean
language sql stable security definer set search_path = '' as $$
  select private.user_role() >= 'staff'::public.app_role
$$;

create or replace function private.is_manager() returns boolean
language sql stable security definer set search_path = '' as $$
  select private.user_role() >= 'manager'::public.app_role
$$;

create or replace function private.is_owner() returns boolean
language sql stable security definer set search_path = '' as $$
  select private.user_role() = 'owner'::public.app_role
$$;

create or replace function private.owns_booking(b uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.bookings x where x.id = b and x.customer_id = auth.uid())
$$;

revoke all on all functions in schema private from public;
grant execute on function private.user_role(), private.is_staff(), private.is_manager(),
  private.is_owner(), private.owns_booking(uuid) to anon, authenticated;

-------------------------------------------------------------------------------
-- Grants: start from nothing, add back exactly what each role needs.
-------------------------------------------------------------------------------
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on functions from anon, authenticated, public;

-- public catalog
grant select on public.categories, public.products, public.product_images,
  public.kits, public.kit_items, public.settings, public.holidays to anon, authenticated;

-- signed-in users (RLS narrows rows)
grant select on public.profiles, public.id_documents, public.bookings, public.booking_items,
  public.booking_item_units, public.booking_events, public.extension_requests, public.extension_items,
  public.charges, public.deposits, public.offline_payments, public.rental_slips,
  public.product_units, public.unit_history, public.maintenance_blocks, public.stock_adjustments,
  public.pricing_rules, public.coupons, public.customer_notes, public.staff_invites,
  public.email_log, public.audit_log to authenticated;

-- customers may edit only their contact fields; role/status columns are RPC-only
grant update (full_name, phone, whatsapp, address_line, city, pincode) on public.profiles to authenticated;

-- manager catalog / inventory / pricing writes (RLS checks the role)
grant insert, update, delete on public.categories, public.products, public.product_images,
  public.kits, public.kit_items, public.product_units, public.maintenance_blocks,
  public.pricing_rules, public.coupons, public.holidays to authenticated;
grant insert on public.stock_adjustments, public.unit_history, public.customer_notes to authenticated;
grant update on public.settings to authenticated;

-------------------------------------------------------------------------------
-- RLS
-------------------------------------------------------------------------------
do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public'
  loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- profiles
create policy profiles_select on public.profiles for select to authenticated
  using (id = (select auth.uid()) or (select private.is_staff()));
create policy profiles_update_self on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

-- staff invites, audit log, email log: owner only
create policy staff_invites_owner on public.staff_invites for select to authenticated
  using ((select private.is_owner()));
create policy audit_log_owner on public.audit_log for select to authenticated
  using ((select private.is_owner()));
create policy email_log_manager on public.email_log for select to authenticated
  using ((select private.is_manager()));

-- ID documents
create policy id_documents_select on public.id_documents for select to authenticated
  using (user_id = (select auth.uid()) or (select private.is_staff()));

-- customer notes: staff only
create policy customer_notes_select on public.customer_notes for select to authenticated
  using ((select private.is_staff()));
create policy customer_notes_insert on public.customer_notes for insert to authenticated
  with check ((select private.is_staff()) and created_by = (select auth.uid()));

-- catalog: public reads published rows; staff read all; managers write
create policy categories_read on public.categories for select to anon, authenticated
  using (is_active or (select private.is_staff()));
create policy products_read on public.products for select to anon, authenticated
  using (is_published or (select private.is_staff()));
create policy product_images_read on public.product_images for select to anon, authenticated
  using (exists (select 1 from public.products p where p.id = product_id and (p.is_published or (select private.is_staff()))));
create policy kits_read on public.kits for select to anon, authenticated
  using (is_published or (select private.is_staff()));
create policy kit_items_read on public.kit_items for select to anon, authenticated
  using (exists (select 1 from public.kits k where k.id = kit_id and (k.is_published or (select private.is_staff()))));
create policy holidays_read on public.holidays for select to anon, authenticated using (true);
create policy settings_read on public.settings for select to anon, authenticated
  using (is_public or (select private.is_staff()));
create policy settings_update on public.settings for update to authenticated
  using ((select private.is_owner())) with check ((select private.is_owner()));

do $$
declare t text;
begin
  foreach t in array array['categories','products','product_images','kits','kit_items',
                           'product_units','maintenance_blocks','pricing_rules','coupons','holidays']
  loop
    execute format('create policy %1$s_mgr_insert on public.%1$I for insert to authenticated with check ((select private.is_manager()))', t);
    execute format('create policy %1$s_mgr_update on public.%1$I for update to authenticated using ((select private.is_manager())) with check ((select private.is_manager()))', t);
    execute format('create policy %1$s_mgr_delete on public.%1$I for delete to authenticated using ((select private.is_manager()))', t);
  end loop;
end $$;

-- inventory & pricing reads: staff
create policy product_units_read on public.product_units for select to authenticated using ((select private.is_staff()));
create policy unit_history_read on public.unit_history for select to authenticated using ((select private.is_staff()));
create policy unit_history_insert on public.unit_history for insert to authenticated
  with check ((select private.is_staff()) and created_by = (select auth.uid()));
create policy maintenance_blocks_read on public.maintenance_blocks for select to authenticated using ((select private.is_staff()));
create policy stock_adjustments_read on public.stock_adjustments for select to authenticated using ((select private.is_staff()));
create policy stock_adjustments_insert on public.stock_adjustments for insert to authenticated
  with check ((select private.is_manager()) and created_by = (select auth.uid()));
create policy pricing_rules_read on public.pricing_rules for select to authenticated using ((select private.is_staff()));
create policy coupons_read on public.coupons for select to authenticated using ((select private.is_staff()));

-- bookings and children: owner-customer or staff can read. All writes go through RPCs.
create policy bookings_read on public.bookings for select to authenticated
  using (customer_id = (select auth.uid()) or (select private.is_staff()));

do $$
declare t text;
begin
  foreach t in array array['booking_items','booking_events','extension_requests','charges',
                           'deposits','offline_payments','rental_slips']
  loop
    execute format('create policy %1$s_read on public.%1$I for select to authenticated using ((select private.is_staff()) or private.owns_booking(booking_id))', t);
  end loop;
end $$;

create policy booking_item_units_read on public.booking_item_units for select to authenticated
  using ((select private.is_staff()) or exists (
    select 1 from public.booking_items i where i.id = booking_item_id and private.owns_booking(i.booking_id)));
create policy extension_items_read on public.extension_items for select to authenticated
  using ((select private.is_staff()) or exists (
    select 1 from public.extension_requests r where r.id = request_id and private.owns_booking(r.booking_id)));
