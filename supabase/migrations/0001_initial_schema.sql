-- GastroFlow 0001 — initial schema (CLAUDE.md §4) + database lockdown (§3.2).
--
-- Conventions:
--   * uuid PKs, timestamptz, integer HUF (gross), soft delete via is_active.
--   * Every tenant-owned table carries restaurant_id and unique (restaurant_id, id);
--     child rows reference parents through composite FKs (restaurant_id, parent_id),
--     so cross-tenant references are impossible at the DB level.
--   * restaurant_id -> restaurants(id) cascades (sandbox/test tenant deletion);
--     intra-tenant references use NO ACTION (checked at statement end).
--   * RLS enabled on every table with NO policies; anon/authenticated have no grants.

-- ---------------------------------------------------------------------------
-- Helper trigger functions
-- ---------------------------------------------------------------------------

create function public.set_updated_at()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- order_events is append-only. UPDATE and TRUNCATE always fail. A direct DELETE
-- fails; a DELETE issued by an FK cascade (restaurant/sandbox deletion) is
-- allowed: it runs inside the RI trigger, so pg_trigger_depth() > 1.
create function public.prevent_order_events_mutation()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'DELETE' and pg_trigger_depth() > 1 then
    return old;
  end if;
  raise exception 'GF_APPEND_ONLY: order_events is append-only (% not allowed)', tg_op
    using errcode = 'P0001';
end;
$$;

-- ---------------------------------------------------------------------------
-- Migration bookkeeping (also bootstrapped by scripts/migrate.ts)
-- ---------------------------------------------------------------------------

create table if not exists public.schema_migrations (
  filename text primary key,
  checksum text not null,
  applied_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Tenants
-- ---------------------------------------------------------------------------

create table public.restaurants (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9-]{3,40}$'),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  ordering_mode text not null default 'waiter_approval'
    check (ordering_mode in ('pin_required', 'waiter_approval')),
  service_fee_pct numeric(4, 2) not null default 0 check (service_fee_pct between 0 and 15),
  business_day_cutoff_hour integer not null default 4 check (business_day_cutoff_hour between 0 and 11),
  timezone text not null default 'Europe/Budapest' check (char_length(timezone) between 1 and 64),
  kds_warn_minutes integer not null default 15 check (kds_warn_minutes between 1 and 240),
  kds_late_minutes integer not null default 25 check (kds_late_minutes between 2 and 480),
  is_demo boolean not null default false,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint restaurants_kds_thresholds_check check (kds_warn_minutes < kds_late_minutes),
  constraint restaurants_expiry_demo_only_check check (expires_at is null or is_demo)
);

create index restaurants_demo_expiry_idx on public.restaurants (expires_at) where is_demo;

-- ---------------------------------------------------------------------------
-- Staff
-- ---------------------------------------------------------------------------

create table public.staff_users (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 60),
  role text not null check (role in ('admin', 'waiter', 'kitchen', 'bar')),
  pin_hash text not null check (pin_hash like 'scrypt$%'),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (restaurant_id, id)
);

create index staff_users_restaurant_active_idx on public.staff_users (restaurant_id) where is_active;

create table public.staff_sessions (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  staff_id uuid not null,
  token_hash text not null unique check (char_length(token_hash) between 32 and 128),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  last_seen_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (restaurant_id, id),
  foreign key (restaurant_id, staff_id) references public.staff_users (restaurant_id, id)
);

create index staff_sessions_staff_idx on public.staff_sessions (restaurant_id, staff_id);

-- ---------------------------------------------------------------------------
-- Tables & sessions
-- ---------------------------------------------------------------------------

create table public.tables (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  number integer not null check (number between 1 and 9999),
  label text check (label is null or char_length(label) between 1 and 40),
  zone text check (zone is null or char_length(zone) between 1 and 40),
  capacity integer not null default 4 check (capacity between 1 and 50),
  qr_token text not null unique check (qr_token ~ '^[A-Za-z0-9_-]{22,64}$'),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (restaurant_id, id),
  unique (restaurant_id, number)
);

