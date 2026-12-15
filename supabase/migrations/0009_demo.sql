-- GastroFlow 0009: demo reset and sandbox tenants (Phase 5, step 3).
--
-- 1. prevent_order_events_mutation: replaced. order_events stays append-only
--    for every tenant. The ONE new exception: a direct DELETE is allowed when
--    BOTH hold
--      (a) the transaction-local setting gastroflow.demo_purge equals the
--          row's restaurant_id (set only by reset_demo_tenant_tx, with
--          set_config(..., true), so it ends with the transaction), and
--      (b) that restaurant has is_demo = true.
--    UPDATE and TRUNCATE always fail. The FK-cascade rule from 0001 (whole
--    restaurant deleted) is unchanged. A production tenant (is_demo = false)
--    fails (b) whatever the setting says. PostgREST cannot call set_config
--    (pg_catalog is not exposed) and anon/authenticated have no grants.
-- 2. demo_restore_seed: applies a jsonb seed (built in src/lib/demo/seed-json.ts):
--    settings, staff, tables and menu. Internal helper, service_role only.
-- 3. reset_demo_tenant_tx: full restore of a demo tenant (refuses unless
--    is_demo). Live staff logins are kept.
-- 4. purge_expired_sandboxes: deletes demo tenants whose expires_at passed.
-- 5. create_sandbox_tenant_tx: wizard tenant, capped, expires after 24 h.
--
-- Errors are raised as 'GF_<CODE>: message' with SQLSTATE P0001.

-- ---------------------------------------------------------------------------
-- 1. Append-only trigger with the narrow demo purge path
-- ---------------------------------------------------------------------------
create or replace function public.prevent_order_events_mutation()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'DELETE' then
    -- Whole-restaurant deletion: the DELETE runs inside the FK cascade trigger.
    if pg_trigger_depth() > 1 then
      return old;
    end if;
    -- Demo purge: flag set to this row's restaurant AND that restaurant is a demo.
    if coalesce(current_setting('gastroflow.demo_purge', true), '') = old.restaurant_id::text
       and exists (select 1 from public.restaurants r where r.id = old.restaurant_id and r.is_demo) then
      return old;
    end if;
  end if;
  raise exception 'GF_APPEND_ONLY: order_events is append-only (% not allowed)', tg_op
    using errcode = 'P0001';
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. demo_restore_seed
-- ---------------------------------------------------------------------------
-- Restores settings, staff, tables and menu of p_restaurant_id to p_seed.
-- Expects an empty operational state (no orders / sessions), which both
-- callers guarantee. Seed rows are upserted by deterministic id (tables by
-- number); everything else of the tenant is deactivated (soft) except
-- modifier groups/options, which are replaced (hard delete, see DECISIONS.md).
create function public.demo_restore_seed(p_restaurant_id uuid, p_seed jsonb)
returns void
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_row jsonb;
  v_staff_ids uuid[];
  v_table_numbers integer[];
  v_category_ids uuid[];
  v_item_ids uuid[];
