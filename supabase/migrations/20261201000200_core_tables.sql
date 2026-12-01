-- Lights Up Kochi — 0002: core tables
-- Money is numeric(10,2) in INR. All times are timestamptz (shop is open 24 hours).

-------------------------------------------------------------------------------
-- People
-------------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email extensions.citext,
  full_name text,
  phone text,
  whatsapp text,
  address_line text,
  city text,
  pincode text,
  role public.app_role not null default 'customer',
  is_active boolean not null default true,
  id_status public.id_status not null default 'none',
  is_blacklisted boolean not null default false,
  blacklist_reason text,
  customer_discount_pct numeric(5,2) not null default 0 check (customer_discount_pct between 0 and 100),
  terms_accepted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint phone_format check (phone is null or phone ~ '^\+?[0-9 ]{10,15}$'),
  constraint pincode_format check (pincode is null or pincode ~ '^[0-9]{6}$')
);
create index profiles_role_idx on public.profiles (role) where role <> 'customer';
create index profiles_phone_idx on public.profiles (phone);
create index profiles_name_trgm on public.profiles using gin (full_name extensions.gin_trgm_ops);

create table public.staff_invites (
  id uuid primary key default gen_random_uuid(),
  email extensions.citext not null,
  role public.app_role not null check (role in ('staff', 'manager', 'owner')),
  invited_by uuid references public.profiles (id) on delete set null,
  accepted_by uuid references public.profiles (id) on delete set null,
  accepted_at timestamptz,
  revoked_at timestamptz,
  expires_at timestamptz not null default now() + interval '7 days',
  created_at timestamptz not null default now()
);
create index staff_invites_email_idx on public.staff_invites (email);
create index staff_invites_invited_by_idx on public.staff_invites (invited_by);
create index staff_invites_accepted_by_idx on public.staff_invites (accepted_by);

-- ID documents: files live in the PRIVATE R2 bucket "kyc"; only keys are stored here.
create table public.id_documents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  doc_type public.id_doc_type not null,
  number_last4 text check (number_last4 ~ '^[0-9A-Za-z]{4}$'),
  front_key text not null,
  back_key text,
  status public.id_status not null default 'pending' check (status <> 'none'),
  reviewed_by uuid references public.profiles (id) on delete set null,
  reviewed_at timestamptz,
  reject_reason text,
  created_at timestamptz not null default now()
);
create index id_documents_user_idx on public.id_documents (user_id, created_at desc);
create index id_documents_pending_idx on public.id_documents (status) where status = 'pending';
create index id_documents_reviewed_by_idx on public.id_documents (reviewed_by);