create table public.table_sessions (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  table_id uuid not null,
  status text not null default 'open' check (status in ('open', 'paying', 'closed')),
  session_pin text check (session_pin is null or session_pin ~ '^[0-9]{4,6}$'),
  qr_ordering_enabled boolean not null default false,
  opened_by_staff_id uuid,
  opened_at timestamptz not null default now(),
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (restaurant_id, id),
  constraint table_sessions_closed_at_check check ((status = 'closed') = (closed_at is not null)),
  foreign key (restaurant_id, table_id) references public.tables (restaurant_id, id),
  foreign key (restaurant_id, opened_by_staff_id) references public.staff_users (restaurant_id, id)
);

-- At most one live (open/paying) session per table.
create unique index table_sessions_one_live_per_table_idx
  on public.table_sessions (table_id) where status in ('open', 'paying');
create index table_sessions_restaurant_live_idx
  on public.table_sessions (restaurant_id, status) where status <> 'closed';
create index table_sessions_table_idx on public.table_sessions (restaurant_id, table_id);

create table public.guest_sessions (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  table_session_id uuid not null,
  token_hash text not null unique check (char_length(token_hash) between 32 and 128),
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  unique (restaurant_id, id),
  foreign key (restaurant_id, table_session_id) references public.table_sessions (restaurant_id, id)
);

create index guest_sessions_table_session_idx on public.guest_sessions (restaurant_id, table_session_id);

-- ---------------------------------------------------------------------------
-- Menu
-- ---------------------------------------------------------------------------

create table public.categories (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  name_hu text not null check (char_length(btrim(name_hu)) between 1 and 80),
  name_en text check (name_en is null or char_length(btrim(name_en)) between 1 and 80),
  station text not null check (station in ('kitchen', 'bar')),
  default_course text not null check (default_course in ('drink', 'starter', 'main', 'dessert')),
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (restaurant_id, id)
);

create index categories_restaurant_sort_idx on public.categories (restaurant_id, sort_order);

create table public.menu_items (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  category_id uuid not null,
  name_hu text not null check (char_length(btrim(name_hu)) between 1 and 120),
  name_en text check (name_en is null or char_length(btrim(name_en)) between 1 and 120),
  description_hu text check (description_hu is null or char_length(description_hu) <= 500),
  description_en text check (description_en is null or char_length(description_en) <= 500),
  price_huf integer not null check (price_huf > 0 and price_huf <= 10000000),
  vat_rate smallint not null check (vat_rate in (5, 27)),
  allergens text[] not null default '{}' check (
    allergens <@ array['gluten', 'crustaceans', 'eggs', 'fish', 'peanuts', 'soybeans', 'milk',
                       'nuts', 'celery', 'mustard', 'sesame', 'sulphites', 'lupin', 'molluscs']::text[]
  ),
  is_available boolean not null default true,
  image_url text check (image_url is null or image_url ~ '^https://'),
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (restaurant_id, id),
  foreign key (restaurant_id, category_id) references public.categories (restaurant_id, id)
);

create index menu_items_category_sort_idx on public.menu_items (restaurant_id, category_id, sort_order);

create table public.modifier_groups (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  menu_item_id uuid not null,
  name_hu text not null check (char_length(btrim(name_hu)) between 1 and 80),
  name_en text check (name_en is null or char_length(btrim(name_en)) between 1 and 80),
  min_select integer not null default 0 check (min_select between 0 and 20),
  max_select integer not null default 1 check (max_select between 1 and 20),
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (restaurant_id, id),
  constraint modifier_groups_select_range_check check (min_select <= max_select),
  foreign key (restaurant_id, menu_item_id) references public.menu_items (restaurant_id, id)
);

create index modifier_groups_menu_item_idx on public.modifier_groups (restaurant_id, menu_item_id, sort_order);