begin
  if p_restaurant_id is null or p_seed is null or jsonb_typeof(p_seed) <> 'object' then
    raise exception 'GF_INVALID_INPUT: demo_restore_seed arguments missing' using errcode = 'P0001';
  end if;

  update public.restaurants r
     set name = p_seed #>> '{restaurant,name}',
         ordering_mode = p_seed #>> '{restaurant,ordering_mode}',
         service_fee_pct = (p_seed #>> '{restaurant,service_fee_pct}')::numeric,
         business_day_cutoff_hour = (p_seed #>> '{restaurant,business_day_cutoff_hour}')::integer,
         timezone = p_seed #>> '{restaurant,timezone}',
         kds_warn_minutes = (p_seed #>> '{restaurant,kds_warn_minutes}')::integer,
         kds_late_minutes = (p_seed #>> '{restaurant,kds_late_minutes}')::integer
   where r.id = p_restaurant_id;

  -- Staff: seed members upserted (PIN restored); others deactivated and logged out.
  select coalesce(array_agg((s ->> 'id')::uuid), '{}') into v_staff_ids
    from jsonb_array_elements(p_seed -> 'staff') s;
  update public.staff_users su set is_active = false
   where su.restaurant_id = p_restaurant_id and su.is_active and not (su.id = any (v_staff_ids));
  update public.staff_sessions ss set revoked_at = now()
   where ss.restaurant_id = p_restaurant_id and ss.revoked_at is null and not (ss.staff_id = any (v_staff_ids));
  for v_row in select * from jsonb_array_elements(p_seed -> 'staff') loop
    insert into public.staff_users (id, restaurant_id, name, role, pin_hash, is_active)
    values ((v_row ->> 'id')::uuid, p_restaurant_id, v_row ->> 'name', v_row ->> 'role', v_row ->> 'pin_hash', true)
    on conflict (id) do update
      set name = excluded.name, role = excluded.role, pin_hash = excluded.pin_hash, is_active = true
      where public.staff_users.restaurant_id = p_restaurant_id;
  end loop;

  -- Tables: upsert by number, keep existing QR tokens; others deactivated.
  select coalesce(array_agg((t ->> 'number')::integer), '{}') into v_table_numbers
    from jsonb_array_elements(p_seed -> 'tables') t;
  update public.tables tb set is_active = false
   where tb.restaurant_id = p_restaurant_id and tb.is_active and not (tb.number = any (v_table_numbers));
  for v_row in select * from jsonb_array_elements(p_seed -> 'tables') loop
    insert into public.tables (restaurant_id, number, label, zone, capacity, qr_token, is_active)
    values (p_restaurant_id, (v_row ->> 'number')::integer, v_row ->> 'label', v_row ->> 'zone',
            (v_row ->> 'capacity')::integer, v_row ->> 'qr_token', true)
    on conflict (restaurant_id, number) do update
      set label = excluded.label, zone = excluded.zone, capacity = excluded.capacity, is_active = true;
  end loop;

  -- Menu: modifiers replaced, categories / items upserted, the rest deactivated.
  delete from public.modifier_options mo where mo.restaurant_id = p_restaurant_id;
  delete from public.modifier_groups mg where mg.restaurant_id = p_restaurant_id;

  select coalesce(array_agg((c ->> 'id')::uuid), '{}') into v_category_ids
    from jsonb_array_elements(p_seed -> 'categories') c;
  select coalesce(array_agg((i ->> 'id')::uuid), '{}') into v_item_ids
    from jsonb_array_elements(p_seed -> 'items') i;
  update public.menu_items mi set is_active = false
   where mi.restaurant_id = p_restaurant_id and mi.is_active and not (mi.id = any (v_item_ids));
  update public.categories c set is_active = false
   where c.restaurant_id = p_restaurant_id and c.is_active and not (c.id = any (v_category_ids));

  for v_row in select * from jsonb_array_elements(p_seed -> 'categories') loop
    insert into public.categories (id, restaurant_id, name_hu, name_en, station, default_course, sort_order, is_active)
    values ((v_row ->> 'id')::uuid, p_restaurant_id, v_row ->> 'name_hu', v_row ->> 'name_en', v_row ->> 'station',
            v_row ->> 'default_course', (v_row ->> 'sort_order')::integer, true)
    on conflict (id) do update
      set name_hu = excluded.name_hu, name_en = excluded.name_en, station = excluded.station,
          default_course = excluded.default_course, sort_order = excluded.sort_order, is_active = true
      where public.categories.restaurant_id = p_restaurant_id;
  end loop;

  for v_row in select * from jsonb_array_elements(p_seed -> 'items') loop
    insert into public.menu_items (id, restaurant_id, category_id, name_hu, name_en, description_hu, description_en,
                                   price_huf, vat_rate, allergens, is_available, image_url, sort_order, is_active)
    values ((v_row ->> 'id')::uuid, p_restaurant_id, (v_row ->> 'category_id')::uuid, v_row ->> 'name_hu',
            v_row ->> 'name_en', v_row ->> 'description_hu', v_row ->> 'description_en',
            (v_row ->> 'price_huf')::integer, (v_row ->> 'vat_rate')::smallint,
            array(select jsonb_array_elements_text(v_row -> 'allergens')), true, null,
            (v_row ->> 'sort_order')::integer, true)
    on conflict (id) do update
      set category_id = excluded.category_id, name_hu = excluded.name_hu, name_en = excluded.name_en,
          description_hu = excluded.description_hu, description_en = excluded.description_en,
          price_huf = excluded.price_huf, vat_rate = excluded.vat_rate, allergens = excluded.allergens,
          is_available = true, image_url = null, sort_order = excluded.sort_order, is_active = true
      where public.menu_items.restaurant_id = p_restaurant_id;
  end loop;

  for v_row in select * from jsonb_array_elements(p_seed -> 'groups') loop
    insert into public.modifier_groups (id, restaurant_id, menu_item_id, name_hu, name_en, min_select, max_select, sort_order)
    values ((v_row ->> 'id')::uuid, p_restaurant_id, (v_row ->> 'menu_item_id')::uuid, v_row ->> 'name_hu',
            v_row ->> 'name_en', (v_row ->> 'min_select')::integer, (v_row ->> 'max_select')::integer,
            (v_row ->> 'sort_order')::integer);
  end loop;

  for v_row in select * from jsonb_array_elements(p_seed -> 'options') loop
    insert into public.modifier_options (id, restaurant_id, group_id, label_hu, label_en, price_delta_huf,
                                         allergens, sort_order, is_available)
    values ((v_row ->> 'id')::uuid, p_restaurant_id, (v_row ->> 'group_id')::uuid, v_row ->> 'label_hu',
            v_row ->> 'label_en', (v_row ->> 'price_delta_huf')::integer,
            array(select jsonb_array_elements_text(v_row -> 'allergens')), (v_row ->> 'sort_order')::integer, true);
  end loop;
end;
$$;

-- Opens the seed's Table 1 for QR ordering and writes session_opened.
create function public.demo_open_seed_table(p_restaurant_id uuid, p_seed jsonb)
returns uuid
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_table_id uuid;
  v_staff_id uuid := (p_seed #>> '{session,opened_by_staff_id}')::uuid;
  v_session_id uuid;
begin
  select tb.id into v_table_id
    from public.tables tb
   where tb.restaurant_id = p_restaurant_id and tb.number = (p_seed #>> '{session,table_number}')::integer;
  if v_table_id is null then
    raise exception 'GF_INVALID_INPUT: seed table missing' using errcode = 'P0001';
  end if;

  insert into public.table_sessions (restaurant_id, table_id, status, session_pin, qr_ordering_enabled, opened_by_staff_id)
  values (p_restaurant_id, v_table_id, 'open', p_seed #>> '{session,session_pin}', true, v_staff_id)
  returning id into v_session_id;

  insert into public.order_events (restaurant_id, table_session_id, actor_type, event_type, payload)
  values (p_restaurant_id, v_session_id, 'system', 'session_opened',
          jsonb_build_object('table_id', v_table_id, 'qr_ordering_enabled', true));
  return v_session_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. purge_expired_sandboxes (before 3, which calls it)
-- ---------------------------------------------------------------------------
-- Deletes demo tenants whose expiry passed (FK cascade removes all their rows,
-- order_events included). Rows with expires_at null (Korzó) are never touched.
create function public.purge_expired_sandboxes()
returns integer
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_count integer;
begin
  delete from public.restaurants r
   where r.is_demo and r.expires_at is not null and r.expires_at <= now();
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. reset_demo_tenant_tx
-- ---------------------------------------------------------------------------
create function public.reset_demo_tenant_tx(p_restaurant_id uuid, p_seed jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_is_demo boolean;
  v_session_id uuid;
  v_purged integer;
begin
  if p_restaurant_id is null or p_seed is null then
    raise exception 'GF_INVALID_INPUT: reset_demo_tenant_tx arguments missing' using errcode = 'P0001';
  end if;

  select r.is_demo into v_is_demo from public.restaurants r where r.id = p_restaurant_id for update;
  if not found then
    raise exception 'GF_NOT_FOUND: restaurant not found' using errcode = 'P0001';
  end if;
  if not v_is_demo then
    raise exception 'GF_NOT_DEMO: only demo restaurants can be reset' using errcode = 'P0001';
  end if;

  -- Narrow, transaction-local purge flag for THIS restaurant (see section 1).
  perform set_config('gastroflow.demo_purge', p_restaurant_id::text, true);

  delete from public.payment_allocations x where x.restaurant_id = p_restaurant_id;
  delete from public.payments x where x.restaurant_id = p_restaurant_id;
  delete from public.service_calls x where x.restaurant_id = p_restaurant_id;
  delete from public.order_events x where x.restaurant_id = p_restaurant_id;
  delete from public.order_items x where x.restaurant_id = p_restaurant_id;
  delete from public.orders x where x.restaurant_id = p_restaurant_id;
  delete from public.guest_sessions x where x.restaurant_id = p_restaurant_id;
  delete from public.table_sessions x where x.restaurant_id = p_restaurant_id;
  -- Live staff logins are kept; only dead session rows are cleaned up.
  delete from public.staff_sessions x
   where x.restaurant_id = p_restaurant_id and (x.revoked_at is not null or x.expires_at <= now());

  perform set_config('gastroflow.demo_purge', '', true);

  perform public.demo_restore_seed(p_restaurant_id, p_seed);
  v_session_id := public.demo_open_seed_table(p_restaurant_id, p_seed);

  insert into public.order_events (restaurant_id, table_session_id, actor_type, event_type, payload)
  values (p_restaurant_id, v_session_id, 'system', 'demo_reset', '{}'::jsonb);

  v_purged := public.purge_expired_sandboxes();

  return jsonb_build_object('table_session_id', v_session_id, 'purged_sandboxes', v_purged);
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. create_sandbox_tenant_tx
-- ---------------------------------------------------------------------------
-- p_restaurant_id is generated by the server (seed ids derive from it).
create function public.create_sandbox_tenant_tx(
  p_restaurant_id uuid,
  p_slug text,
  p_seed jsonb,
  p_ttl_hours integer,
  p_cap integer
)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_active integer;
  v_session_id uuid;
begin
  if p_restaurant_id is null or p_slug is null or p_seed is null
     or p_ttl_hours not between 1 and 72 or p_cap not between 1 and 1000 then
    raise exception 'GF_INVALID_INPUT: create_sandbox_tenant_tx arguments out of range' using errcode = 'P0001';
  end if;

  -- Serialize sandbox creation so the cap cannot be overrun by parallel calls.
  perform pg_advisory_xact_lock(hashtext('gastroflow:sandbox_create'));
  perform public.purge_expired_sandboxes();

  select count(*)::integer into v_active
    from public.restaurants r
   where r.is_demo and r.expires_at is not null and r.expires_at > now();
  if v_active >= p_cap then
    raise exception 'GF_SANDBOX_CAP: too many active sandbox restaurants' using errcode = 'P0001';
  end if;

  if exists (select 1 from public.restaurants r where r.slug = p_slug) then
    raise exception 'GF_SLUG_TAKEN: slug already in use' using errcode = 'P0001';
  end if;

  insert into public.restaurants (id, slug, name, ordering_mode, is_demo, expires_at)
  values (p_restaurant_id, p_slug, p_seed #>> '{restaurant,name}', 'waiter_approval', true,
          now() + make_interval(hours => p_ttl_hours));

  perform public.demo_restore_seed(p_restaurant_id, p_seed);
  -- Wizard tenants always start in waiter_approval mode (QR on the final screen leads to ordering).
  update public.restaurants r set ordering_mode = 'waiter_approval' where r.id = p_restaurant_id;
  v_session_id := public.demo_open_seed_table(p_restaurant_id, p_seed);

  return jsonb_build_object('restaurant_id', p_restaurant_id, 'table_session_id', v_session_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- Lockdown (CLAUDE.md §3.2)
-- ---------------------------------------------------------------------------
revoke execute on function public.prevent_order_events_mutation() from public, anon, authenticated;
revoke execute on function public.demo_restore_seed(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.demo_restore_seed(uuid, jsonb) to service_role;
revoke execute on function public.demo_open_seed_table(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.demo_open_seed_table(uuid, jsonb) to service_role;
revoke execute on function public.purge_expired_sandboxes() from public, anon, authenticated;
grant execute on function public.purge_expired_sandboxes() to service_role;
revoke execute on function public.reset_demo_tenant_tx(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.reset_demo_tenant_tx(uuid, jsonb) to service_role;
revoke execute on function public.create_sandbox_tenant_tx(uuid, text, jsonb, integer, integer) from public, anon, authenticated;
grant execute on function public.create_sandbox_tenant_tx(uuid, text, jsonb, integer, integer) to service_role;