create table public.customer_notes (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.profiles (id) on delete cascade,
  note text not null check (length(note) between 1 and 2000),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
create index customer_notes_customer_idx on public.customer_notes (customer_id, created_at desc);
create index customer_notes_created_by_idx on public.customer_notes (created_by);

-------------------------------------------------------------------------------
-- Catalog
-------------------------------------------------------------------------------
create table public.categories (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  description text,
  icon text,
  sort_order int not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.products (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name text not null,
  category_id uuid references public.categories (id) on delete set null,
  brand text,
  short_description text,
  description text,
  specs jsonb not null default '{}'::jsonb,
  tags text[] not null default '{}',
  day_rate numeric(10,2) not null check (day_rate >= 0),
  hourly_rate numeric(10,2) check (hourly_rate >= 0),      -- null = default from settings
  deposit numeric(10,2) not null default 0 check (deposit >= 0),
  min_hours int check (min_hours > 0),                       -- null = global setting
  is_published boolean not null default false,
  is_featured boolean not null default false,
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index products_category_idx on public.products (category_id) where is_published;
create index products_name_trgm on public.products using gin (name extensions.gin_trgm_ops);

create table public.product_images (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products (id) on delete cascade,
  key text not null,          -- R2 base key; sizes stored as {key}-400.webp / -800 / -1600
  url text,                   -- optional external URL (sample data / migration)
  alt text,
  width int,
  height int,
  sort_order int not null default 0,
  created_at timestamptz not null default now()
);
create index product_images_product_idx on public.product_images (product_id, sort_order);

create table public.product_units (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products (id) on delete cascade,
  serial_no text,
  asset_tag text not null unique,
  status public.unit_status not null default 'available',
  condition public.unit_condition not null default 'good',
  purchase_date date,
  purchase_price numeric(10,2),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index product_units_product_idx on public.product_units (product_id, status);

create table public.kits (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name text not null,
  category_id uuid references public.categories (id) on delete set null,
  short_description text,
  description text,
  image_key text,
  image_url text,
  day_rate numeric(10,2) not null check (day_rate >= 0),
  hourly_rate numeric(10,2) check (hourly_rate >= 0),
  deposit numeric(10,2) not null default 0 check (deposit >= 0),
  min_hours int check (min_hours > 0),
  is_published boolean not null default false,
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index kits_category_idx on public.kits (category_id);

create table public.kit_items (
  kit_id uuid not null references public.kits (id) on delete cascade,
  product_id uuid not null references public.products (id) on delete restrict,
  qty int not null default 1 check (qty > 0),
  primary key (kit_id, product_id)
);
create index kit_items_product_idx on public.kit_items (product_id);

-------------------------------------------------------------------------------
-- Pricing
-------------------------------------------------------------------------------
create table public.pricing_rules (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  scope public.rule_scope not null default 'all',
  scope_id uuid,                       -- category / product / kit / customer id per scope
  kind public.discount_kind not null default 'percent',
  value numeric(10,2) not null check (value > 0),
  min_hours int not null default 0 check (min_hours >= 0),  -- e.g. 72 = "3+ days"
  valid_from timestamptz,
  valid_to timestamptz,
  stackable boolean not null default false,
  priority int not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint scope_id_required check ((scope = 'all') = (scope_id is null)),
  constraint percent_max check (kind <> 'percent' or value <= 100)
);
create index pricing_rules_active_idx on public.pricing_rules (scope, scope_id) where is_active;

create table public.coupons (
  id uuid primary key default gen_random_uuid(),
  code extensions.citext not null unique,
  kind public.discount_kind not null default 'percent',
  value numeric(10,2) not null check (value > 0),
  min_amount numeric(10,2) not null default 0,
  max_uses int check (max_uses > 0),
  used_count int not null default 0,
  valid_from timestamptz,
  valid_to timestamptz,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint percent_max check (kind <> 'percent' or value <= 100)
);

-------------------------------------------------------------------------------
-- Bookings
-------------------------------------------------------------------------------
create table public.counters (
  name text not null,
  year int not null,
  value int not null default 0,
  primary key (name, year)
);

create table public.bookings (
  id uuid primary key default gen_random_uuid(),
  ref text not null unique,                        -- LUK-2026-00001
  customer_id uuid not null references public.profiles (id) on delete restrict,
  source public.booking_source not null default 'online',
  status public.booking_status not null default 'pending',
  pickup_at timestamptz not null,
  return_at timestamptz not null,                  -- latest due_at across items
  customer_note text,
  subtotal numeric(10,2) not null default 0,
  discount_total numeric(10,2) not null default 0,
  total numeric(10,2) not null default 0,
  deposit_total numeric(10,2) not null default 0,
  coupon_id uuid references public.coupons (id) on delete set null,
  created_by uuid references public.profiles (id) on delete set null,
  decided_by uuid references public.profiles (id) on delete set null,
  decided_at timestamptz,
  decision_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint booking_period check (return_at > pickup_at)
);
create index bookings_customer_idx on public.bookings (customer_id, created_at desc);
create index bookings_status_idx on public.bookings (status, pickup_at);
create index bookings_return_idx on public.bookings (return_at) where status in ('approved', 'active');
create index bookings_coupon_idx on public.bookings (coupon_id);
create index bookings_created_by_idx on public.bookings (created_by);
create index bookings_decided_by_idx on public.bookings (decided_by);

-- One row per product line. Kits get a parent row (kit_id) plus component rows (parent_item_id).
create table public.booking_items (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings (id) on delete cascade,
  product_id uuid references public.products (id) on delete restrict,
  kit_id uuid references public.kits (id) on delete restrict,
  parent_item_id uuid references public.booking_items (id) on delete cascade,
  qty int not null default 1 check (qty > 0),
  start_at timestamptz not null,
  due_at timestamptz not null,                    -- per item: extensions & partial returns
  returned_at timestamptz,
  status public.booking_item_status not null default 'reserved',
  day_rate numeric(10,2) not null default 0,      -- price snapshot at booking time
  hourly_rate numeric(10,2) not null default 0,
  line_total numeric(10,2) not null default 0,
  created_at timestamptz not null default now(),
  constraint item_kind check ((product_id is null) <> (kit_id is null)),
  constraint item_period check (due_at > start_at)
);
create index booking_items_booking_idx on public.booking_items (booking_id);
create index booking_items_product_idx on public.booking_items (product_id);
create index booking_items_kit_idx on public.booking_items (kit_id);
create index booking_items_parent_idx on public.booking_items (parent_item_id);
create index booking_items_due_idx on public.booking_items (due_at) where status in ('reserved', 'out');

-- Unit allocation. The exclusion constraint makes double-booking a unit impossible.
create table public.booking_item_units (
  id uuid primary key default gen_random_uuid(),
  booking_item_id uuid not null references public.booking_items (id) on delete cascade,
  unit_id uuid not null references public.product_units (id) on delete restrict,
  period tstzrange not null,
  released boolean not null default false,
  created_at timestamptz not null default now(),
  constraint no_unit_double_booking exclude using gist (unit_id with =, period with &&) where (not released)
);
create index booking_item_units_item_idx on public.booking_item_units (booking_item_id);

create table public.booking_events (
  id bigint generated always as identity primary key,
  booking_id uuid not null references public.bookings (id) on delete cascade,
  event text not null,
  data jsonb not null default '{}'::jsonb,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
create index booking_events_booking_idx on public.booking_events (booking_id, created_at);
create index booking_events_created_by_idx on public.booking_events (created_by);

create table public.extension_requests (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings (id) on delete cascade,
  requested_by uuid references public.profiles (id) on delete set null,
  status public.extension_status not null default 'pending',
  customer_note text,
  decision_reason text,
  extra_amount numeric(10,2) not null default 0,
  decided_by uuid references public.profiles (id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null default now()
);
create index extension_requests_booking_idx on public.extension_requests (booking_id);
create index extension_requests_pending_idx on public.extension_requests (created_at) where status = 'pending';
create index extension_requests_requested_by_idx on public.extension_requests (requested_by);
create index extension_requests_decided_by_idx on public.extension_requests (decided_by);

create table public.extension_items (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.extension_requests (id) on delete cascade,
  booking_item_id uuid not null references public.booking_items (id) on delete cascade,
  current_due_at timestamptz not null,
  requested_due_at timestamptz not null,
  approved_due_at timestamptz,
  constraint extends_forward check (requested_due_at > current_due_at)
);
create index extension_items_request_idx on public.extension_items (request_id);
create index extension_items_item_idx on public.extension_items (booking_item_id);

-------------------------------------------------------------------------------
-- Money records (offline only — no payment gateway)
-------------------------------------------------------------------------------
create table public.charges (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings (id) on delete cascade,
  booking_item_id uuid references public.booking_items (id) on delete set null,
  type public.charge_type not null,
  description text,
  amount numeric(10,2) not null,                -- discounts are negative
  waived boolean not null default false,
  waive_reason text,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  constraint waive_needs_reason check (not waived or waive_reason is not null)
);
create index charges_booking_idx on public.charges (booking_id);
create index charges_item_idx on public.charges (booking_item_id);
create index charges_created_by_idx on public.charges (created_by);

create table public.deposits (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings (id) on delete cascade,
  amount numeric(10,2) not null check (amount >= 0),
  mode public.payment_mode not null,
  collected_by uuid references public.profiles (id) on delete set null,
  collected_at timestamptz not null default now(),
  deduction_amount numeric(10,2) not null default 0 check (deduction_amount >= 0),
  deduction_reason text,
  refunded_amount numeric(10,2) check (refunded_amount >= 0),
  refund_mode public.payment_mode,
  refunded_by uuid references public.profiles (id) on delete set null,
  refunded_at timestamptz
);
create index deposits_booking_idx on public.deposits (booking_id);
create index deposits_collected_by_idx on public.deposits (collected_by);
create index deposits_refunded_by_idx on public.deposits (refunded_by);

create table public.offline_payments (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings (id) on delete cascade,
  amount numeric(10,2) not null check (amount > 0),
  mode public.payment_mode not null,
  reference text,
  notes text,
  received_by uuid references public.profiles (id) on delete set null,
  received_at timestamptz not null default now()
);
create index offline_payments_booking_idx on public.offline_payments (booking_id);
create index offline_payments_received_by_idx on public.offline_payments (received_by);

create table public.rental_slips (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings (id) on delete cascade,
  kind public.slip_kind not null,
  version int not null default 1,
  snapshot jsonb not null,                       -- frozen data the PDF is rendered from
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (booking_id, kind, version)
);
create index rental_slips_created_by_idx on public.rental_slips (created_by);

-------------------------------------------------------------------------------
-- Inventory
-------------------------------------------------------------------------------
create table public.unit_history (
  id bigint generated always as identity primary key,
  unit_id uuid not null references public.product_units (id) on delete cascade,
  booking_id uuid references public.bookings (id) on delete set null,
  event text not null,
  condition public.unit_condition,
  notes text,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
create index unit_history_unit_idx on public.unit_history (unit_id, created_at desc);
create index unit_history_booking_idx on public.unit_history (booking_id);
create index unit_history_created_by_idx on public.unit_history (created_by);

create table public.maintenance_blocks (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references public.product_units (id) on delete cascade,
  period tstzrange not null,
  reason text,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
create index maintenance_blocks_unit_period_idx on public.maintenance_blocks using gist (unit_id, period);
create index maintenance_blocks_created_by_idx on public.maintenance_blocks (created_by);

create table public.stock_adjustments (
  id bigint generated always as identity primary key,
  product_id uuid not null references public.products (id) on delete cascade,
  unit_id uuid references public.product_units (id) on delete set null,
  change text not null,                          -- added / retired / damaged / lost / sold / found
  reason text not null,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
create index stock_adjustments_product_idx on public.stock_adjustments (product_id, created_at desc);
create index stock_adjustments_unit_idx on public.stock_adjustments (unit_id);
create index stock_adjustments_created_by_idx on public.stock_adjustments (created_by);

-------------------------------------------------------------------------------
-- Settings, logs
-------------------------------------------------------------------------------
create table public.settings (
  key text primary key,
  value jsonb not null,
  is_public boolean not null default false,       -- readable by anonymous visitors
  description text,
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now()
);
create index settings_updated_by_idx on public.settings (updated_by);

create table public.holidays (
  day date primary key,
  reason text
);

create table public.email_log (
  id bigint generated always as identity primary key,
  to_email text not null,
  template text not null,
  booking_id uuid references public.bookings (id) on delete set null,
  status text not null default 'queued',           -- queued / sent / failed / skipped_quota / redirected_test
  provider_id text,
  error text,
  created_at timestamptz not null default now()
);
create index email_log_created_idx on public.email_log (created_at desc);
create index email_log_booking_idx on public.email_log (booking_id);

create table public.audit_log (
  id bigint generated always as identity primary key,
  actor_id uuid,
  action text not null,
  entity text not null,
  entity_id text,
  data jsonb,
  created_at timestamptz not null default now()
);
create index audit_log_entity_idx on public.audit_log (entity, entity_id, created_at desc);
create index audit_log_actor_idx on public.audit_log (actor_id, created_at desc);

-- updated_at triggers
do $$
declare t text;
begin
  foreach t in array array['profiles','categories','products','product_units','kits','pricing_rules','coupons','bookings']
  loop
    execute format('create trigger touch_updated_at before update on public.%I for each row execute function private.touch_updated_at()', t);
  end loop;
end $$;