create table public.modifier_options (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  group_id uuid not null,
  label_hu text not null check (char_length(btrim(label_hu)) between 1 and 80),
  label_en text check (label_en is null or char_length(btrim(label_en)) between 1 and 80),
  -- May be 0 or negative; the final unit price (> 0) is validated by create_order_tx.
  price_delta_huf integer not null default 0 check (price_delta_huf between -1000000 and 1000000),
  allergens text[] not null default '{}' check (
    allergens <@ array['gluten', 'crustaceans', 'eggs', 'fish', 'peanuts', 'soybeans', 'milk',
                       'nuts', 'celery', 'mustard', 'sesame', 'sulphites', 'lupin', 'molluscs']::text[]
  ),
  sort_order integer not null default 0,
  is_available boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (restaurant_id, id),
  foreign key (restaurant_id, group_id) references public.modifier_groups (restaurant_id, id)
);

create index modifier_options_group_idx on public.modifier_options (restaurant_id, group_id, sort_order);

-- ---------------------------------------------------------------------------
-- Orders
-- ---------------------------------------------------------------------------

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  table_session_id uuid not null,
  -- Per-restaurant ticket number ("#12"); assigned by create_order_tx under a row lock.
  ticket_no integer not null check (ticket_no > 0),
  source text not null check (source in ('guest', 'waiter')),
  created_by_staff_id uuid,
  status text not null check (status in ('pending_approval', 'active', 'rejected', 'completed')),
  consumption_mode text not null default 'dine_in' check (consumption_mode in ('dine_in', 'takeaway')),
  idempotency_key text not null check (char_length(idempotency_key) between 8 and 100),
  approved_by_staff_id uuid,
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (restaurant_id, id),
  unique (restaurant_id, id, table_session_id),
  unique (restaurant_id, idempotency_key),
  unique (restaurant_id, ticket_no),
  constraint orders_waiter_has_staff_check check (source <> 'waiter' or created_by_staff_id is not null),
  constraint orders_waiter_never_pending_check check (source <> 'waiter' or status <> 'pending_approval'),
  constraint orders_approval_pair_check check ((approved_by_staff_id is null) = (approved_at is null)),
  foreign key (restaurant_id, table_session_id) references public.table_sessions (restaurant_id, id),
  foreign key (restaurant_id, created_by_staff_id) references public.staff_users (restaurant_id, id),
  foreign key (restaurant_id, approved_by_staff_id) references public.staff_users (restaurant_id, id)
);

create index orders_table_session_idx on public.orders (restaurant_id, table_session_id, created_at);
create index orders_pending_idx on public.orders (restaurant_id, created_at) where status = 'pending_approval';
create index orders_created_by_idx on public.orders (restaurant_id, created_by_staff_id);
create index orders_approved_by_idx on public.orders (restaurant_id, approved_by_staff_id);

create table public.order_items (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  order_id uuid not null,
  table_session_id uuid not null,
  menu_item_id uuid not null,
  name_hu_snapshot text not null check (char_length(name_hu_snapshot) between 1 and 120),
  name_en_snapshot text check (name_en_snapshot is null or char_length(name_en_snapshot) between 1 and 120),
  station text not null check (station in ('kitchen', 'bar')),
  course text not null check (course in ('drink', 'starter', 'main', 'dessert')),
  course_status text not null check (course_status in ('held', 'fired')),
  fired_at timestamptz,
  item_status text not null default 'queued'
    check (item_status in ('queued', 'preparing', 'ready', 'served', 'cancelled')),
  quantity integer not null check (quantity between 1 and 99),
  cancelled_quantity integer not null default 0,
  unit_price_huf integer not null check (unit_price_huf > 0 and unit_price_huf <= 10000000),
  vat_rate smallint not null check (vat_rate in (5, 27)),
  modifiers_snapshot jsonb not null default '[]'::jsonb check (jsonb_typeof(modifiers_snapshot) = 'array'),
  allergens_snapshot text[] not null default '{}' check (
    allergens_snapshot <@ array['gluten', 'crustaceans', 'eggs', 'fish', 'peanuts', 'soybeans', 'milk',
                                'nuts', 'celery', 'mustard', 'sesame', 'sulphites', 'lupin', 'molluscs']::text[]
  ),
  note text check (note is null or char_length(note) <= 140),
  version integer not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  started_at timestamptz,
  ready_at timestamptz,
  served_at timestamptz,
  unique (restaurant_id, id),
  constraint order_items_cancelled_qty_check check (cancelled_quantity between 0 and quantity),
  constraint order_items_cancelled_status_check check ((item_status = 'cancelled') = (cancelled_quantity = quantity)),
  constraint order_items_fired_at_check check ((course_status = 'fired') = (fired_at is not null)),
  -- The denormalized table_session_id must match the parent order's session.
  foreign key (restaurant_id, order_id, table_session_id)
    references public.orders (restaurant_id, id, table_session_id),
  foreign key (restaurant_id, table_session_id) references public.table_sessions (restaurant_id, id),
  foreign key (restaurant_id, menu_item_id) references public.menu_items (restaurant_id, id)
);

