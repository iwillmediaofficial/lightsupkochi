-- Lights Up Kochi — 0001: extensions, enums, private helper schema
-- Roles are read from public.profiles through SECURITY DEFINER helpers in the
-- non-exposed "private" schema, so RLS policies stay short and cannot be bypassed.

create extension if not exists pg_trgm with schema extensions;
create extension if not exists btree_gist with schema extensions;
create extension if not exists citext with schema extensions;

-- Ordered: comparisons like role >= 'staff' are meaningful.
create type public.app_role as enum ('customer', 'staff', 'manager', 'owner');
create type public.id_status as enum ('none', 'pending', 'verified', 'rejected');
create type public.id_doc_type as enum ('aadhaar', 'voter_id', 'driving_licence');
create type public.booking_status as enum ('pending', 'approved', 'active', 'completed', 'rejected', 'cancelled', 'no_show');
create type public.booking_item_status as enum ('reserved', 'out', 'returned', 'cancelled');
create type public.booking_source as enum ('online', 'walk_in');
create type public.unit_status as enum ('available', 'maintenance', 'retired', 'lost');
create type public.unit_condition as enum ('new', 'excellent', 'good', 'fair', 'damaged');
create type public.extension_status as enum ('pending', 'approved', 'partially_approved', 'rejected', 'cancelled');
create type public.charge_type as enum ('rental', 'late', 'penalty', 'damage', 'discount', 'adjustment');
create type public.payment_mode as enum ('cash', 'upi', 'card', 'bank', 'other');
create type public.rule_scope as enum ('all', 'category', 'product', 'kit', 'customer');
create type public.discount_kind as enum ('percent', 'fixed');
create type public.slip_kind as enum ('pickup', 'extension', 'return');

create schema if not exists private;
grant usage on schema private to anon, authenticated;

-- updated_at maintenance
create or replace function private.touch_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;