create index order_items_order_idx on public.order_items (restaurant_id, order_id);
create index order_items_table_session_idx on public.order_items (restaurant_id, table_session_id);
create index order_items_menu_item_idx on public.order_items (restaurant_id, menu_item_id);
-- KDS work queue: non-terminal items per station.
create index order_items_kds_idx on public.order_items (restaurant_id, station, item_status, fired_at)
  where item_status in ('queued', 'preparing', 'ready');

create table public.order_events (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  -- Nullable: session-level events (open, QR toggle, transfer, close, payment) have no order.
  order_id uuid,
  order_item_id uuid,
  table_session_id uuid not null,
  actor_type text not null check (actor_type in ('staff', 'guest', 'system')),
  actor_staff_id uuid,
  event_type text not null check (event_type ~ '^[a-z][a-z_]{1,63}$'),
  reason text check (reason is null or char_length(reason) <= 200),
  payload jsonb not null default '{}'::jsonb check (jsonb_typeof(payload) = 'object'),
  created_at timestamptz not null default now(),
  unique (restaurant_id, id),
  constraint order_events_staff_actor_check check (actor_type <> 'staff' or actor_staff_id is not null),
  foreign key (restaurant_id, order_id) references public.orders (restaurant_id, id),
  foreign key (restaurant_id, order_item_id) references public.order_items (restaurant_id, id),
  foreign key (restaurant_id, table_session_id) references public.table_sessions (restaurant_id, id),
  foreign key (restaurant_id, actor_staff_id) references public.staff_users (restaurant_id, id)
);

create index order_events_order_idx on public.order_events (restaurant_id, order_id, created_at);
create index order_events_item_idx on public.order_events (restaurant_id, order_item_id);
create index order_events_table_session_idx on public.order_events (restaurant_id, table_session_id, created_at);
create index order_events_actor_idx on public.order_events (restaurant_id, actor_staff_id);

create trigger order_events_append_only
  before update or delete on public.order_events
  for each row execute function public.prevent_order_events_mutation();

create trigger order_events_no_truncate
  before truncate on public.order_events
  for each statement execute function public.prevent_order_events_mutation();

-- ---------------------------------------------------------------------------
-- Service calls
-- ---------------------------------------------------------------------------

create table public.service_calls (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  table_id uuid not null,
  table_session_id uuid not null,
  reason text not null check (reason in ('waiter', 'cutlery', 'bill')),
  status text not null default 'open' check (status in ('open', 'resolved')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by_staff_id uuid,
  unique (restaurant_id, id),
  constraint service_calls_resolved_at_check check ((status = 'resolved') = (resolved_at is not null)),
  foreign key (restaurant_id, table_id) references public.tables (restaurant_id, id),
  foreign key (restaurant_id, table_session_id) references public.table_sessions (restaurant_id, id),
  foreign key (restaurant_id, resolved_by_staff_id) references public.staff_users (restaurant_id, id)
);

-- One open call per reason per session (CLAUDE.md §3.7).
create unique index service_calls_one_open_per_reason_idx
  on public.service_calls (table_session_id, reason) where status = 'open';
create index service_calls_restaurant_open_idx
  on public.service_calls (restaurant_id, created_at) where status = 'open';
create index service_calls_table_idx on public.service_calls (restaurant_id, table_id);
create index service_calls_table_session_idx on public.service_calls (restaurant_id, table_session_id);
create index service_calls_resolved_by_idx on public.service_calls (restaurant_id, resolved_by_staff_id);

-- ---------------------------------------------------------------------------
-- Payments (never deleted; refunds flip status)
-- ---------------------------------------------------------------------------

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  table_session_id uuid not null,
  method text not null check (method in ('cash', 'card', 'szep_card')),
  status text not null default 'completed' check (status in ('completed', 'refunded')),
  items_gross_huf integer not null check (items_gross_huf >= 0),
  service_fee_huf integer not null default 0 check (service_fee_huf >= 0),
  service_fee_waived boolean not null default false,
  tip_huf integer not null default 0 check (tip_huf >= 0),
  rounding_huf integer not null default 0 check (rounding_huf between -2 and 2),
  total_huf integer not null check (total_huf >= 0),
  vat_breakdown jsonb not null default '[]'::jsonb check (jsonb_typeof(vat_breakdown) = 'array'),
  idempotency_key text not null check (char_length(idempotency_key) between 8 and 100),
  created_by_staff_id uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  refunded_at timestamptz,
  refunded_by_staff_id uuid,
  refund_reason text check (refund_reason is null or char_length(btrim(refund_reason)) between 3 and 200),
  unique (restaurant_id, id),
  unique (restaurant_id, idempotency_key),
  constraint payments_total_check
    check (total_huf = items_gross_huf + service_fee_huf + tip_huf + rounding_huf),
  constraint payments_rounding_cash_only_check check (method = 'cash' or rounding_huf = 0),
  constraint payments_waived_fee_check check (not service_fee_waived or service_fee_huf = 0),
  constraint payments_refund_fields_check check (
    (status = 'completed' and refunded_at is null and refunded_by_staff_id is null and refund_reason is null)
    or (status = 'refunded' and refunded_at is not null and refunded_by_staff_id is not null
        and refund_reason is not null)
  ),
  foreign key (restaurant_id, table_session_id) references public.table_sessions (restaurant_id, id),
  foreign key (restaurant_id, created_by_staff_id) references public.staff_users (restaurant_id, id),
  foreign key (restaurant_id, refunded_by_staff_id) references public.staff_users (restaurant_id, id)
);

create index payments_table_session_idx on public.payments (restaurant_id, table_session_id);
create index payments_restaurant_created_idx on public.payments (restaurant_id, created_at);
create index payments_created_by_idx on public.payments (restaurant_id, created_by_staff_id);
create index payments_refunded_by_idx on public.payments (restaurant_id, refunded_by_staff_id);

create table public.payment_allocations (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  payment_id uuid not null,
  order_item_id uuid not null,
  amount_huf integer not null check (amount_huf > 0),
  created_at timestamptz not null default now(),
  unique (restaurant_id, id),
  unique (payment_id, order_item_id),
  foreign key (restaurant_id, payment_id) references public.payments (restaurant_id, id),
  foreign key (restaurant_id, order_item_id) references public.order_items (restaurant_id, id)
);

create index payment_allocations_order_item_idx on public.payment_allocations (restaurant_id, order_item_id);

-- ---------------------------------------------------------------------------
-- Rate limiting (CLAUDE.md §3.7)
-- ---------------------------------------------------------------------------

create table public.rate_limits (
  bucket_key text primary key check (char_length(bucket_key) between 1 and 200),
  window_start timestamptz not null,
  attempts integer not null check (attempts >= 0)
);

create index rate_limits_window_start_idx on public.rate_limits (window_start);

-- Atomically counts one attempt in the bucket and returns true while the
-- bucket is within p_max attempts for the current window. An expired window
-- restarts at 1. Callers reset a bucket (e.g. successful login) by deleting it.
create function public.check_rate_limit(p_key text, p_max integer, p_window_seconds integer)
returns boolean
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_now timestamptz := now();
  v_attempts integer;
begin
  if p_key is null or char_length(p_key) not between 1 and 200
     or p_max is null or p_max < 1
     or p_window_seconds is null or p_window_seconds not between 1 and 86400 then
    raise exception 'GF_INVALID_INPUT: check_rate_limit arguments out of range'
      using errcode = 'P0001';
  end if;

  insert into public.rate_limits as rl (bucket_key, window_start, attempts)
  values (p_key, v_now, 1)
  on conflict (bucket_key) do update
    set window_start = case
          when rl.window_start <= v_now - make_interval(secs => p_window_seconds) then v_now
          else rl.window_start
        end,
        attempts = case
          when rl.window_start <= v_now - make_interval(secs => p_window_seconds) then 1
          else least(rl.attempts + 1, 1000000)
        end
  returning attempts into v_attempts;

  return v_attempts <= p_max;
end;
$$;

-- ---------------------------------------------------------------------------
-- updated_at triggers
-- ---------------------------------------------------------------------------

create trigger restaurants_set_updated_at before update on public.restaurants
  for each row execute function public.set_updated_at();
create trigger staff_users_set_updated_at before update on public.staff_users
  for each row execute function public.set_updated_at();
create trigger tables_set_updated_at before update on public.tables
  for each row execute function public.set_updated_at();
create trigger table_sessions_set_updated_at before update on public.table_sessions
  for each row execute function public.set_updated_at();
create trigger categories_set_updated_at before update on public.categories
  for each row execute function public.set_updated_at();
create trigger menu_items_set_updated_at before update on public.menu_items
  for each row execute function public.set_updated_at();
create trigger modifier_groups_set_updated_at before update on public.modifier_groups
  for each row execute function public.set_updated_at();
create trigger modifier_options_set_updated_at before update on public.modifier_options
  for each row execute function public.set_updated_at();
create trigger orders_set_updated_at before update on public.orders
  for each row execute function public.set_updated_at();
create trigger order_items_set_updated_at before update on public.order_items
  for each row execute function public.set_updated_at();
create trigger service_calls_set_updated_at before update on public.service_calls
  for each row execute function public.set_updated_at();
create trigger payments_set_updated_at before update on public.payments
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Lockdown (CLAUDE.md §3.2): RLS on, zero policies, no grants for API roles.
-- ---------------------------------------------------------------------------

alter table public.schema_migrations enable row level security;
alter table public.restaurants enable row level security;
alter table public.staff_users enable row level security;
alter table public.staff_sessions enable row level security;
alter table public.tables enable row level security;
alter table public.table_sessions enable row level security;
alter table public.guest_sessions enable row level security;
alter table public.categories enable row level security;
alter table public.menu_items enable row level security;
alter table public.modifier_groups enable row level security;
alter table public.modifier_options enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.order_events enable row level security;
alter table public.service_calls enable row level security;
alter table public.payments enable row level security;
alter table public.payment_allocations enable row level security;
alter table public.rate_limits enable row level security;

revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke all on all functions in schema public from public, anon, authenticated;

alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke all on functions from public, anon, authenticated;

-- Explicit grants to service_role (never rely on implicit API grants).
grant usage on schema public to service_role;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;

alter default privileges in schema public grant all on tables to service_role;
alter default privileges in schema public grant all on sequences to service_role;
alter default privileges in schema public grant execute on functions to service_role;

revoke execute on function public.set_updated_at() from public, anon, authenticated;
grant execute on function public.set_updated_at() to service_role;
revoke execute on function public.prevent_order_events_mutation() from public, anon, authenticated;
grant execute on function public.prevent_order_events_mutation() to service_role;
revoke execute on function public.check_rate_limit(text, integer, integer) from public, anon, authenticated;
grant execute on function public.check_rate_limit(text, integer, integer) to service_role;
